/**
 * The late-commit sweep runner: drives real lifts across a sweep of network conditions, feeds each lift's
 * trace to the pure analysis in `sim/late-commit.ts` (`analyzeLiftTiming` / `summarizeLateCommit`), and emits
 * one {@link LateCommitRunRecord} per `(cell × seed)`. It is the plumbing between the consensus substrate and
 * the late-commit measurement: a sibling of `sim/consensus-runner.ts` that **reuses its drive machinery**
 * ({@link buildPersistentLiftContext}, {@link runLiftForOutcome}, the `sweep-vary` / `sweep-clone` sweep
 * plumbing) rather than forking the loop, so it cannot drift on how a payment discovers and settles. See
 * `docs/design.md` § Late-commit rate.
 *
 * ── What it measures (delivery timing only, rule-independent) ─────────────────────────────────────────────
 * For each payment query it runs discovery → sign-and-settle, then hands the lift's recorded trace to
 * {@link analyzeLiftTiming}: the deciding `voter-vote{C}` time, and each route seat's first
 * `settled{commit}` time. The seats are keyed by {@link LiftTiming} position — position 0 is the deciding
 * self-voting originator (`route[0]`), rising +1 per hop toward the payee (`route[last]`). The commit proof
 * starts at the decider and walks one hop per delivery, so seat `i`'s delay `recvMs − decisionMs` is ~`i`
 * deliveries. {@link summarizeLateCommit} then classifies, over a grid of per-position deadline schedules,
 * how often that delay exceeds the seat's release deadline (a **late commit**) or the commit never arrives (a
 * **dark party**). None of this depends on the engine's settlement rule — only on message delivery — so the
 * rates are usable by the formal settlement studies whatever rule they assume. See the `late-commit.ts`
 * header for the deadline formula, the strict same-tick boundary, and why `Expire` cancels.
 *
 * ── The deadline-schedule grid (after-the-fact, cheap) ────────────────────────────────────────────────────
 * `deliveryBound` for a cell is the per-hop commit-push delivery bound. We use a **constant** per-link latency
 * per cell, so `deliveryBound` is exactly that latency (see {@link cellDeliveryBound}). The deadline spacing
 * `step` is swept as multiples of it — {@link DEADLINE_STEP_MULTIPLES} `× deliveryBound` — plus the strict
 * formal floor `step = deliveryBound + 1` (one tick above the bound, the smallest integer `step` satisfying
 * the formal `step > deliveryBound`). `grace = 0` throughout (the conservative formal form). Because the
 * classifier works off `recvMs − decisionMs`, one driven run yields every `step` setting without re-running —
 * and the raw `timings` list rides on the record so the findings can slice by **route length**
 * (`LiftTiming.routeLength`) and by **position** (`bySetting[*].lateByPosition`) with no second sweep.
 *
 * ── Booking is skipped (timing does not depend on capacity) ───────────────────────────────────────────────
 * The consensus runner books each committed lift into the shared tally store so the NEXT query sees depleted
 * capacity. This runner does **not** book: late/dark timing is read from the trace produced inside
 * {@link runLiftForOutcome} (before any booking), the sweeps run **unlimited** capacity so nothing depletes,
 * and the real entity's distinctive finalize cost falls away. The node set still persists and its code streams
 * advance per lift exactly as in the consensus runner (fresh unique codes), so the run stays deterministic.
 *
 * ── Sequential only; seeds mirror the consensus runner ───────────────────────────────────────────────────
 * Sequential for the same reason as the consensus runner — one persistent node set, driven in order — so there
 * is no `concurrent` knob. Because it reuses `materializeNetwork`, `drawPaymentQueries` and
 * `buildPersistentLiftContext` verbatim, the network / workload / conditions / consensus-fault / identity seed
 * streams (each `+ runSeed`) are byte-identical to the consensus runner's, so failure injection never perturbs
 * which network / queries a run draws. Circular / clearing routes are out of scope (position is ambiguous when
 * the origin sits at both ends); this runner drives **linear** routes only and refuses a circular `routeShape`.
 */

import { SeededRandom } from 'tallynet/testing'
import { type Network } from '../model.js'
import { cloneNetwork } from '../model.js'
import { networkSourceLabels, type SimScenario, type SimSweepSpec } from '../scenario.js'
import type { StructuralMetrics } from '../metrics.js'
import { connectedComponents, meanDegree } from '../structure.js'
import { cartesian, coordsOf } from '../sweep-vary.js'
import { materializeNetwork } from '../workload.js'
import { assertScenarioRunnable } from '../world/capability.js'
import { compileConditions, type ConditionsSpec } from './conditions.js'
import { buildPersistentLiftContext } from './consensus-runner.js'
import { runLiftForOutcome } from './consensus-harness.js'
import { resolveEntity } from './entity.js'
import { drawPaymentQueries, runQuery, type QuerySpec, type SimNetwork } from './harness.js'
import {
	analyzeLiftTiming,
	summarizeLateCommit,
	type LateCommitSetting,
	type LateCommitSummary,
	type LiftTiming,
} from './late-commit.js'
import { entityName } from './naming.js'
import { applyVary, validateSweepSpec } from './sweep-clone.js'

/**
 * The deadline-spacing `step` grid, as multiples of a cell's `deliveryBound`. `1.0×` is the strict same-tick
 * boundary (`step = deliveryBound`, every waiting seat late); `< 1` is sub-floor (worse); `> 1` is the
 * formal-satisfying regime (expected ~0 late on a reliable network). The strict formal floor
 * `step = deliveryBound + 1` is appended separately (not a clean multiple). Fixed order ⇒ `bySetting` is
 * byte-stable.
 */
export const DEADLINE_STEP_MULTIPLES: readonly number[] = [0.5, 1.0, 1.5, 2.0, 3.0]

/** The `DEADLINE_STEP_MULTIPLES` index whose step equals `deliveryBound` (the sub-floor named CSV setting). */
const SUB_FLOOR_MULTIPLE_INDEX = DEADLINE_STEP_MULTIPLES.indexOf(1.0)

/**
 * One cell's convenience view of a single `step` setting's late rates, so the CSV can carry it as `object.key`
 * columns (the generic accumulator flattens a nested numeric object one level deep). The full per-setting grid
 * lives in {@link LateCommitRunMetrics.bySetting}; these two are the named settings the findings headline.
 */
export interface NamedStepRates {
	/** The absolute deadline-spacing `step` (ms) this view reports. */
	step: number
	/** Committed lifts with ≥1 late participant / committed lifts, at this `step`. */
	lateLiftFraction: number
	/** Late participants / total participants, at this `step`. */
	lateParticipantFraction: number
}

/**
 * The late-commit metrics for one run: the full {@link LateCommitSummary} (nested, carried verbatim in the
 * JSON-lines artifact) plus a few flat scalars and two named-`step` convenience views the CSV flattens. The
 * CSV's generic flattener emits the top-level numbers and the one-level-deep `atFloor.*` / `subFloor.*`
 * objects; it skips the nested `bySetting` array (JSON-lines only), exactly as intended.
 */
export interface LateCommitRunMetrics extends LateCommitSummary {
	/** Queries drawn this run (the sampling base before discovery/commit shrinks it). */
	queryCount: number
	/** Actual mean degree of the materialised network (one per run). */
	meanDegree: number
	/** Largest-connected-component fraction of the network (one per run). */
	largestComponentFraction: number
	/** The per-hop commit-push delivery bound (ms) — this cell's constant per-link latency. */
	deliveryBound: number
	/** Lifts that found a route and attempted settlement (committed ∪ non-committed); the shrinking sample. */
	attemptedLiftCount: number
	/** Late rates at the strict formal floor `step = deliveryBound + 1` (expected ~0 on a reliable network). */
	atFloor: NamedStepRates
	/** Late rates at the sub-floor `step = deliveryBound` (the strict same-tick boundary that fails). */
	subFloor: NamedStepRates
}

/** One late-commit run's result: resolved sweep coordinates, the run seed, provenance labels, metrics, timings. */
export interface LateCommitRunRecord {
	/** Generator id — a materialised network reports its baked `network.meta.generator` (as the other runners). */
	generator: string
	/** Capacity-distribution kind (or `'materialized'`). */
	capacity: string
	/** The varied values at this cell, keyed by their `vary` path. */
	params: Record<string, number>
	/** The run seed (one of `spec.seeds`). */
	seed: number
	/** Aggregated late-commit metrics for this run (the full summary + CSV-convenience scalars). */
	metrics: LateCommitRunMetrics
	/**
	 * The raw per-lift timings this run drove (one per attempted lift, committed or not). Carried so a
	 * downstream analysis can slice by route length / position without re-running the sweep. JSON-lines only.
	 */
	timings: LiftTiming[]
}

/** Run a late-commit sweep, yielding one {@link LateCommitRunRecord} per `(cell × seed)`. Lazy; nothing buffered. */
export async function* runLateCommitSweep(spec: SimSweepSpec): AsyncGenerator<LateCommitRunRecord> {
	validateSweepSpec(spec, { label: 'late-commit sweep', allowedVaryPrefixes: ['workload.', 'conditions.', 'consensus.'] })
	for (const assignment of cartesian(spec.vary)) {
		const resolved = applyVary(spec.base, assignment)
		const coords = coordsOf(assignment)
		for (const runSeed of spec.seeds) {
			yield await runOne(resolved, coords, runSeed)
		}
	}
}

/** Collect a whole late-commit sweep into an array (small sweeps / tests only). */
export async function runLateCommitSweepToArray(spec: SimSweepSpec): Promise<LateCommitRunRecord[]> {
	const records: LateCommitRunRecord[] = []
	for await (const record of runLateCommitSweep(spec)) {
		records.push(record)
	}
	return records
}

/** Run one resolved scenario at one run seed into a {@link LateCommitRunRecord}. */
async function runOne(scenario: SimScenario, coords: Record<string, number>, runSeed: number): Promise<LateCommitRunRecord> {
	// Capability gate before any network is built (a dark-party / non-relayer run needs the real entity's
	// `bad-actors`; a plain latency/drop/sleeping run runs on the fast entity). Inert on a runnable scenario.
	assertScenarioRunnable(resolveEntity(scenario.entity), scenario)
	if (scenario.consensus?.routeShape === 'circular') {
		// Circular / clearing routes put the origin at both ends, so a seat's position is ambiguous — out of scope
		// for a per-position late-commit study (the formal model argues ring ≡ route for this geometry anyway).
		throw new Error('late-commit sweep: routeShape "circular" is out of scope (position is ambiguous); use linear routes')
	}
	const network = cloneNetwork(materializeNetwork(scenario.network, runSeed))
	const structural = structuralMetrics(network)
	const conditionsSeed = (scenario.conditionsSeed ?? 0) + runSeed
	const deliveryBound = cellDeliveryBound(network, scenario.conditions, conditionsSeed)
	const provenance = { ...networkSourceLabels(scenario.network, network), params: coords, seed: runSeed }
	const queryCount = scenario.workload.queries

	if (network.entityCount < 2) {
		// Degenerate (no distinct payment pair ⇒ no query, no lift): an all-zero summary over no timings.
		const metrics = buildMetrics(summarizeLateCommit([], deadlineGrid(deliveryBound).settings), {
			queryCount: 0,
			structural,
			deliveryBound,
			attemptedLiftCount: 0,
		})
		return { ...provenance, metrics, timings: [] }
	}

	const workloadRng = new SeededRandom(scenario.workload.seed + runSeed)
	const queries = drawPaymentQueries(scenario.workload, network.entityCount, workloadRng)
	const timings = await runLateCommitQueries(network, scenario, queries, runSeed)
	const grid = deadlineGrid(deliveryBound)
	const summary = summarizeLateCommit(timings, grid.settings)
	const metrics = buildMetrics(summary, {
		queryCount,
		structural,
		deliveryBound,
		attemptedLiftCount: timings.length,
	})
	return { ...provenance, metrics, timings }
}

/**
 * Drive every query to a settled lift against ONE persistent node set (reusing {@link buildPersistentLiftContext}),
 * collecting one {@link LiftTiming} per query that attempted a lift. For each query: discovery ({@link runQuery})
 * → sign-and-settle ({@link runLiftForOutcome}); then invert `result.route` to the per-position member keys
 * (`sim.net.memberKey(entityName(id))`, the same inversion `cli/trace.ts` does for `liftMemberKeys`, index ===
 * position) and read the lift's delivery timing off the run's one trace-events array (reset in place per lift,
 * filtered internally by this lift's `transactionCode`). A query that finds no route contributes no timing.
 * Booking is deliberately skipped (see the module header). A non-committed lift still yields a timing (with
 * `committed: false`); {@link summarizeLateCommit} drops it from every denominator.
 */
async function runLateCommitQueries(
	network: Network,
	scenario: SimScenario,
	queries: readonly QuerySpec[],
	runSeed: number,
): Promise<LiftTiming[]> {
	const ctx = buildPersistentLiftContext(scenario, network, runSeed)
	const timings: LiftTiming[] = []
	for (const query of queries) {
		ctx.events.length = 0 // reset in place — do NOT reassign (the sink holds this reference)
		ctx.setOrigin(query.from) // before discovery: makeFindAddress re-reads selfVotes per query
		const outcome = await runQuery(ctx.sim, query)
		const result = await runLiftForOutcome(ctx.sim, network, outcome, query, ctx.liftOptionsFor(query.from))
		if (!result) {
			continue // no plan found ⇒ no lift, no timing
		}
		const routeMemberKeys = routeMemberKeysOf(ctx.sim, result.route)
		timings.push(analyzeLiftTiming(ctx.events, result.transactionCode, routeMemberKeys))
	}
	return timings
}

/**
 * The per-position member keys for a route: `route[i]`'s consensus member key at index `i`, so
 * {@link analyzeLiftTiming} places each `settled{commit}` at the right position. Index 0 is the deciding
 * self-voting originator (`route[0]`); position rises +1 per hop toward the payee. The same inversion
 * `cli/trace.ts` performs with `liftMemberKeys`, but kept positional (an array, not a key→id map) because the
 * analysis needs position order, and a linear route has no repeated entity so the two never disagree.
 */
function routeMemberKeysOf(sim: SimNetwork, route: readonly number[]): string[] {
	return route.map((id) => sim.net.memberKey(entityName(id)))
}

/** The deadline-schedule grid for a `deliveryBound`, plus the `bySetting` indices of the two named CSV settings. */
interface DeadlineGrid {
	settings: LateCommitSetting[]
	/** Index into `settings` / `bySetting` of the sub-floor setting `step = deliveryBound` (the boundary). */
	subFloorIndex: number
	/** Index into `settings` / `bySetting` of the strict formal floor `step = deliveryBound + 1`. */
	atFloorIndex: number
}

/**
 * Build the deadline-schedule grid: {@link DEADLINE_STEP_MULTIPLES} `× deliveryBound` (all `grace = 0`), then
 * the strict formal floor `step = deliveryBound + 1` appended last. The multiples are halves of an integer
 * `deliveryBound`, so every `step` is exactly representable (byte-stable JSON). `deliveryBound = 0` (instant
 * delivery) collapses the multiples to `step = 0` — a degenerate the committed specs never use (all set a
 * positive constant latency), but guarded (no crash; every seat has delay 0 ⇒ never late).
 */
function deadlineGrid(deliveryBound: number): DeadlineGrid {
	const settings: LateCommitSetting[] = DEADLINE_STEP_MULTIPLES.map((multiple) => ({ step: multiple * deliveryBound, grace: 0 }))
	const subFloorIndex = SUB_FLOOR_MULTIPLE_INDEX
	settings.push({ step: deliveryBound + 1, grace: 0 })
	const atFloorIndex = settings.length - 1
	return { settings, subFloorIndex, atFloorIndex }
}

/** The {@link NamedStepRates} for one `bySetting` row index (0s when the index is out of range / no lifts). */
function namedRatesAt(summary: LateCommitSummary, index: number): NamedStepRates {
	const row = summary.bySetting[index]
	if (row === undefined) {
		return { step: 0, lateLiftFraction: 0, lateParticipantFraction: 0 }
	}
	return { step: row.setting.step, lateLiftFraction: row.lateLiftFraction, lateParticipantFraction: row.lateParticipantFraction }
}

/** Assemble the run's {@link LateCommitRunMetrics} from the summary plus the per-run scalars. */
function buildMetrics(
	summary: LateCommitSummary,
	extra: { queryCount: number; structural: StructuralMetrics; deliveryBound: number; attemptedLiftCount: number },
): LateCommitRunMetrics {
	const grid = deadlineGrid(extra.deliveryBound)
	return {
		...summary,
		queryCount: extra.queryCount,
		meanDegree: extra.structural.meanDegree,
		largestComponentFraction: extra.structural.largestComponentFraction,
		deliveryBound: extra.deliveryBound,
		attemptedLiftCount: extra.attemptedLiftCount,
		atFloor: namedRatesAt(summary, grid.atFloorIndex),
		subFloor: namedRatesAt(summary, grid.subFloorIndex),
	}
}

/**
 * This cell's `deliveryBound` (ms): the per-hop commit-push delivery bound. For the **constant** latency the
 * primary grid uses, it is exactly that value — the clean, exact case every committed spec takes.
 *
 * NOTE: a latency *distribution* makes `deliveryBound` ill-defined. The convention is **observed max per-link
 * latency** (never a silent average) — so for a non-constant distribution this compiles the cell's conditions
 * and takes the maximum `latencyMs` across links. No committed spec exercises this path (all use constant
 * latency); it is defensive. If a distribution-latency late-commit spec is ever added, state the convention in
 * its findings and re-check that the `step` grid still bounds the deepest seat's delay.
 */
function cellDeliveryBound(network: Network, conditions: ConditionsSpec | undefined, conditionsSeed: number): number {
	const latency = conditions?.latency
	if (!latency) {
		return 0 // instant delivery
	}
	if (latency.kind === 'constant') {
		return Math.max(0, Math.round(latency.value))
	}
	const compiled = compileConditions(network, conditions ?? {}, conditionsSeed)
	let maxLatency = 0
	for (const condition of Object.values(compiled.conditions)) {
		if (condition.latencyMs !== undefined && condition.latencyMs > maxLatency) {
			maxLatency = condition.latencyMs
		}
	}
	return maxLatency
}

/** Structural metrics (one per network): actual mean degree and largest-component fraction. */
function structuralMetrics(network: Network): StructuralMetrics {
	return { meanDegree: meanDegree(network), largestComponentFraction: connectedComponents(network).largestFraction }
}
