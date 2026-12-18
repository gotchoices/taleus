/**
 * Whether a node takes part in a lift under a given rule set and parameter values
 * (`docs/lift-rules.md` § How a node decides to take part). This is TallyNet's **generic**
 * acceptance mechanism — a platform-neutral pure function, no engine binding, no wire change. The
 * engine binds it in a later ticket (`contract-policy.ts` becomes the node's rule-set policy over
 * {@link AcceptancePolicy}, supplying the node's own `knownCids`/reviews and resolver).
 *
 * The default policy ({@link defaultAcceptancePolicy}) runs the six-step sequence the doc lays out.
 * The sixth step (legal values) runs with **route-dependent constraints deferred**: no route exists
 * at discovery/promise time, so a value constraint that reads a route term (`position(e)`,
 * `routeLength`, `size(<role>)`) is set aside here and revisited by the engine's route-aware check
 * once a route is chosen (`validateValues` with a `ConstraintRoute`). It **never throws**: any
 * ill-formed input or programming error (values bound to the wrong rule set, a rule set whose CID
 * cannot be computed) becomes a refusal with a reason, never an exception.
 */

import type { RuleSet } from './model.js'
import type { ParameterValues } from './values.js'
import { validateValues } from './values.js'
import { validateWellFormed } from './evaluator.js'
import { cidOf } from './encode.js'
import { catalogResolver, type RuleSetResolver } from './resolver.js'

/** A node's policy for deciding whether to take part in a lift. */
export interface AcceptancePolicy {
	/** Decide whether this node takes part under `cid` with these parameter `values`. Never throws. */
	accepts(cid: string, values: ParameterValues): AcceptanceResult
}

/** The verdict of {@link AcceptancePolicy.accepts}. */
export interface AcceptanceResult {
	accepted: boolean
	/** Human-readable refusal reason (for logging / display); absent on acceptance. */
	reason?: string
	/** The resolved document, present once resolution succeeded (on acceptance and later refusals). */
	ruleSet?: RuleSet
}

/**
 * Signed-review trust (`docs/lift-rules.md` § Reviews). A node may accept a CID on the strength of a
 * reviewer it follows, beyond its explicit allowlist.
 */
export interface ReviewsSource {
	/** True if this node accepts `cid` on the strength of a trusted review. */
	acceptedByReview(cid: string): boolean
}

/** How to build the default acceptance policy. */
export interface DefaultAcceptanceConfig {
	/** The explicit allowlist — experimenter opt-in, or the node's default accepted set. */
	knownCids: Iterable<string>
	/** How to resolve a CID to its document; default {@link catalogResolver}. */
	resolver?: RuleSetResolver
	/** The language versions this node can evaluate; default `['tallynet.rules/0']`. */
	evaluableLanguages?: Iterable<string>
	/** Optional review-trust source; default none (allowlist only). */
	reviews?: ReviewsSource
}

/** The language version this evaluator implements today. */
const DEFAULT_LANGUAGES = ['tallynet.rules/0']

/** At most this many violation summaries are folded into a refusal reason (the rest are counted). */
const MAX_REASONS = 3

/**
 * The default node policy: accept iff the CID is known (allowlisted or review-trusted), resolvable,
 * written in a language this node can evaluate, well-formed, and carrying legal parameter values —
 * each failure a distinct, named refusal. The allowlist, language set, review source and resolver are
 * read once here (not per `accepts` call).
 */
export function defaultAcceptancePolicy(config: DefaultAcceptanceConfig): AcceptancePolicy {
	const knownCids = new Set(config.knownCids)
	const evaluableLanguages = new Set(config.evaluableLanguages ?? DEFAULT_LANGUAGES)
	const resolver = config.resolver ?? catalogResolver()
	const reviews = config.reviews

	return {
		accepts(cid: string, values: ParameterValues): AcceptanceResult {
			// 1. Known — unknown rule sets are refused by default ("Policy for unknown rule sets").
			if (!knownCids.has(cid) && !(reviews?.acceptedByReview(cid) ?? false)) {
				return { accepted: false, reason: `unknown rule set \`${cid}\`; not in this node's accepted set` }
			}
			// 2. Resolvable — a known-but-unresolvable CID is a distinct refusal (guards the two lists drifting).
			const ruleSet = resolver.resolve(cid)
			if (ruleSet === undefined) {
				return { accepted: false, reason: `rule set \`${cid}\` is accepted but this node cannot resolve its document` }
			}
			// 3. Language this node can evaluate — a known CID in an unimplemented language is still refused.
			if (!evaluableLanguages.has(ruleSet.language)) {
				return {
					accepted: false,
					reason: `rule set \`${cid}\` uses language '${ruleSet.language}', which this node cannot evaluate`,
					ruleSet,
				}
			}
			// 4. Structurally sound — compute the canonical CID up front. cidOf runs the structural
			// validator (encode → canonicalize → validateStructure), so a document that passes it is
			// shape-valid; the well-formedness pass below (which assumes shape validity, via
			// forEachExprSlot) can then never throw on it. A resolver that hands back a structurally
			// broken document is refused here, not crashed on — this is what keeps the "never throws"
			// contract true for an untrusted resolver.
			let expectedCid: string
			try {
				expectedCid = cidOf(ruleSet)
			} catch (error) {
				return { accepted: false, reason: `rule set \`${cid}\`'s CID could not be computed: ${messageOf(error)}`, ruleSet }
			}
			// 5. Well-formed — the evaluator can never throw a structural error on it.
			const wellFormed = validateWellFormed(ruleSet)
			if (wellFormed.length > 0) {
				return {
					accepted: false,
					reason: `rule set \`${cid}\` is not well-formed: ${summarise(wellFormed.map((v) => `${v.message} (at ${v.path})`))}`,
					ruleSet,
				}
			}
			// 6. Values legal. validateValues re-derives cidOf(ruleSet) internally and throws when
			// values.cid mismatches; we pre-check that mismatch against `expectedCid` and guard any other
			// defensive failure so `accepts` honours "never throws".
			if (values.cid !== expectedCid) {
				return {
					accepted: false,
					reason: `parameter values are bound to a different rule set (\`${values.cid}\`, expected \`${expectedCid}\`)`,
					ruleSet,
				}
			}
			let valueViolations: { param?: string; reason: string }[]
			try {
				// No route exists yet at discovery/promise time, so route-dependent value constraints
				// (`position(e)`, `routeLength`, `size(<role>)`) are deferred — set aside here and revisited
				// by the route-aware check once a route is chosen (`validateValues` with a `ConstraintRoute`).
				valueViolations = validateValues(ruleSet, values, undefined, { deferRouteConstraints: true })
			} catch (error) {
				return { accepted: false, reason: `parameter values could not be checked: ${messageOf(error)}`, ruleSet }
			}
			if (valueViolations.length > 0) {
				const reasons = valueViolations.map((v) => (v.param !== undefined ? `${v.param}: ${v.reason}` : v.reason))
				return { accepted: false, reason: `parameter values are not legal for rule set \`${cid}\`: ${summarise(reasons)}`, ruleSet }
			}
			return { accepted: true, ruleSet }
		},
	}
}

/** Fold a list of violation strings into one reason, naming the first few and counting the rest. */
function summarise(reasons: string[]): string {
	if (reasons.length <= MAX_REASONS) {
		return reasons.join('; ')
	}
	return `${reasons.slice(0, MAX_REASONS).join('; ')} (and ${reasons.length - MAX_REASONS} more)`
}

/** The message of a thrown value, whatever its shape. */
function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
