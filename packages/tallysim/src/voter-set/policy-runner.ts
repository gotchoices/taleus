/**
 * The voter-**selection** policy sweep runner: turns a {@link VoterSetPolicySpec} into a stream of
 * {@link VoterSetPolicyRunRecord}s. It is a close sibling of {@link runVoterSetSweep} (`runner.ts`): for each
 * sweep cell (one combination of the varied network values) and each seed it materialises the network **once**,
 * draws the payment routes **once**, then evaluates the matrix `(rule × test × trust reading × well-known
 * fraction × selection policy)` over those shared routes and aggregates one {@link VoterSetPolicyRunMetrics}
 * per matrix cell. It is a **generator** that touches no filesystem — the CLI (`cli/voter-set-policy.ts`) drives
 * it for file output.
 *
 * Where the baseline runner asks the **existence** engine (`evaluateRoute`) "does an acceptable voter set
 * exist, and what is the first-feasible one?", this runner asks a **selection policy** (`policy.ts`,
 * `makePolicySelector`) "which concrete voter group does this policy choose for this route?", then measures the
 * spread + collusion of the chosen sets (`policy-metrics.ts`, `summarizeVoterSetPolicyRun`). The baseline runner
 * (`runner.ts`), its CLI, its serialiser and its metrics are **not touched** — the `voter-set-acceptance`
 * experiment stays byte-identical.
 *
 * ── Scope: choosing rules only ─────────────────────────────────────────────────────────────────────────
 * Policies apply only to the choosing rules (`single-referee`, `3-of-4`, `5-of-7`). `all-participants` has no
 * selection freedom — its voters ARE the route parties — so the spec validator rejects it (its low
 * concentration is already measured by the baseline `voter-set-acceptance` experiment).
 *
 * ── Do the expensive work once per network cell × seed ─────────────────────────────────────────────────
 * Materialise the network, build the oracle, draw `queries` distinct `(from, to)` pairs + amounts, and
 * reconstruct each route with `Oracle.shortestRoute`. The routed-payment count (routes that found a path) is
 * computed **before** any selector is built — `share-cap` derives its cap from it, so the cap denominator
 * matches the metric denominator. The trust accessor is built once per `(trust, fraction)` and the well-known
 * classification set once per fraction — never per route, never per policy. **Measure and report, do not decide.**
 *
 * ── Seeds (two independent reproducible streams, plus a per-route policy seed) ─────────────────────────
 * The **network** stream (graph generation, offset inside `materializeNetwork` by the run seed) and the
 * **workload** stream (`workload.seed + runSeed`, the route draws) are independent, exactly as the baseline
 * runner. On top of those, each matrix cell builds a **fresh stateful selector** (so `share-cap`'s usage counts
 * and `rotating-panel`'s least-used ranking reset per cell), and the selector's seeded draws come from a
 * **per-route PRNG** whose seed is derived deterministically from the run seed, the full matrix-cell
 * coordinates and the route's index (see {@link policyRouteSeedPrefix}). Same spec + seed ⇒ byte-identical
 * records — including `rotating-panel`'s random draws and `share-cap`'s order-dependent choices.
 *
 *   seed = FNV-1a-32( "vsp|<runSeed>|<coords>|<rule>|<n>|<Q>|<test>|<trust>|<fraction>|<policy-tag>|<routeIndex>" )
 *
 * where `<coords>` is the network-vary coordinates serialised in sorted-key order, `<fraction>` is the number
 * or the literal `null`, `<routeIndex>` is the 0-based position of the routed payment in draw order (routes with
 * no path are not fed to a selector and do not advance the index), and `<policy-tag>` is `minimal`,
 * `share-cap:<k>`, `rotating-panel:<mode>` or `mixed`. The derivation is a pure function of values the record
 * already carries (`seed`, `params`, `rule`, `test`, `trust`, `wellKnownFraction`, `policy`, `capK`,
 * `panelMode`) plus the route index, so a run reproduces from its own records. A fresh per-route seed makes the
 * draws independent of how many draws earlier routes consumed — the "rng-factory keyed by route index" that
 * `policy.ts`'s `makePolicySelector` NOTE anticipated this runner might want. The selector's **state** (usage
 * counts) still accrues across the cell's routes in draw order; only its randomness is re-seeded per route.
 *
 * ── Matrix iteration order (fixed, so output is byte-stable) ───────────────────────────────────────────
 * Rules, tests and trust readings in spec order; for a well-known reading the fractions **ascending**; a
 * fraction-ignoring reading (`partners` / `partners-of-partners`) once with `wellKnownFraction: null`; then the
 * policies in spec order (innermost). One record per `(cell × seed × rule × test × trust × fraction × policy)`.
 */

import { SeededRandom } from 'tallynet/testing'
import { buildGraphView } from '../graph-view.js'
import { Oracle } from '../oracle.js'
import { cloneNetworkSource, networkSourceLabels, type VarySpec } from '../scenario.js'
import { cartesian, coordsOf, requireNonEmptyValues, setByPath, type VaryAssignment } from '../sweep-vary.js'
import { wellKnownEntities } from '../sim/well-known.js'
import { drawAmount, drawPaymentPair, materializeNetwork } from '../workload.js'
import type { MetricsRecord } from '../serialize-records.js'
import { ALL_PARTICIPANTS_LABEL, type AcceptanceTest, type VotingRule, type VotingRuleLabel } from './acceptance.js'
import type { RouteOutcome } from './metrics.js'
import { makePolicySelector, type PolicyRng, type RotatingPanelMode, type SelectionPolicy } from './policy.js'
import { summarizeVoterSetPolicyRun, type VoterSetPolicyRunMetrics } from './policy-metrics.js'
import { readingUsesWellKnown, trustedVotersForReading, type TrustReading } from './trust.js'
import type { VoterSetBase } from './runner.js'

/**
 * One choosing rule the policy sweep evaluates: a fully-specified fixed-size rule. `all-participants` is **not**
 * a valid entry (it has no selection freedom); the validator rejects it with a clear message. The `label` is
 * provenance — it rides onto the record's `rule` column.
 */
export interface VoterSetChoosingRule {
	/** Number of voters in the set. */
	n: number
	/** Quorum: how many of the `n` must agree to decide. */
	Q: number
	/** Which named rule this is (e.g. `'3-of-4'`); never `'all-participants'`. */
	label: string
}

/**
 * One entry on the **policy axis**: which selection policy (and its sub-parameters) to sweep. `minimal` is the
 * baseline column (the existence engine's first-feasible set); `share-cap` caps each voter's share of the
 * chosen sets at a fraction `k ∈ (0, 1]`; `rotating-panel` draws the whole group from the universally-trusted
 * hub pool (`uniform` or `least-used`); `mixed` draws one on-route party plus hubs. See `policy.ts`.
 */
export type PolicyAxisSpec =
	| { policy: 'minimal' }
	| { policy: 'share-cap'; k: number }
	| { policy: 'rotating-panel'; mode: RotatingPanelMode }
	| { policy: 'mixed' }

/**
 * A voter-set **policy** sweep: a base scenario, the network parameter(s) to vary (cartesian-wise), the seeds to
 * repeat each cell over, and the matrix axes — the acceptance axes of the baseline sweep **plus** a policy axis.
 * One record is yielded per `(network cell, seed, rule, test, trust, fraction, policy)`.
 */
export interface VoterSetPolicySpec {
	base: VoterSetBase
	/** Network / size / connectivity dimensions, stepped via cartesian product (as the other sweeps). */
	vary: VarySpec[]
	/** Run seeds; every network cell is repeated over each. */
	seeds: number[]
	/** The choosing rules to evaluate (spec order); `all-participants` is rejected. */
	rules: VoterSetChoosingRule[]
	/** The acceptance tests to evaluate (spec order). */
	tests: AcceptanceTest[]
	/** The trust readings to evaluate (spec order). */
	trust: TrustReading[]
	/**
	 * The well-known fractions to sweep — applied only to readings that use well-known, iterated ascending.
	 * Readings that ignore the fraction are evaluated once with `wellKnownFraction: null`.
	 */
	wellKnownFractions: number[]
	/** The selection policies to evaluate (spec order, innermost on the matrix). */
	policies: PolicyAxisSpec[]
}

/**
 * One voter-set policy run record: the shared provenance shape ({@link MetricsRecord}) plus the matrix
 * coordinates. `wellKnownFraction` is `null` for readings that ignore the fraction; `capK` is the `share-cap`
 * fraction (else `null`); `panelMode` is the `rotating-panel` mode (else `null`).
 */
export interface VoterSetPolicyRunRecord extends MetricsRecord<VoterSetPolicyRunMetrics> {
	/** The voting rule's provenance label (e.g. `'3-of-4'`). */
	rule: string
	/** The acceptance test. */
	test: AcceptanceTest
	/** The trust reading. */
	trust: TrustReading
	/** The well-known fraction, or `null` for a reading that ignores it. */
	wellKnownFraction: number | null
	/** The selection-policy label (`'minimal'` | `'share-cap'` | `'rotating-panel'` | `'mixed'`). */
	policy: string
	/** The `share-cap` fraction `k`, or `null` for a policy that ignores it. */
	capK: number | null
	/** The `rotating-panel` mode, or `null` for a policy that ignores it. */
	panelMode: string | null
}

/**
 * Run a voter-set policy sweep, yielding one {@link VoterSetPolicyRunRecord} per `(cell × seed × rule × test ×
 * trust × fraction × policy)`. Lazy: nothing is computed until the caller pulls, and no record is retained — a
 * large sweep streams without buffering.
 */
export function* runVoterSetPolicySweep(spec: VoterSetPolicySpec): Generator<VoterSetPolicyRunRecord> {
	validateVoterSetPolicySpec(spec)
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
export function runVoterSetPolicySweepToArray(spec: VoterSetPolicySpec): VoterSetPolicyRunRecord[] {
	return [...runVoterSetPolicySweep(spec)]
}

/** Draw the shared routes once, then stream one record per matrix cell (policy innermost) over them. */
function* runCell(
	base: VoterSetBase,
	coords: Record<string, number>,
	runSeed: number,
	spec: VoterSetPolicySpec,
	sortedFractions: readonly number[],
): Generator<VoterSetPolicyRunRecord> {
	const network = materializeNetwork(base.network, runSeed)
	const oracle = new Oracle(buildGraphView(network))
	const labels = networkSourceLabels(base.network, network)
	const entityCount = network.entityCount
	const routes = drawRoutes(oracle, entityCount, base.workload, runSeed)
	// The selector sees only routed payments (routes that found a path), in draw order. share-cap's cap and the
	// metric denominator both key off this count, so they always agree.
	const routedRoutes = routes.filter((route): route is number[] => route !== null)
	const routedCount = routedRoutes.length
	const noRouteCount = routes.length - routedCount

	// Cache the trust accessor per (trust, fraction) and the classification hub set per fraction — neither depends
	// on the policy, so both are reused across policies within a cell (same discipline as runner.ts).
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
	// NOTE: the hub set doubles as `rotating-panel`/`mixed`'s selection pool (via policy.ts's panelPool), not only
	// the baseline's wellKnownCount composition metric. Under a fraction-ignoring trust reading (`partners` /
	// `partners-of-partners`) the set is empty, so those two policies draw from an empty pool and report
	// shareAcceptable 0 — a correct "no universally-trusted hubs" result, not a defect. The policy experiment
	// (13.97.3) pairs rotating-panel/mixed with the well-known readings (which carry a real hub set); if a sweep
	// ever combines them with a fraction-ignoring reading, read the all-zero column as "no hub pool", not a bug.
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

	const emit = (
		rule: VoterSetChoosingRule,
		test: AcceptanceTest,
		trust: TrustReading,
		fraction: number | null,
		policy: PolicyAxisSpec,
	): VoterSetPolicyRunRecord => {
		const trustedFor = accessorFor(trust, fraction)
		const wellKnown = wellKnownFor(fraction)
		const votingRule: VotingRule = { n: rule.n, Q: rule.Q, label: rule.label as VotingRuleLabel }
		// One fresh stateful selector per matrix cell; its randomness is re-seeded per route (below), its usage
		// state accrues across the cell's routes in draw order.
		const rng = new ReseedablePolicyRng()
		const selector = makePolicySelector(toSelectionPolicy(policy), routedCount, rng)
		// The per-route seed key's only per-route term is the route index; the rest is fixed for this matrix
		// cell, so build the prefix once and hash prefix+index per route (not rebuild the whole key each route).
		const seedPrefix = policyRouteSeedPrefix(runSeed, coords, rule, test, trust, fraction, policy)
		const outcomes: RouteOutcome[] = []
		for (let i = 0; i < routedRoutes.length; i++) {
			const route = routedRoutes[i]
			rng.reseed(fnv1a32(`${seedPrefix}${i}`))
			const decision = selector(route, trustedFor, votingRule, test, wellKnown, entityCount)
			outcomes.push({ length: route.length, decision })
		}
		return {
			...labels,
			params: coords,
			seed: runSeed,
			rule: rule.label,
			test,
			trust,
			wellKnownFraction: fraction,
			policy: policy.policy,
			capK: policy.policy === 'share-cap' ? policy.k : null,
			panelMode: policy.policy === 'rotating-panel' ? policy.mode : null,
			metrics: summarizeVoterSetPolicyRun(outcomes, noRouteCount, { n: rule.n, Q: rule.Q }),
		}
	}

	for (const rule of spec.rules) {
		for (const test of spec.tests) {
			for (const trust of spec.trust) {
				if (readingUsesWellKnown(trust)) {
					for (const fraction of sortedFractions) {
						for (const policy of spec.policies) {
							yield emit(rule, test, trust, fraction, policy)
						}
					}
				} else {
					for (const policy of spec.policies) {
						yield emit(rule, test, trust, null, policy)
					}
				}
			}
		}
	}
}

/** A drawn route (entity-id path `[from, …, to]`) or `null` when the payment had no route within the depth bound. */
type DrawnRoute = number[] | null

/**
 * Draw `queries` payment routes from the workload stream, reconstructing each with `Oracle.shortestRoute`. A
 * verbatim copy of `runner.ts`'s private `drawRoutes` (same seed discipline) so the routes a policy cell sees
 * are byte-identical to the baseline sweep's — the `minimal` policy then matches the baseline exactly.
 *
 * NOTE: this and the other baseline echoes here (`applyVary`, `cloneBase`, `requireNonEmpty`, `DrawnRoute`, the
 * per-cell accessor/well-known caches in `runCell`) are duplicated, not imported, on purpose: extracting a
 * shared helper means editing the byte-frozen baseline (`runner.ts`) and re-verifying `voter-set-acceptance`.
 * If the baseline freeze ever lifts (after the voter-set experiment series lands), fold these back into one
 * shared module.
 */
function drawRoutes(oracle: Oracle, entityCount: number, workload: VoterSetBase['workload'], runSeed: number): DrawnRoute[] {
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

/**
 * A {@link PolicyRng} backed by a {@link SeededRandom} that can be swapped (re-seeded) between routes. The
 * selector holds one of these for a cell; the runner re-seeds it before each route so the route's draws depend
 * only on the derived per-route seed, not on how many draws earlier routes consumed.
 */
class ReseedablePolicyRng implements PolicyRng {
	// A nonzero placeholder until the first reseed; a zero-routed cell never draws, so it is never read.
	private rng = new SeededRandom(1)

	/** Point the PRNG at a fresh deterministic stream for the next route. */
	reseed(seed: number): void {
		this.rng = new SeededRandom(seed)
	}

	/** An integer in `[0, maxExclusive)` from the current stream. */
	nextInt(maxExclusive: number): number {
		return this.rng.nextInt(maxExclusive)
	}
}

/**
 * Build the per-route PRNG seed-key prefix (see the module docstring's seeds section): the canonical FNV-1a key
 * minus its trailing route index, built from the run seed, the network-vary coordinates (sorted-key order) and
 * the full matrix-cell coordinates. Everything here is fixed for one matrix cell, so the runner builds it once
 * per cell and hashes `prefix + routeIndex` per route. A pure function of values the record carries (plus the
 * route index, appended per route), so a run reproduces from its own records.
 */
function policyRouteSeedPrefix(
	runSeed: number,
	coords: Record<string, number>,
	rule: VoterSetChoosingRule,
	test: AcceptanceTest,
	trust: TrustReading,
	fraction: number | null,
	policy: PolicyAxisSpec,
): string {
	const coordsKey = Object.keys(coords)
		.sort()
		.map((k) => `${k}=${coords[k]}`)
		.join(',')
	const fractionKey = fraction === null ? 'null' : String(fraction)
	return `vsp|${runSeed}|${coordsKey}|${rule.label}|${rule.n}|${rule.Q}|${test}|${trust}|${fractionKey}|${policySeedTag(policy)}|`
}

/** The policy's seed tag: the label plus the sub-parameter that distinguishes two entries of the same kind. */
function policySeedTag(policy: PolicyAxisSpec): string {
	switch (policy.policy) {
		case 'share-cap': {
			return `share-cap:${policy.k}`
		}
		case 'rotating-panel': {
			return `rotating-panel:${policy.mode}`
		}
		default: {
			return policy.policy
		}
	}
}

/** FNV-1a 32-bit hash of a string → a non-negative 32-bit integer. Deterministic and platform-neutral. */
function fnv1a32(key: string): number {
	let h = 0x811c9dc5
	for (let i = 0; i < key.length; i++) {
		h ^= key.charCodeAt(i)
		h = Math.imul(h, 0x01000193)
	}
	return h >>> 0
}

/** Map a {@link PolicyAxisSpec} (the sweep's spec shape) to the engine's {@link SelectionPolicy}. */
function toSelectionPolicy(policy: PolicyAxisSpec): SelectionPolicy {
	switch (policy.policy) {
		case 'minimal': {
			return { kind: 'minimal' }
		}
		case 'share-cap': {
			return { kind: 'share-cap', k: policy.k }
		}
		case 'rotating-panel': {
			return { kind: 'rotating-panel', mode: policy.mode }
		}
		case 'mixed': {
			return { kind: 'mixed' }
		}
		default: {
			// Exhaustiveness guard: a new PolicyAxisSpec kind must add its own case here.
			throw new Error(`voter-set policy sweep: unknown policy "${String((policy as PolicyAxisSpec).policy)}"`)
		}
	}
}

/** Light validation so a malformed spec fails fast with a clear message rather than deep in a draw. */
function validateVoterSetPolicySpec(spec: VoterSetPolicySpec): void {
	requireNonEmpty(spec.seeds, 'seeds')
	requireNonEmpty(spec.rules, 'rules')
	requireNonEmpty(spec.tests, 'tests')
	requireNonEmpty(spec.trust, 'trust')
	requireNonEmpty(spec.policies, 'policies')
	requireNonEmptyValues(spec.vary)
	for (const rule of spec.rules) {
		validateChoosingRule(rule)
	}
	for (const policy of spec.policies) {
		validatePolicy(policy)
	}
	if (spec.trust.some(readingUsesWellKnown) && (!Array.isArray(spec.wellKnownFractions) || spec.wellKnownFractions.length === 0)) {
		throw new Error('voter-set policy sweep: a well-known trust reading needs a non-empty `wellKnownFractions` array')
	}
	// A materialised network is shared by reference across cells, so a vary path reaching into `network.*` would
	// mutate that shared object — reject any non-workload path up front, matching the baseline runner's guard.
	if ('materialized' in spec.base.network) {
		for (const dim of spec.vary) {
			if (!dim.path.startsWith('workload.')) {
				throw new Error(`voter-set policy sweep: vary path "${dim.path}" must target workload.* for a materialized network`)
			}
		}
	}
}

/** Reject the one rule with no selection freedom, and any rule whose `(n, Q)` is not `1 ≤ Q ≤ n`. */
function validateChoosingRule(rule: VoterSetChoosingRule): void {
	if (rule.label === ALL_PARTICIPANTS_LABEL) {
		throw new Error(
			'voter-set policy sweep: the all-participants rule has no selection freedom (its voters are the route parties) — it is excluded from the policy sweep; use the voter-set-acceptance sweep for it',
		)
	}
	if (!Number.isInteger(rule.n) || !Number.isInteger(rule.Q) || rule.n < 1 || rule.Q < 1 || rule.Q > rule.n) {
		throw new Error(
			`voter-set policy sweep: rule "${String(rule.label)}" must have integers 1 ≤ Q ≤ n (got n=${String(rule.n)}, Q=${String(rule.Q)})`,
		)
	}
}

/** Reject a policy entry with an out-of-range `share-cap` `k` or an unknown `rotating-panel` mode. */
function validatePolicy(policy: PolicyAxisSpec): void {
	switch (policy.policy) {
		case 'minimal':
		case 'mixed': {
			return
		}
		case 'share-cap': {
			if (!(policy.k > 0 && policy.k <= 1)) {
				throw new Error(`voter-set policy sweep: share-cap k must be in (0, 1], got ${String(policy.k)}`)
			}
			return
		}
		case 'rotating-panel': {
			if (policy.mode !== 'uniform' && policy.mode !== 'least-used') {
				throw new Error(`voter-set policy sweep: rotating-panel mode must be "uniform" or "least-used", got ${String(policy.mode)}`)
			}
			return
		}
		default: {
			// Exhaustiveness guard: a new PolicyAxisSpec kind must add its own case here.
			throw new Error(`voter-set policy sweep: unknown policy "${String((policy as PolicyAxisSpec).policy)}"`)
		}
	}
}

/** Throw a clear message when a required array axis is missing or empty. */
function requireNonEmpty(values: unknown, name: string): void {
	if (!Array.isArray(values) || values.length === 0) {
		throw new Error(`voter-set policy sweep: \`${name}\` must be a non-empty array`)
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
