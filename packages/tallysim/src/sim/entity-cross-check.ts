/**
 * The **fast↔real cross-check**: run the SAME cooperative payment sequence on the fast stand-in entity
 * ({@link import('./fast-entity.js').fastEntity}) and the real `taleus-core`-backed entity
 * (`real-entity.ts`) over the SAME network, record a per-payment {@link PaymentCrossCheck} for each, and
 * diff them field by field. On the small networks the real engine CAN run, a passing cross-check is the
 * evidence that the fast entity gives the SAME answers wherever it claims to answer — so the fast entity can
 * be trusted on the bigger networks the real engine cannot reach (docs/spec.md § What is real: "a standing
 * cross-check"; docs/design.md § The entity interface).
 *
 * ── Observer/setup, and deliberately entity-agnostic ─────────────────────────────────────────────────────
 * This module reads the whole graph, drives both entities and aggregates, so it is **observer/setup** (it is
 * classified so in `sim/node-isolation.test.ts`). It takes {@link SimEntity} INSTANCES — it never imports
 * `real-entity.ts` directly — so the neutral `sim/index.ts` barrel (and the browser viewer that bundles it)
 * stay free of taleus-core. A caller that wants to cross-check the real entity imports `realEntity` (and
 * calls `registerRealEntity()`) itself, then hands it in — exactly as `real-entity.test.ts` does.
 *
 * ── What a cross-check captures ──────────────────────────────────────────────────────────────────────────
 * Each payment's record holds EXACTLY the fast entity's declared-scope metrics, computed IDENTICALLY for
 * both entities from one query's run: route existence (the found route + tally path), the consensus outcome
 * (commit/void/pending + the booking's recorded/pending tally counts), the discovery-reach / discovery-cost
 * metrics (via {@link analyzeQuery}), and — the crux across a SEQUENCE — every tally's store balance after
 * the payment booked. Capacity depletes across the sequence exactly as the consensus runner drives it, so a
 * later query's discovery reads the projected terms; if the two stores' `project()` ever drifted, the later
 * query's metrics would diverge and the differ would name it.
 *
 * Driven directly through the consensus runner's core loop (set the self-voting originator → discover →
 * {@link runLiftForOutcome} → {@link bookCommittedLift} on a commit), modelled on `runEntity` /
 * `runFaultEntity` in `real-entity.test.ts` — NOT a new runner. The scope is **cooperative only** (every
 * member online); a non-cooperative scenario could strand a member mid-commit and trip the fast store's
 * partial-commit throw, which the capability-scope assertion in the test forbids.
 */

import type { PruneReason, TraceEvent } from 'tallynet'
import { cloneNetwork, type Network } from '../model.js'
import type { ConditionsSpec } from './conditions.js'
import { runLiftForOutcome } from './consensus-harness.js'
import { bookCommittedLift } from './consensus-runner.js'
import type { SimEntity } from './entity.js'
import { analyzeQuery } from './protocol-metrics.js'
import { buildCircularOutcome } from './route.js'
import { buildSimNetwork, runQuery, type ConsensusConfig, type QueryOutcome, type QuerySpec } from './harness.js'

/** The identity seed the cross-check instantiates both entities with (fixed so a seed replays exactly). */
const CROSS_CHECK_IDENTITY_SEED = 7

/**
 * One payment's cross-checkable shape — EXACTLY the fast entity's declared-scope metrics, computed identically
 * for both entities from one query's run. The differ ({@link diffCrossChecks}) deep-compares every field; a
 * disagreement on any one is a genuine fast-entity bug or an undeclared simplification (never an out-of-scope
 * ask — the test's capability-scope assertion pins that).
 */
export interface PaymentCrossCheck {
	// ── route-existence ──────────────────────────────────────────────────────────────────────────────────
	/** Did discovery (or the clearing stand-in) return a plan for this query? */
	found: boolean
	/** The concrete entity-id route `[from, …, to]` the lift took (circular ⇒ `route[0] === route[last]`); absent when not found. */
	route?: number[]
	/** The tally index of each hop, in order; absent when not found. */
	tallyPath?: number[]
	// ── consensus-commit ─────────────────────────────────────────────────────────────────────────────────
	/** The settled lift outcome; absent when no lift ran (not found). */
	outcome?: 'commit' | 'void' | 'pending'
	/** Tallies the booker recorded — from the {@link import('./consensus-metrics.js').BookingReport} (0 when no booking ran). */
	recordedCount: number
	/** Tallies the booker left pending (0 when no booking ran). */
	pendingCount: number
	// ── discovery-reach ──────────────────────────────────────────────────────────────────────────────────
	/** How many plans discovery returned. */
	plansFound: number
	/** Distinct node ids that emitted any discovery event for this query. */
	nodesTouched: number
	// ── discovery-cost ───────────────────────────────────────────────────────────────────────────────────
	/** `query-sent` count (sub-requests issued) for this query's discovery. */
	messages: number
	/** Max discovery round counter reached. */
	roundsUsed: number
	/** `candidate-pruned` count per reason (all reasons zero-initialised). */
	pruneReasons: Record<PruneReason, number>
	/** Simulated-clock ms to the first `plan-found`; absent when none was found. */
	timeToFirstPlanMs?: number
	/** Simulated-clock ms from query start to the last discovery event (or the settle window for a zero-event session). */
	timeToCompletionMs: number
	// ── capacity — the crux across a SEQUENCE ──────────────────────────────────────────────────────────────
	/** Every tally's store balance after THIS payment booked (unchanged on a non-commit). */
	balancesAfter: number[]
}

/** Tuning for a cross-check run (both entities run under identical options). */
export interface CrossCheckOptions {
	/** Network conditions compiled into the sim (e.g. a raised base `latency` to confirm timing tracks). Omitted ⇒ ideal. */
	conditions?: ConditionsSpec
	/** Seed for the conditions stream. Omitted ⇒ 0. */
	conditionsSeed?: number
	/** Identity seed for both entities' signer/verifier layer. Omitted ⇒ {@link CROSS_CHECK_IDENTITY_SEED}. */
	identitySeed?: number
}

/**
 * Every {@link PaymentCrossCheck} field named exactly once, in the stable order the differ reports them (first
 * mismatch within a payment names the field). This object literal is the single source of truth for the compared
 * set — the same compile-checked pattern as {@link import('./protocol-metrics.js').zeroPruneReasons}: adding a
 * field to `PaymentCrossCheck` without adding it here is a compile error (missing property), so a new field can
 * never silently escape the cross-check — and a stray key not on the interface is a compile error too.
 */
const COMPARED_FIELD_SET: Record<keyof PaymentCrossCheck, true> = {
	found: true,
	route: true,
	tallyPath: true,
	outcome: true,
	recordedCount: true,
	pendingCount: true,
	plansFound: true,
	nodesTouched: true,
	messages: true,
	roundsUsed: true,
	pruneReasons: true,
	timeToFirstPlanMs: true,
	timeToCompletionMs: true,
	balancesAfter: true,
}

/** The compared fields as a list, in insertion order (so the first differing field within a payment is stable). */
const COMPARED_FIELDS = Object.keys(COMPARED_FIELD_SET) as (keyof PaymentCrossCheck)[]

/**
 * Drive ONE entity over `queries` against a fresh clone of `net`, through the consensus runner's core loop,
 * and return a {@link PaymentCrossCheck} per query. A query whose `from === to` is a **circular** (clearing)
 * self-payment and uses {@link buildCircularOutcome} exactly as the consensus runner's circular branch does;
 * every other query runs ordinary discovery. The sim + shared tally store are built ONCE and kept alive, so
 * capacity depletes across the sequence (a later query's discovery reads the projected terms). A per-query
 * `events` array is reset in place (`events.length = 0`) so {@link analyzeQuery} sees only this query's events.
 */
export async function runCrossCheck(entity: SimEntity, net: Network, queries: readonly QuerySpec[], options: CrossCheckOptions = {}): Promise<PaymentCrossCheck[]> {
	const scenarioNet = cloneNetwork(net)
	let currentOrigin = -1
	// The originator self-votes per query (the voter-set-of-one default), re-read per query because `selfVotesFor`
	// closes over `currentOrigin` — exactly how the sweep runner wires it.
	const consensus: ConsensusConfig = {
		identitySeed: options.identitySeed ?? CROSS_CHECK_IDENTITY_SEED,
		selfVotesFor: (id) => id === currentOrigin,
	}
	const population = entity.instantiate({ network: scenarioNet, consensus })
	// One events array for the whole run, reset in place per query (the sink closes over this reference).
	const events: TraceEvent[] = []
	const sim = buildSimNetwork(scenarioNet, options.conditions ?? {}, options.conditionsSeed ?? 0, population.hooks, population.consensusPorts, (event) => events.push(event))
	const liftOptions = population.buildPayload ? { buildPayload: population.buildPayload } : {}
	const { store } = population

	const records: PaymentCrossCheck[] = []
	for (const q of queries) {
		events.length = 0 // reset in place — do NOT reassign (the sink holds this reference)
		currentOrigin = q.from
		const startMs = sim.net.clock.now()
		const outcome = await resolveOutcome(sim, scenarioNet, q)
		let route: number[] | undefined
		let tallyPath: number[] | undefined
		let outcomeKind: 'commit' | 'void' | 'pending' | undefined
		let recordedCount = 0
		let pendingCount = 0
		if (outcome.found) {
			const result = await runLiftForOutcome(sim, scenarioNet, outcome, q, liftOptions)
			if (result) {
				route = result.route
				tallyPath = result.tallyPath
				outcomeKind = result.outcome
				if (result.outcome === 'commit') {
					const report = await bookCommittedLift(sim, scenarioNet, store, result)
					recordedCount = report.recordedCount
					pendingCount = report.pendingCount
				}
			}
		}
		const endMs = sim.net.clock.now()
		const protocol = analyzeQuery(events, outcome, false, { startMs, endMs })
		const record: PaymentCrossCheck = {
			found: outcome.found,
			recordedCount,
			pendingCount,
			plansFound: protocol.plansFound,
			nodesTouched: protocol.nodesTouched,
			messages: protocol.messages,
			roundsUsed: protocol.roundsUsed,
			pruneReasons: protocol.pruneReasons,
			timeToCompletionMs: protocol.timeToCompletionMs,
			balancesAfter: scenarioNet.tallies.map((_tally, t) => store.record(t).balance),
		}
		if (route !== undefined) {
			record.route = route
		}
		if (tallyPath !== undefined) {
			record.tallyPath = tallyPath
		}
		if (outcomeKind !== undefined) {
			record.outcome = outcomeKind
		}
		if (protocol.timeToFirstPlanMs !== undefined) {
			record.timeToFirstPlanMs = protocol.timeToFirstPlanMs
		}
		records.push(record)
	}
	return records
}

/**
 * Resolve one query to the {@link QueryOutcome} its lift runs over — linear discovery, or the circular
 * clearing stand-in for a `from === to` self-payment (mint a real session code with a self-query, then build
 * the shortest cycle from the graph). An origin on no cycle yields a found-nothing outcome that still carries
 * the base session code, so {@link analyzeQuery} can filter the self-query's discovery events by it. Mirrors
 * `consensus-runner.ts`'s `resolveOutcome` and `real-entity.test.ts`'s circular branch.
 */
async function resolveOutcome(sim: Parameters<typeof runQuery>[0], network: Network, q: QuerySpec): Promise<QueryOutcome> {
	if (q.from !== q.to) {
		return runQuery(sim, q)
	}
	const base = await runQuery(sim, q) // mints a real session code (its own plans may be empty)
	// NOTE: this circular self-query now fans out fully (tallynet's round-0 self-match is suppressed — see
	// `consensus-runner.ts` resolveOutcome); its plans are still discarded. Cost only, and only on large graphs.
	// NOTE: buildCircularOutcome builds the cycle from topology, not capacity, so a clearing lift over an
	// already-depleted ring can overshoot a credit bound → the store's bounds check throws. Every scenario here
	// keeps circular amounts small and places the circular FIRST (on fresh balances). If a future scenario adds a
	// large circular after depletion, expect that throw — switch to a capacity-aware cycle finder before doing so.
	return buildCircularOutcome(network, base.sessionCode, q.from) ?? { sessionCode: base.sessionCode, plans: [], found: false }
}

/**
 * Diff two aligned {@link PaymentCrossCheck} arrays (fast vs real) over the same `queries`, returning `null`
 * on full agreement or a human-readable message naming the **first** differing payment: its position in a
 * stable order (the `label` — shape, seed — plus the query index), the query (`from → to`, amount), the
 * field that differs, and both values. Scans payments outermost and {@link COMPARED_FIELDS} innermost, so it
 * stops at the first differing payment and, within it, the first differing field. A length mismatch (which a
 * well-formed cross-check never produces) is reported too.
 *
 * Example: `scale-free seed=3 payment #7 (12→48, amount 10): field "messages" differs — fast=5 real=6`.
 */
export function diffCrossChecks(fast: readonly PaymentCrossCheck[], real: readonly PaymentCrossCheck[], queries: readonly QuerySpec[], label: string): string | null {
	if (fast.length !== real.length) {
		return `${label}: record count differs — fast=${fast.length} real=${real.length}`
	}
	for (let i = 0; i < fast.length; i++) {
		for (const field of COMPARED_FIELDS) {
			const fastValue = format(fast[i][field])
			const realValue = format(real[i][field])
			if (fastValue !== realValue) {
				const q = queries[i]
				return `${label} payment #${i} (${q.from}→${q.to}, amount ${q.amount}): field "${field}" differs — fast=${fastValue} real=${realValue}`
			}
		}
	}
	return null
}

/** Format one field value for comparison and for the differ message (`undefined` stays `undefined`, everything else JSON). */
function format(value: PaymentCrossCheck[keyof PaymentCrossCheck]): string {
	return value === undefined ? 'undefined' : JSON.stringify(value)
}

/** What one cross-check scenario produced: both entities' per-payment records and the differ's verdict. */
export interface CrossCheckResult {
	/** The fast entity's per-payment records. */
	fast: PaymentCrossCheck[]
	/** The real entity's per-payment records. */
	real: PaymentCrossCheck[]
	/** `null` on full agreement, else the first-differing-payment message. */
	mismatch: string | null
}

/**
 * Run the SAME `net` + `queries` (+ optional conditions) on `fast` and on `real`, then diff them. The one
 * top-level export the experiment ticket reuses. `label` names the scenario (shape, seed) for the differ
 * message. Both entities run under identical options, so any disagreement the returned `mismatch` names is a
 * genuine fast-entity divergence.
 */
export async function crossCheckScenario(
	fast: SimEntity,
	real: SimEntity,
	net: Network,
	queries: readonly QuerySpec[],
	label: string,
	options: CrossCheckOptions = {},
): Promise<CrossCheckResult> {
	const fastRecords = await runCrossCheck(fast, net, queries, options)
	const realRecords = await runCrossCheck(real, net, queries, options)
	return { fast: fastRecords, real: realRecords, mismatch: diffCrossChecks(fastRecords, realRecords, queries, label) }
}
