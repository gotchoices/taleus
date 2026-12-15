/**
 * Lift rule-set acceptance policy — the per-node rule for which lift rule set (named by its content
 * CID) this node will take part in a lift under, with which parameter values.
 *
 * TallyNet carries a rule set's CID plus the proposer's lift/hop-scoped parameter values, on the
 * settled record (`TrxRecord.ruleSet`/`ruleSetValues`) and on the route query
 * (`UniQuery.ruleSet`/`ruleSetValues`); the written contract is named by the rule set's own `prose`
 * CID inside the document. Whether to take part under a given rule set is pure host policy —
 * principle 0, "no global rules; each node decides" — so this module binds TallyNet's generic
 * {@link AcceptancePolicy} (`ruleset/accept.ts`) as the engine's node policy: an accepted-CID set
 * (plus optional review trust), a resolver, and the full legality check of the proposed values.
 *
 * Consumed by:
 *   - the promise-time gate `TrxParticipantResource.acceptsProposal` (reads `ctx.record.ruleSet` +
 *     `ruleSetValues`) and its discovery-time mirror `DiscoveryHooks.acceptsQuery` (reads the
 *     query's) — both through {@link VoterPolicy} (`voter-policy.ts`), both calling the same pure
 *     `accepts(cid, values)` so discovery and promise verdicts agree;
 *   - tally-settlement check (c), "the strand's host policy accepts the record's rule set"
 *     (design.md § Tally settlement verification — voters sign the record once).
 *
 * A refused rule set must let the node decline **cleanly** — the gate returns `false`, the caller
 * signs `NP` and the lift voids — never throw. `defaultAcceptancePolicy.accepts` upholds that: any
 * ill-formed input (an unknown CID, an unresolvable document, illegal values) becomes a refusal with
 * a reason, never an exception.
 */

import {
	cidOf,
	defaultAcceptancePolicy,
	escalationLadderRuleSet,
	payeeDecidesRuleSet,
	repairableReleaseRuleSet,
	type AcceptancePolicy,
	type AcceptanceResult,
	type DefaultAcceptanceConfig,
	type ParameterValues,
} from 'tallynet'

/** How a node's lift rule-set policy is configured; the omitted defaults are the reference node's. */
export interface LiftRuleSetPolicyOptions {
	/**
	 * The rule-set CIDs this node will take part in a lift under. Defaults to
	 * {@link defaultAcceptedRuleSetCids} (the three rule sets with a shipped settlement driver). A node
	 * may list any set — e.g. a prior published version alongside the current one.
	 */
	accepted?: Iterable<string>
	/** How to resolve a CID to its document; default tallynet's `catalogResolver`. */
	resolver?: DefaultAcceptanceConfig['resolver']
	/** Optional review-trust source — accept CIDs on the strength of a trusted reviewer; default none. */
	reviews?: DefaultAcceptanceConfig['reviews']
}

/**
 * The reference node's accepted rule sets: the three rule sets tallynet ships a settlement driver for
 * (`tallynet` `src/settlement/drivers/` — payee-decides, escalation-ladder, repairable-release), by
 * their computed CIDs (never hardcoded — an edit to a fixture moves its CID with it). A node should
 * only accept a lift it can also settle, so the accepted set tracks the driver registry's shipped
 * drivers; this policy is the host acceptance layer above that registry (`tallynet`
 * `src/settlement/registry.ts`) — a node may hold a driver yet still refuse a lift here, and a refusal
 * is a clean non-participation (`NP` / relay only), never a void vote. `payeeDecidesRuleSet` is also
 * tallynet's zero-config originator default (`defaultOriginatorOptions.ruleSet`), so the default
 * acceptor and the default originator stay mutually compatible out of the box.
 *
 * The escalation ladder's value constraints read `size(participant)`, a route term; acceptance now
 * **defers** route-dependent value constraints (no route exists at discovery/promise time), so the
 * ladder's legal values are accepted here and its route-dependent constraints are enforced later by
 * the engine's route-aware check once a route is chosen.
 */
export function defaultAcceptedRuleSetCids(): string[] {
	return [cidOf(payeeDecidesRuleSet), cidOf(escalationLadderRuleSet), cidOf(repairableReleaseRuleSet)]
}

/**
 * A node's lift rule-set acceptance policy: tallynet's {@link AcceptancePolicy} configured with this
 * node's accepted set, resolver and review trust. `accepts(cid, values)` is the single gate both
 * `acceptsProposal`/`acceptsQuery` and settlement check (c) call. It never throws — an unknown CID,
 * an unresolvable document, or illegal values each return a refusal with a reason, so the caller
 * declines cleanly (`NP`).
 */
export class LiftRuleSetPolicy {
	private readonly policy: AcceptancePolicy
	private readonly accepted: ReadonlySet<string>

	constructor(options: LiftRuleSetPolicyOptions = {}) {
		const accepted = new Set(options.accepted ?? defaultAcceptedRuleSetCids())
		this.accepted = accepted
		this.policy = defaultAcceptancePolicy({
			knownCids: accepted,
			...(options.resolver ? { resolver: options.resolver } : {}),
			...(options.reviews ? { reviews: options.reviews } : {}),
		})
	}

	/**
	 * Whether this node takes part in a lift under rule set `cid` with the proposer's value map
	 * `values` (the record's or query's `ruleSetValues`, already bound to `cid`). Never throws; a
	 * refusal carries a human-readable `reason`.
	 *
	 * No route is passed to validation here: route-dependent constraints (`position(e)`, `routeLength`,
	 * `size(<role>)`) are actively deferred (via `validateValues`' `deferRouteConstraints` option) and
	 * enforced later by the engine's route-aware check once a route exists.
	 */
	accepts(cid: string, values: ParameterValues['values']): AcceptanceResult {
		return this.policy.accepts(cid, { cid, values })
	}

	/** The accepted-CID set as a fresh array (for logging or display); mutating it does not affect the policy. */
	acceptedCids(): string[] {
		return [...this.accepted]
	}
}

/** The reference node policy: accept the three driver-backed rule sets, resolved from the catalog. */
export function defaultLiftRuleSetPolicy(): LiftRuleSetPolicy {
	return new LiftRuleSetPolicy()
}
