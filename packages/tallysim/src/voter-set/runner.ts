/**
 * The voter-set sweep runner: turns a {@link VoterSetSpec} into a stream of {@link VoterSetRunRecord}s. For
 * each sweep cell (one combination of the varied network values) and each seed it materialises the network
 * **once**, draws the payment routes **once**, then evaluates the full acceptance matrix
 * `(rule × test × trust reading × well-known fraction)` over those shared routes and aggregates one
 * {@link VoterSetRunMetrics} per matrix cell. It is a **generator** that touches no filesystem — the CLI
 * (`cli/voter-set.ts`) drives it for file output, and the browser could drive the same code live.
 *
 * It is a dedicated runner (not the oracle's `runSweep`): the oracle runner is workload-kind-specific
 * (`payment` / `clearing`) and the matrix axes here are not `vary` paths into a `ScenarioSpec`. It reuses the
 * pure pieces the other sweeps share — `cartesian` / `coordsOf` / `setByPath` (`../sweep-vary.ts`),
 * `materializeNetwork` / `drawPaymentPair` / `drawAmount` (`../workload.ts`), and
 * `cloneNetworkSource` / `networkSourceLabels` (`../scenario.ts`).
 *
 * ── Do the expensive work once per network cell × seed ─────────────────────────────────────────────────
 * Materialise the network, build the oracle, draw `queries` distinct `(from, to)` pairs + amounts, and
 * reconstruct each route with `Oracle.shortestRoute` (recording its party list + length, or a no-route). Then
 * loop the matrix over those shared routes. The trust accessor is built once per `(trust, fraction)` and the
 * well-known classification set once per fraction — never per route. **Measure and report, do not decide.**
 *
 * ── Seeds (two independent reproducible streams) ───────────────────────────────────────────────────────
 * The **network** stream (graph generation, offset inside `materializeNetwork` by the run seed) and the
 * **workload** stream (`workload.seed + runSeed`, the route draws) are independent — the same discipline as
 * the oracle runner, minus the economy step this tier does not have. Same spec + seed ⇒ byte-identical
 * records: every draw is seeded and no result depends on `Map`/`Set` iteration order.
 *
 * ── Matrix iteration order (fixed, so output is byte-stable) ───────────────────────────────────────────
 * Rules, tests and trust readings in spec order; for a well-known reading the fractions **ascending**; a
 * fraction-ignoring reading (`partners` / `partners-of-partners`) once with `wellKnownFraction: null`.
 */

import { SeededRandom } from 'tallynet/testing'
import { buildGraphView } from '../graph-view.js'
import { Oracle } from '../oracle.js'
import {
	cloneNetworkSource,
	networkSourceLabels,
	type AmountSpec,
	type NetworkSource,
	type VarySpec,
} from '../scenario.js'
import { cartesian, coordsOf, requireNonEmptyValues, setByPath, type VaryAssignment } from '../sweep-vary.js'
import { wellKnownEntities } from '../sim/well-known.js'
import { drawAmount, drawPaymentPair, materializeNetwork } from '../workload.js'
import type { MetricsRecord } from '../serialize-records.js'
import {
	evaluateRoute,
	votingRule,
	type AcceptanceTest,
	type NominationBacking,
	type VotingRule,
	type VotingRuleLabel,
} from './acceptance.js'
import { summarizeVoterSetRun, type RouteOutcome, type VoterSetRunMetrics } from './metrics.js'
import { proposerBackedVoters, readingUsesWellKnown, trustedVotersForReading, type TrustReading } from './trust.js'

/** Which route endpoint proposes (bonds for) the panel under the `nomination-backed` reading. Default: `payee`. */
export type NominationProposer = 'payee' | 'payer'

/**
 * One voting rule the sweep evaluates. Either a fully-specified fixed-size rule (`single-referee`, `3-of-4`,
 * `5-of-7`, or any `{ n, Q, label }` a future study adds) or the route-derived `all-participants` marker whose
 * `n`/`Q` come from each route's length. The `label` is provenance — it rides onto the record's `rule` column.
 */
export type VoterSetRuleSpec = { n: number; Q: number; label: string } | { label: 'all-participants' }

/** The slim workload a voter-set run draws: how many payment-route draws, their amount, the depth bound, a seed. */
export interface VoterSetWorkload {
	/** How many `(from, to)` payment routes to draw. */
	queries: number
	/** The amount each drawn payment asks to move (the route must have this capacity). */
	amount: AmountSpec
	/** Max depth (hop bound) for route reconstruction. */
	depth: number
	/** Workload PRNG seed — independent of the network seed. */
	seed: number
}

/** The base of a voter-set sweep: where the network comes from and how to draw its payment routes. */
export interface VoterSetBase {
	/** The network source — the same generator-recipe | materialised | population union the oracle uses. */
	network: NetworkSource
	/** The payment-route draw. */
	workload: VoterSetWorkload
}

/**
 * A voter-set acceptance sweep: a base scenario, the network parameter(s) to vary (cartesian-wise, as the
 * other sweeps), the seeds to repeat each cell over, and the acceptance matrix axes. One record is yielded per
 * `(network cell, seed, rule, test, trust, fraction)`.
 */
export interface VoterSetSpec {
	base: VoterSetBase
	/** Network / size / connectivity dimensions, stepped via cartesian product (as the other sweeps). */
	vary: VarySpec[]
	/** Run seeds; every network cell is repeated over each. */
	seeds: number[]
	/** The voting rules to evaluate (spec order). */
	rules: VoterSetRuleSpec[]
	/** The acceptance tests to evaluate (spec order). */
	tests: AcceptanceTest[]
	/** The trust readings to evaluate (spec order). */
	trust: TrustReading[]
	/**
	 * The well-known fractions to sweep — applied only to readings that use well-known (`well-known`,
	 * `partners+well-known`), iterated ascending. Readings that ignore the fraction are evaluated once with
	 * `wellKnownFraction: null`, never multiplied across this ladder.
	 */
	wellKnownFractions: number[]
	/**
	 * Which route endpoint proposes the panel under the `nomination-backed` reading — `payee` (the last route
	 * party, the default and the design's canonical proposer) or `payer` (the first party, the mirror). Ignored
	 * by every other reading. The committed sweep omits it (so it defaults to `payee`); set `payer` to reproduce
	 * the endpoint-mirror numbers the README reports.
	 */
	nominationProposer?: NominationProposer
}

/**
 * One voter-set run record: the shared provenance shape ({@link MetricsRecord}) plus the four matrix
 * coordinates. `wellKnownFraction` is `null` for readings that ignore the fraction.
 */
export interface VoterSetRunRecord extends MetricsRecord<VoterSetRunMetrics> {
	/** The voting rule's provenance label (e.g. `'3-of-4'`, `'all-participants'`). */
	rule: string
	/** The acceptance test. */
	test: AcceptanceTest
	/** The trust reading. */
	trust: TrustReading
	/** The well-known fraction, or `null` for a reading that ignores it. */
	wellKnownFraction: number | null
}

/**
 * Run a voter-set sweep, yielding one {@link VoterSetRunRecord} per `(cell × seed × rule × test × trust ×
 * fraction)`. Lazy: nothing is computed until the caller pulls, and no record is retained — a large sweep
 * streams without buffering.
 */
export function* runVoterSetSweep(spec: VoterSetSpec): Generator<VoterSetRunRecord> {
	validateVoterSetSpec(spec)
	const sortedFractions = [...spec.wellKnownFractions].sort((a, b) => a - b)
	for (const assignment of cartesian(spec.vary)) {
		const resolved = applyVary(spec.base, assignment)
		const coords = coordsOf(assignment)
		for (const runSeed of spec.seeds) {
			yield* runCell(resolved, coords, runSeed, spec, sortedFractions)
		}
	}
}

/** Convenience wrapper that collects a whole sweep into an array (small sweeps / tests only). */
export function runVoterSetSweepToArray(spec: VoterSetSpec): VoterSetRunRecord[] {
	return [...runVoterSetSweep(spec)]
}

/** Draw the shared routes once, then stream one record per matrix cell over them. */
function* runCell(
	base: VoterSetBase,
	coords: Record<string, number>,
	runSeed: number,
	spec: VoterSetSpec,
	sortedFractions: readonly number[],
): Generator<VoterSetRunRecord> {
	const network = materializeNetwork(base.network, runSeed)
	const oracle = new Oracle(buildGraphView(network))
	const labels = networkSourceLabels(base.network, network)
	const entityCount = network.entityCount
	const routes = drawRoutes(oracle, entityCount, base.workload, runSeed)

	// Cache the trust accessor per (trust, fraction) and the classification hub set per fraction, so neither is
	// rebuilt per route or per matrix cell. A null fraction (a fraction-ignoring reading) classifies against the
	// empty hub set — the well-known composition is only meaningful when a fraction is in play.
	const accessorCache = new Map<string, (p: number) => Set<number>>()
	const wellKnownCache = new Map<number, Set<number>>()
	const emptyWellKnown = new Set<number>()
	const accessorFor = (trust: TrustReading, fraction: number | null): ((p: number) => Set<number>) => {
		const key = `${trust}|${fraction === null ? 'null' : fraction}`
		let accessor = accessorCache.get(key)
		if (accessor === undefined) {
			accessor = trustedVotersForReading(network, trust, fraction ?? undefined)
			accessorCache.set(key, accessor)
		}
		return accessor
	}
	const wellKnownFor = (fraction: number | null): Set<number> => {
		if (fraction === null) {
			return emptyWellKnown
		}
		let set = wellKnownCache.get(fraction)
		if (set === undefined) {
			set = wellKnownEntities(network, fraction)
			wellKnownCache.set(fraction, set)
		}
		return set
	}

	// The nomination pool accessor (proposer → its bonded partners) is route-level, so it is built lazily and
	// once per cell — only when a nomination reading (`nomination-backed` or `-no-stall-bond`) is in the matrix.
	const proposerEndpoint: NominationProposer = spec.nominationProposer ?? 'payee'
	let backedVotersAccessor: ((proposer: number) => Set<number>) | undefined
	const backedVotersFor = (): ((proposer: number) => Set<number>) => {
		if (backedVotersAccessor === undefined) {
			backedVotersAccessor = proposerBackedVoters(network)
		}
		return backedVotersAccessor
	}

	const emit = (rule: VoterSetRuleSpec, test: AcceptanceTest, trust: TrustReading, fraction: number | null): VoterSetRunRecord => {
		const wellKnown = wellKnownFor(fraction)
		// Both nomination readings branch route-level; they differ only in how the `stall` test is judged. The
		// `-no-stall-bond` reading judges stall by each party's own `partners` set over the proposer's panel, so
		// it is handed the (cache-shared) `partners` accessor; `nomination-backed` never consults one.
		const isNomination = trust === 'nomination-backed' || trust === 'nomination-backed-no-stall-bond'
		const stallBonded = trust === 'nomination-backed'
		const { outcomes, noRouteCount } = isNomination
			? evaluateRoutesNominationBacked(
					routes,
					backedVotersFor(),
					proposerEndpoint,
					rule,
					test,
					wellKnown,
					entityCount,
					stallBonded,
					stallBonded ? undefined : accessorFor('partners', null),
				)
			: evaluateRoutes(routes, accessorFor(trust, fraction), rule, test, wellKnown, entityCount)
		return {
			...labels,
			params: coords,
			seed: runSeed,
			rule: rule.label,
			test,
			trust,
			wellKnownFraction: fraction,
			metrics: summarizeVoterSetRun(outcomes, noRouteCount),
		}
	}

	// NOTE: the matrix re-evaluates every shared route for each (rule × test × trust × fraction) cell, and
	// evaluateRoute rebuilds per-entity signatures each call at O(Σ_party |trustedFor(party)|). A well-known
	// fraction near 1 makes each party's trusted set ~entityCount, so a 10,000-entity cell at fraction 1 is the
	// most expensive corner. This is correct, never dropped; if a cell cannot finish in the runner's idle
	// window, the fix is spec-sizing in the experiment (ticket 13.95.3), not silently skipping work here.
	for (const rule of spec.rules) {
		for (const test of spec.tests) {
			for (const trust of spec.trust) {
				if (readingUsesWellKnown(trust)) {
					for (const fraction of sortedFractions) {
						yield emit(rule, test, trust, fraction)
					}
				} else {
					yield emit(rule, test, trust, null)
				}
			}
		}
	}
}

/** A drawn route (entity-id path `[from, …, to]`) or `null` when the payment had no route within the depth bound. */
type DrawnRoute = number[] | null

/** Draw `queries` payment routes from the workload stream, reconstructing each with `Oracle.shortestRoute`. */
function drawRoutes(oracle: Oracle, entityCount: number, workload: VoterSetWorkload, runSeed: number): DrawnRoute[] {
	const rng = new SeededRandom(workload.seed + runSeed)
	const routes: DrawnRoute[] = []
	for (let i = 0; i < workload.queries; i++) {
		if (entityCount < 2) {
			// No distinct (from, to) pair exists — a no-route, drawing nothing (mirrors the oracle runner's guard).
			routes.push(null)
			continue
		}
		const [from, to] = drawPaymentPair(entityCount, rng)
		const amount = drawAmount(workload.amount, rng)
		routes.push(oracle.shortestRoute(from, to, amount, workload.depth) ?? null)
	}
	return routes
}

/** Evaluate every shared route for one matrix cell, returning the routed outcomes and the no-route count. */
function evaluateRoutes(
	routes: readonly DrawnRoute[],
	trustedFor: (p: number) => Set<number>,
	rule: VoterSetRuleSpec,
	test: AcceptanceTest,
	wellKnown: Set<number>,
	entityCount: number,
): { outcomes: RouteOutcome[]; noRouteCount: number } {
	const outcomes: RouteOutcome[] = []
	let noRouteCount = 0
	for (const route of routes) {
		if (route === null) {
			noRouteCount++
			continue
		}
		const decision = evaluateRoute(route, trustedFor, resolveVotingRule(rule, route.length), test, wellKnown, entityCount)
		outcomes.push({ length: route.length, decision })
	}
	return { outcomes, noRouteCount }
}

/**
 * The per-party trust accessor is unused by the `nomination-backed` branch of {@link evaluateRoute} (that
 * reading is route-level), but the signature still requires one. This stub satisfies it and **must never be
 * called**: {@link evaluateRoute} returns through its nomination branch before consulting `trustedFor`. It
 * throws rather than returning an empty set so that a future refactor which accidentally routes nomination-backed
 * through the per-party path fails loudly here instead of silently evaluating against empty trust sets.
 */
const NOMINATION_TRUSTED_STUB = (p: number): Set<number> => {
	throw new Error(
		`nomination-backed is route-level: the per-party trust accessor must not be called (reached for party ${String(p)})`,
	)
}

/**
 * Evaluate every shared route for one nomination matrix cell (`nomination-backed` or `-no-stall-bond`). Each
 * route's proposer is its chosen endpoint (`payee` = last party, `payer` = first party); the proposer's bonded
 * pool comes from `backedVotersFor`, and {@link evaluateRoute}'s nomination branch does the rest. `stallBonded`
 * distinguishes the two readings: `true` is `nomination-backed`; `false` is the `-no-stall-bond` counterfactual,
 * for which `partnersFor` (the per-party `partners` accessor) **must** be supplied — the `stall` test judges the
 * proposer's panel by each party's own partners instead of the bond. `partnersFor` is unused when `stallBonded`.
 */
function evaluateRoutesNominationBacked(
	routes: readonly DrawnRoute[],
	backedVotersFor: (proposer: number) => Set<number>,
	proposerEndpoint: NominationProposer,
	rule: VoterSetRuleSpec,
	test: AcceptanceTest,
	wellKnown: Set<number>,
	entityCount: number,
	stallBonded: boolean,
	partnersFor?: (p: number) => Set<number>,
): { outcomes: RouteOutcome[]; noRouteCount: number } {
	const outcomes: RouteOutcome[] = []
	let noRouteCount = 0
	for (const route of routes) {
		if (route === null) {
			noRouteCount++
			continue
		}
		const proposer = proposerEndpoint === 'payer' ? route[0] : route[route.length - 1]
		const nomination: NominationBacking = { proposer, backedPool: backedVotersFor(proposer), stallBonded, partnersOf: partnersFor }
		const decision = evaluateRoute(
			route,
			NOMINATION_TRUSTED_STUB,
			resolveVotingRule(rule, route.length),
			test,
			wellKnown,
			entityCount,
			undefined,
			nomination,
		)
		outcomes.push({ length: route.length, decision })
	}
	return { outcomes, noRouteCount }
}

/** Resolve a {@link VoterSetRuleSpec} to the engine's {@link VotingRule} for a route of `routeLength` parties. */
function resolveVotingRule(rule: VoterSetRuleSpec, routeLength: number): VotingRule {
	if ('n' in rule) {
		// A fixed-size rule. `evaluateRoute` reads `label` only to detect the special all-participants rule (this
		// is not that), so the spec's own provenance label passes straight through as the engine rule's label.
		return { n: rule.n, Q: rule.Q, label: rule.label as VotingRuleLabel }
	}
	return votingRule('all-participants', routeLength)
}

/** Light validation so a malformed spec fails fast with a clear message rather than deep in a draw. */
function validateVoterSetSpec(spec: VoterSetSpec): void {
	requireNonEmpty(spec.seeds, 'seeds')
	requireNonEmpty(spec.rules, 'rules')
	requireNonEmpty(spec.tests, 'tests')
	requireNonEmpty(spec.trust, 'trust')
	requireNonEmptyValues(spec.vary)
	if (spec.trust.some(readingUsesWellKnown) && (!Array.isArray(spec.wellKnownFractions) || spec.wellKnownFractions.length === 0)) {
		throw new Error('voter-set sweep: a well-known trust reading needs a non-empty `wellKnownFractions` array')
	}
	if (spec.nominationProposer !== undefined && spec.nominationProposer !== 'payee' && spec.nominationProposer !== 'payer') {
		throw new Error(`voter-set sweep: nominationProposer must be "payee" or "payer", got ${String(spec.nominationProposer)}`)
	}
	// A materialised network is shared by reference across cells (cloneNetworkSource does not deep-clone it), so
	// a vary path reaching into `network.*` would mutate that shared object — reject any non-workload path up
	// front, matching the oracle runner's guard.
	if ('materialized' in spec.base.network) {
		for (const dim of spec.vary) {
			if (!dim.path.startsWith('workload.')) {
				throw new Error(`voter-set sweep: vary path "${dim.path}" must target workload.* for a materialized network`)
			}
		}
	}
}

/** Throw a clear message when a required array axis is missing or empty. */
function requireNonEmpty(values: unknown, name: string): void {
	if (!Array.isArray(values) || values.length === 0) {
		throw new Error(`voter-set sweep: \`${name}\` must be a non-empty array`)
	}
}

/** Clone the base and set each cell's varied values; the clone keeps a materialised network by reference. */
function applyVary(base: VoterSetBase, assignment: readonly VaryAssignment[]): VoterSetBase {
	const resolved = cloneBase(base)
	for (const { path, value } of assignment) {
		setByPath(resolved, path, value)
	}
	return resolved
}

/** A base clone deep enough to set varied leaves without touching the spec; materialised network kept by ref. */
function cloneBase(base: VoterSetBase): VoterSetBase {
	return {
		network: cloneNetworkSource(base.network),
		workload: {
			...base.workload,
			amount: { dist: base.workload.amount.dist, params: { ...base.workload.amount.params } },
		},
	}
}
