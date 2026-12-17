/**
 * The **period-stepped trading driver**: run a simulated population's economic life — earn, budget, pay —
 * over the real discovery + consensus execution substrate, one period (day) at a time, yielding one
 * {@link TradingPeriodRecord} per period. This is the real long-run home of "step the economy" (the oracle
 * tier's `EconomyStep` seam stays a no-op; see `scenario.ts`), built on the SAME persistent-node context the
 * consensus sweep runner uses ({@link buildPersistentLiftContext}), so a trading payment executes and books
 * exactly as a sweep lift does. See `docs/design.md` § Trading run.
 *
 * ── The profile seam ─────────────────────────────────────────────────────────────────────────────────────
 * The driver runs only on a **population** {@link NetworkSource}: `materializeProfiledNetwork` yields the
 * network plus the index-aligned {@link EntityProperties} table whose economic fields it consumes —
 * `incomePerPeriod` / `incomePeriod` (already folded into period/amount by the generator; never re-derived
 * here), `spendPerPeriod`, `savingShare`, `timing`, `repeatShare`, `paymentSizeMean` / `paymentSizeSpread`,
 * and the `clearing.*` lift policy (`target` / `bound` / `joinsOthers` — see the clearing section below;
 * `reward` / `clutch` pricing is not modelled yet, the flat relay margin stands in). (`voterRole`,
 * `hostility`, `availabilityShare` are later tickets'.) The generation report is not re-validated — it rides
 * on every period record by reference so the experiment can note `flowClosure`.
 *
 * ── The period loop ──────────────────────────────────────────────────────────────────────────────────────
 * Per period, per entity (ids ascending):
 * - **Earn** — on `period % incomePeriod === 0` (period 0 earns) with `incomePerPeriod > 0`, add
 *   `incomePerPeriod · (1 − savingShare)` to the entity's spendable-budget **accumulator**. Income is
 *   budget, not a balance move — there is no "bank" tally to credit.
 * - **Budget** — the period's spend budget: `min(spendPerPeriod, accumulator)` for `debit` timing (earn
 *   before spend), plain `spendPerPeriod` for `credit` (spend ahead of income — the accumulator may go
 *   negative; staying within limits is the tally gates' job, not the budget's).
 * - **Pay** — draw a size uniformly in `mean ± spread` (ALWAYS one draw, even at spread 0, so the stream
 *   shape is fixed; rounded, clamped ≥ 1); stop when the drawn size exceeds the remaining period budget.
 *   Every dispatched attempt consumes its size from the period budget AND the accumulator — a
 *   settled-outside payment was still transacted (by other means: cash, a bank rail), so it still spends.
 *   Entities with `paymentSizeMean ≤ 0` or a period budget < 1 originate nothing.
 * - **Repeat vs one-off** — one coin per payment (`u < repeatShare` ⇒ repeat). **Repeat**: enumerate the
 *   payer's partners in tally-array order ({@link incidentTallies}), keep those whose directed capacity from
 *   the payer (read off the live store) covers the amount, pick one with a single draw, and drive a
 *   **direct** lift over that one tally — `buildDirectOutcome` + `runLiftForOutcome`, NO discovery (a node
 *   needs no route search to pay an existing partner). The capacity pre-check is load-bearing: the fast
 *   store THROWS on an over-limit booking and the fast resource port promises regardless, so an
 *   under-capacity partner is simply ineligible — which also implements "over-limit counts settled-outside,
 *   never a failure" naturally. The direct lift's session code is minted by the driver itself — a
 *   deterministic counter-derived, structurally valid self-expiring code (see {@link mintDirectSessionCode});
 *   tallynet's consensus validates every record's session code, but settlement never reads the discovery
 *   nonce map, so a code no discovery ever ran is fine. No eligible partner ⇒ fall through to the one-off
 *   path (counted one-off).
 *   **One-off**: draw a distinct target (re-drawn until ≠ self, mirroring `drawPaymentPair`), run real
 *   discovery at `workload.depth`, then drive the found plan as the consensus runner's linear path does.
 * - **Classify** — `commit` ⇒ committed (and booked via {@link bookCommittedLift}, so the next payment sees
 *   the changed capacity); no plan / no route (or `runLiftForOutcome` returns `undefined`) ⇒
 *   settled-outside; `void` ⇒ failed; `pending` ⇒ pending.
 *
 * ── Clearing (local, no global policy) ───────────────────────────────────────────────────────────────────
 * After each entity's payments, the driver checks ITS OWN clearing trigger — a purely node-local rule: any
 * incident tally whose signed **position** (value the partner currently owes this entity on that tally)
 * exceeds the entity's own `clearing.target` by ≥ 1 is a candidate; one trading-stream draw picks which
 * candidate to clear, and the amount is `floor(position − target)` (shed the whole excess, back down to
 * target). At most ONE clearing attempt per entity per period. The lift itself is driven over the existing
 * circular path ({@link buildClearingOutcome} → {@link runLiftForOutcome} → {@link bookCommittedLift}): the
 * loop's first hop is the over-target tally in the shed direction, every hop needs live capacity ≥ amount,
 * interior entities must relay (`clearing.joinsOthers`), and the closing hop honours the origin's own
 * `clearing.bound`. No loop ⇒ **counted** `no-loop` (not failed); a voided lift ⇒ `refused` (a voter majority
 * refused — the rare real clearing failure). On a commit, everyone on the loop nets the flat relay margin
 * (`trading.relayMargin` × amount, rounded; default 0.1%): the lift books uniformly, then per-hop direct
 * settles make hop `i` net `amount − i·fee`, so each relayer keeps exactly `fee` and money is conserved. The
 * margin never touches ordinary payments. `capacityRecoveredByClearing` is measured as the committed loop's
 * tallies' Σ `strandedCapacity` before minus after booking (floored at 0).
 *
 * ── Call due → settle outside ────────────────────────────────────────────────────────────────────────────
 * An unclearable debt is not dead: under the tally's terms the creditor calls it due and is paid by other
 * means — a counted outcome, never a failure. The driver keeps one consecutive-periods-above-threshold
 * counter per tally per SIDE (the creditor side is the side whose extended credit is consumed: the stock for
 * a positive balance — it extended `stockCreditLimit` — and the foil for a negative one). At the END of each
 * period, after every payment and clearing lift has booked (so the sweep never races the booker — the
 * sequential-lift invariant), each side's consumed debt is compared against `callDue.balanceFraction` × its
 * limit (strictly above; an unlimited side never trips): above ⇒ counter + 1, otherwise reset to 0. At
 * `callDue.periods` the creditor calls the WHOLE debt due: the balance moves to exactly zero on the shared
 * record via a direct settle (a direct chit — no lift), the changed capacity is projected into discovery, the
 * value counts in `debtsCalledDue` / `valueCalledDue`, and the counter resets. The period's metrics snapshot
 * is taken AFTER the sweep, so a record reflects its own period's calls.
 *
 * Payments are **strictly ordered** — each lift is awaited (and its booking applied) before the next draw,
 * within and across periods. This is the consensus runner's sequential-lift invariant: a tally's balance
 * between two lifts is defined only under a fixed lift order, so there is no concurrent mode here either.
 * Clearing lifts and call-due settles obey it too: a clearing lift is awaited like a payment, and the
 * call-due sweep's direct settles run between periods, never while a lift is unbooked.
 *
 * ── Memory release (the long-run retention policy) ───────────────────────────────────────────────────────
 * The sequential-lift invariant gives every lift a clean "done" point: once it is classified and (on commit)
 * booked, nothing in the run reads its history again — session codes and per-(lift, tally) liftIds are unique
 * per lift, and the period metrics read only each tally's settled balance. The driver releases at that point:
 * - after every booked lift (one-off, repeat, clearing): `store.releaseLift` drops the lift's settled strand
 *   pledges and idempotency entries (real store only; the fast store keeps no per-lift state);
 * - after every ONE-OFF attempt (the only path that runs discovery), whatever its outcome (committed, failed,
 *   pending, settled-outside): `sim.net.dropSession` evicts the session's discovery contexts from every
 *   node's store — the dominant heap holder in a year-long run (see experiments/RESULTS.md 2026-12-06) —
 *   plus that session's consensus nonce-map entries. Strictly AFTER booking: `proceed` resolves the plan's
 *   nonces through the session's stored contexts, so an early drop would break nonce resolution.
 * None of this changes a byte of output (experiments/verify.sh pins the pilot); the sweeps never release.
 * NOTE: the consensus MemoryTrxStore (one settled record per route node per lift) is NOT released — it is the
 * residual growth's main holder (≈ 0.012 MB heapUsed per entity-period, fine through the 500 × 365 showcase);
 * if runs ever push well past that scale, evict a transaction's consensus records at this same booking-complete
 * point.
 *
 * ── Measurement (the observability tier) ─────────────────────────────────────────────────────────────────
 * - **Oracle ground truth** — at each period START the driver snapshots every tally's live balance off the
 *   shared store and builds a {@link GraphView} + {@link Oracle} from it (once per period, not per payment).
 *   Each one-off attempt records whether `routeExistence(from, to, amount, workload.depth)` said a route
 *   existed at the period's start; the summariser counts those (`paymentsRouteExisted`) and how many of them
 *   committed (`paymentsSuccessGivenRoute`). Direct (repeat) attempts are never oracle-gated — a one-hop
 *   route over an existing tally is trivially routable, so they stay in their own counters. The snapshot is
 *   the period-start view, so a payment late in the period is measured against balances the snapshot didn't
 *   see — the honest, cheap choice (documented in `docs/design.md` § Trading run).
 * - **By profile** — every attempt carries its originator's profile; at period end the driver also hands the
 *   summariser each entity's signed net position keyed by profile (`balanceHeld`).
 * - **Clogs** — a running per-tally counter of period-ends spent pinned at a credit limit
 *   ({@link isPinnedAtCapacity}); `talliesClogged` counts tallies pinned at EVERY period end so far.
 * - **Bad actors over time** — the measured bad-actor set is the run's injected consensus fault sets
 *   (refusers ∪ non-relayers ∪ silent ∪ deadbeats, read off the context's compiled selection) UNION the
 *   entities whose drawn `hostility` property ≠ `none`. NOTE: the `hostility` property is measured but not
 *   yet injected — wiring hostile-profile behaviour into the fault ports is the hostile-trading tier's
 *   (`world/capability.ts` reserves the `trading` capability for it); today only a `scenario.consensus`
 *   block actually injects faults. Hop distances from the nearest bad actor are computed ONCE per run
 *   (multi-source BFS over the undirected tally graph — topology never changes, only balances do); each
 *   failed payment lands in the bucket of its originator's distance (0 / 1 / 2+ / unattributed-∞).
 *
 * ── Seeds ────────────────────────────────────────────────────────────────────────────────────────────────
 * Every driver draw — payment size, the repeat coin, the payee pick, the one-off target, the clearing
 * candidate pick — comes from ONE dedicated stream, `new SeededRandom(trading.seed + runSeed +
 * TRADING_SEED_OFFSET)`, in defined order (periods ascending, entity ids ascending, per payment: size →
 * coin → payee; then one candidate pick iff the entity's clearing trigger fired). No `Math.random`. The other
 * streams keep their usual `+ runSeed` offsets via {@link buildPersistentLiftContext} /
 * `materializeProfiledNetwork`, so a run seed folds across every stream at once.
 */

import { SeededRandom } from 'tallynet/testing'
import { generate as generateSessionCode, type TraceSink } from 'tallynet'
import type { BalanceState } from '../capacity.js'
import { capFoilToStock, capStockToFoil } from '../capacity.js'
import { buildGraphView } from '../graph-view.js'
import type { Network } from '../model.js'
import { Oracle } from '../oracle.js'
import type { EntityProperties } from '../population/model.js'
import {
	TRADING_SEED_OFFSET,
	assertLegacyConsensusPath,
	validateConsensusSpec,
	type SimScenario,
	type TradingCallDueSpec,
	type TradingSpec,
} from '../scenario.js'
import { materializeProfiledNetwork } from '../workload.js'
import { assertScenarioRunnable } from '../world/capability.js'
import type { CompiledConsensusConditions } from './conditions.js'
import { bookCommittedLift, buildPersistentLiftContext, type PersistentLiftContext } from './consensus-runner.js'
import { runLiftForOutcome, type LiftResult } from './consensus-harness.js'
import { resolveEntity, type TallyStore } from './entity.js'
import { runQuery, type QuerySpec } from './harness.js'
import { entityName, linkIdForTally } from './naming.js'
import { buildClearingOutcome, buildDirectOutcome, incidentTallies, type ClearingLoopView, type IncidentEdge } from './route.js'
import {
	isPinnedAtCapacity,
	strandedCapacity,
	summarizeTradingPeriod,
	type ClearingAttempt,
	type EntityHolding,
	type TradingPaymentAttempt,
	type TradingPeriodRecord,
} from './trading-metrics.js'

/**
 * Run one trading run: validate eagerly (throws reach the caller at call time, not first iteration), then
 * return the lazy per-period generator. `trace` (optional) tees every trace event to the given sink — the
 * test tap for assertions like "a repeat-only run sent zero `query-sent` events"; omitted ⇒ no tee.
 *
 * Throws, in plain language, when the scenario carries no `trading` block or its network source is not a
 * population recipe (a plain synthetic network has no per-entity economic profiles to trade on); and through
 * the capability gate when the chosen entity cannot run it — the gate is asked for `consensus-commit` via
 * the `extra` parameter (knob `'trading'`) because NEITHER entity declares the `trading` capability yet the
 * cooperative economy must run on both, so the scenario's own `trading` field deliberately does not trip the
 * gate (see `world/capability.ts`).
 */
export function runTradingRun(scenario: SimScenario, runSeed: number, trace?: TraceSink): AsyncGenerator<TradingPeriodRecord> {
	const trading = scenario.trading
	if (!trading) {
		throw new Error('trading run: the scenario has no `trading` block — add `trading: { periods, seed }` to run the trading driver')
	}
	// 0 is allowed (an empty, well-formed run — the CLI then writes a header-only artifact); negatives are not.
	if (!Number.isInteger(trading.periods) || trading.periods < 0) {
		throw new Error(`trading run: trading.periods must be a non-negative integer, got ${String(trading.periods)}`)
	}
	if (!('population' in scenario.network)) {
		throw new Error(
			'trading run: the network source is not a population recipe — a plain synthetic network has no per-entity ' +
				'economic profiles to trade on (use a `{ population, profiles, seed }` source)',
		)
	}
	if (trading.relayMargin !== undefined && (!Number.isFinite(trading.relayMargin) || trading.relayMargin < 0 || trading.relayMargin >= 1)) {
		throw new Error(`trading run: trading.relayMargin must be a fraction in [0, 1), got ${String(trading.relayMargin)}`)
	}
	if (trading.callDue) {
		const { balanceFraction, periods } = trading.callDue
		if (!Number.isFinite(balanceFraction) || balanceFraction < 0) {
			throw new Error(`trading run: trading.callDue.balanceFraction must be a non-negative finite fraction, got ${String(balanceFraction)}`)
		}
		if (!Number.isInteger(periods) || periods <= 0) {
			throw new Error(`trading run: trading.callDue.periods must be a positive integer, got ${String(periods)}`)
		}
	}
	// Eager, before the lazy generator: refuse a settlement scenario at the call, not at the first period.
	validateConsensusSpec(scenario.consensus)
	assertLegacyConsensusPath(scenario.consensus, 'trading run')
	assertScenarioRunnable(resolveEntity(scenario.entity), scenario, [{ capability: 'consensus-commit', knob: 'trading' }])
	return generatePeriods(scenario, trading, runSeed, trace)
}

/** The lazy period generator behind {@link runTradingRun} (validation already done). One record per period. */
async function* generatePeriods(scenario: SimScenario, trading: TradingSpec, runSeed: number, trace?: TraceSink): AsyncGenerator<TradingPeriodRecord> {
	const { network, properties, report } = materializeProfiledNetwork(scenario.network, runSeed)
	if (network.entityCount < 2) {
		// Degenerate (no distinct payment pair ⇒ no payment): fully-zeroed records for every period, mirroring
		// the consensus runner's sub-two-entity guard. The report still rides on each record.
		for (let period = 0; period < trading.periods; period++) {
			yield { period, metrics: summarizeTradingPeriod([], []), report }
		}
		return
	}

	const ctx = buildPersistentLiftContext(scenario, network, runSeed, trace)
	const incident = incidentTallies(network)
	// Bad-actor hop distances, ONCE per run: the tally topology never changes (only balances move), so the
	// multi-source BFS from the measured bad-actor set is a run-constant. See the module header (Measurement).
	const badActorDistance = hopDistancesFrom(network, incident, collectBadActors(ctx.faults, properties))
	// Running per-tally count of period-ends spent pinned at a credit limit (feeds `talliesClogged`).
	const atCapacityPeriods = new Array<number>(network.tallies.length).fill(0)
	const rng = new SeededRandom(trading.seed + runSeed + TRADING_SEED_OFFSET)
	// Per-entity spendable-budget accumulators (income after saving, minus everything spent). Credit-timing
	// entities may go negative — spend ahead of income is their point; the tally gates bound actual exposure.
	const accumulator = new Array<number>(network.entityCount).fill(0)
	const sessionTtlMs = scenario.consensus?.ttlMs ?? DIRECT_SESSION_TTL_MS
	let directSeq = 0
	const mintSessionCode = (): string => mintDirectSessionCode(ctx.sim.net.clock.now(), sessionTtlMs, runSeed, directSeq++)

	const relayMargin = trading.relayMargin ?? DEFAULT_RELAY_MARGIN
	const callDue = trading.callDue ?? DEFAULT_CALL_DUE
	// One consecutive-periods-above-threshold counter per tally per SIDE (stock-as-creditor / foil-as-creditor).
	const callDueCounters = {
		stock: new Array<number>(network.tallies.length).fill(0),
		foil: new Array<number>(network.tallies.length).fill(0),
	}

	for (let period = 0; period < trading.periods; period++) {
		// NOTE: builds the oracle once per period against live balances (O(network) + one bounded BFS per
		// one-off attempt); if periods × N gets large, sample periods or cache/patch the graph view.
		const oracle = liveOracle(network, ctx.store)
		const attempts: TradingPaymentAttempt[] = []
		const clearing: ClearingAttempt[] = []
		for (let payer = 0; payer < network.entityCount; payer++) {
			const props = properties[payer]
			if (period % props.incomePeriod === 0 && props.incomePerPeriod > 0) {
				accumulator[payer] += props.incomePerPeriod * (1 - props.savingShare)
			}
			let budget = props.timing === 'debit' ? Math.min(props.spendPerPeriod, accumulator[payer]) : props.spendPerPeriod
			if (props.paymentSizeMean > 0 && budget >= 1) {
				while (budget >= 1) {
					const size = drawPaymentSize(props, rng)
					if (size > budget) {
						break // the draw is consumed either way (fixed stream shape); an unaffordable size ends the period's spending
					}
					budget -= size
					accumulator[payer] -= size
					attempts.push(await payOnce(ctx, network, props, incident[payer], payer, size, scenario.workload.depth, rng, mintSessionCode, oracle, badActorDistance[payer]))
				}
			}
			// The clearing trigger runs for EVERY entity (a pure accumulator — e.g. a no-spend creditor — is
			// exactly who needs to clear), after its own payments, at most once per period. See the module header.
			const attempt = await clearOnce(ctx, network, properties, incident[payer], payer, relayMargin, scenario.workload.depth, rng, mintSessionCode)
			if (attempt) {
				clearing.push(attempt)
			}
		}
		// Period end, after every lift booked: the call-due sweep (direct settles — never racing the booker).
		const calledDue = await sweepCallDue(ctx, network, callDue, callDueCounters)
		const balances = allBalances(ctx.store, network)
		for (let tally = 0; tally < balances.length; tally++) {
			if (isPinnedAtCapacity(balances[tally])) {
				atCapacityPeriods[tally]++
			}
		}
		yield {
			period,
			metrics: summarizeTradingPeriod(attempts, balances, clearing, calledDue, {
				holdings: entityHoldings(ctx.store, network, properties, incident),
				atCapacityPeriods,
				periodsSoFar: period + 1,
			}),
			report,
		}
	}
}

/**
 * The run's measured **bad-actor set**: the injected consensus fault selection (refusers ∪ non-relayers ∪
 * silent ∪ deadbeats — exactly what the network wiring was built from) union the entities whose drawn
 * `hostility` property is not `none`. The property is measured-but-not-yet-injected (see the module header);
 * including it keeps the measurement stable when the hostile-trading tier wires it into the fault ports.
 */
function collectBadActors(faults: CompiledConsensusConditions, properties: readonly EntityProperties[]): Set<number> {
	const actors = new Set<number>([...faults.refusers, ...faults.nonRelayers, ...faults.silent, ...faults.deadbeats])
	properties.forEach((props, entity) => {
		if (props.hostility !== 'none') {
			actors.add(entity)
		}
	})
	return actors
}

/**
 * Hop distance of every entity from the NEAREST member of `sources`, over the undirected tally graph
 * (multi-source BFS — a tie between two actors resolves to the lower distance by construction). `Infinity`
 * where no source reaches an entity (including the no-bad-actor run), which the summariser counts as
 * unattributed rather than forcing into a bucket.
 */
function hopDistancesFrom(network: Network, incident: readonly IncidentEdge[][], sources: ReadonlySet<number>): number[] {
	const distance = new Array<number>(network.entityCount).fill(Infinity)
	const queue: number[] = []
	for (const source of sources) {
		if (source >= 0 && source < network.entityCount && distance[source] !== 0) {
			distance[source] = 0
			queue.push(source)
		}
	}
	for (let head = 0; head < queue.length; head++) {
		const current = queue[head]
		for (const { other } of incident[current]) {
			if (distance[other] === Infinity) {
				distance[other] = distance[current] + 1
				queue.push(other)
			}
		}
	}
	return distance
}

/**
 * Build the period-start **oracle snapshot**: every tally's LIVE balance + limits off the shared store,
 * compiled into a fresh {@link GraphView} + {@link Oracle}. The model network's tallies stay at their setup
 * values (the store holds the live balances — see `consensus-runner.ts`), so this is the one place the
 * oracle sees what the run has actually booked.
 */
function liveOracle(network: Network, store: TallyStore): Oracle {
	const tallies = network.tallies.map((tally, index) => {
		const record = store.record(index)
		return {
			stock: tally.stock,
			foil: tally.foil,
			balance: record.balance,
			stockCreditLimit: record.stockCreditLimit,
			foilCreditLimit: record.foilCreditLimit,
		}
	})
	return new Oracle(buildGraphView({ entityCount: network.entityCount, tallies, meta: network.meta }))
}

/** Each entity's period-end holding: its profile and its signed net position summed over incident tallies. */
function entityHoldings(store: TallyStore, network: Network, properties: readonly EntityProperties[], incident: readonly IncidentEdge[][]): EntityHolding[] {
	return properties.map((props, entity) => {
		let balance = 0
		for (const { tally } of incident[entity]) {
			balance += positionOf(store.record(tally), network, tally, entity)
		}
		return { profile: props.profile, balance }
	})
}

/** Default relay margin on clearing lifts: 0.1% of the amount moved per relayer. */
const DEFAULT_RELAY_MARGIN = 0.001

/** Default call-due policy: a debt above 80% of its limit for 30 consecutive periods is called due. */
const DEFAULT_CALL_DUE: TradingCallDueSpec = { balanceFraction: 0.8, periods: 30 }

/**
 * One entity's signed **position** on a tally: the value the partner currently owes it (positive) or it owes
 * the partner (negative) — `+balance` for the stock, `−balance` for the foil (the balance is what the foil
 * owes the stock). The clearing trigger and the `bound` room both read this.
 */
function positionOf(state: BalanceState, network: Network, tally: number, entity: number): number {
	return network.tallies[tally].stock === entity ? state.balance : -state.balance
}

/**
 * Run one entity's clearing trigger and (when it fires) drive the clearing lift; `undefined` when the trigger
 * does not fire (no candidate tally — then NO draw is consumed). Candidates are the entity's incident tallies
 * (tally-array order) whose position exceeds its own `clearing.target` by ≥ 1 (floored — amounts stay
 * integers for the real store); one trading-stream draw picks the candidate; the amount is the whole floored
 * excess. The loop search is capacity- and policy-aware ({@link buildClearingOutcome}); a commit books via the
 * ONE shared booker, then nets the relay margin, and measures recovered stranded capacity over the loop's
 * tallies (before minus after, floored at 0).
 */
async function clearOnce(
	ctx: PersistentLiftContext,
	network: Network,
	properties: readonly EntityProperties[],
	partners: readonly IncidentEdge[],
	entity: number,
	relayMargin: number,
	depth: number,
	rng: SeededRandom,
	mintSessionCode: () => string,
): Promise<ClearingAttempt | undefined> {
	const policy = properties[entity].clearing
	const candidates: { tally: number; amount: number }[] = []
	for (const { tally } of partners) {
		const excess = Math.floor(positionOf(ctx.store.record(tally), network, tally, entity) - policy.target)
		if (excess >= 1) {
			candidates.push({ tally, amount: excess })
		}
	}
	if (candidates.length === 0) {
		return undefined
	}
	const { tally, amount } = candidates[rng.nextInt(candidates.length)]
	const view: ClearingLoopView = {
		capacity: (t, from) => directedCapacity(ctx.store.record(t), network, t, from),
		joins: (e) => properties[e].clearing.joinsOthers,
		closingRoom: (t) => policy.bound - positionOf(ctx.store.record(t), network, t, entity),
	}
	// NOTE: god-view stand-in — the loop is built from the known graph, not protocol-found. When
	// `feat-tallysim-clearing-trace` lands the protocol-found loop, it swaps the circular branch internally
	// (resolveOutcome / buildClearingOutcome); this call site does not change.
	const outcome = buildClearingOutcome(network, mintSessionCode(), entity, tally, amount, view)
	if (!outcome) {
		return { outcome: 'no-loop', recovered: 0 } // counted, not failed (spec: no viable loop through the origin)
	}
	ctx.events.length = 0 // reset in place — the sink holds this reference
	ctx.setOrigin(entity)
	const query: QuerySpec = { from: entity, to: entity, amount, depth }
	const result = await runLiftForOutcome(ctx.sim, network, outcome, query, ctx.liftOptionsFor(entity))
	if (!result) {
		return { outcome: 'no-loop', recovered: 0 } // defensive: the built outcome always carries one plan
	}
	if (result.outcome !== 'commit') {
		return { outcome: result.outcome === 'void' ? 'refused' : 'pending', recovered: 0 }
	}
	const before = strandedOnTallies(ctx.store, result.tallyPath)
	await bookCommittedLift(ctx.sim, network, ctx.store, result)
	ctx.store.releaseLift?.(result.sessionCode, result.tallyPath) // booking complete — this lift's history is dead
	await applyRelayMargin(ctx, network, result, relayMargin)
	const after = strandedOnTallies(ctx.store, result.tallyPath)
	return { outcome: 'committed', recovered: Math.max(0, before - after) }
}

/** Σ {@link strandedCapacity} over a lift's (distinct) tallies — the recovered-capacity before/after probe. */
function strandedOnTallies(store: TallyStore, tallyPath: readonly number[]): number {
	let sum = 0
	for (const tally of new Set(tallyPath)) {
		sum += strandedCapacity(store.record(tally))
	}
	return sum
}

/**
 * Net the flat relay margin on a committed clearing lift. The lift booked uniformly at `amount`; hop `i`
 * should net `amount − i·fee` (`fee = round(relayMargin · amount)`), so each relayer keeps exactly `fee` and
 * the origin receives `amount − (hops−1)·fee` back — money conserved. Implemented as per-hop direct settles
 * REVERSING `i·fee` on hop `i` (safe within bounds: the forward booking just freed `amount ≥ i·fee` of reverse
 * room on every hop, guarded below against a misconfigured margin). A fee that rounds to 0 nets nothing and
 * settles nothing — byte-identical to no margin, which is also why ordinary payments (which never enter here)
 * are untouched.
 */
async function applyRelayMargin(ctx: PersistentLiftContext, network: Network, result: LiftResult, relayMargin: number): Promise<void> {
	const fee = Math.round(relayMargin * result.amount)
	if (fee <= 0) {
		return
	}
	const hops = result.tallyPath.length
	if ((hops - 1) * fee > result.amount) {
		throw new Error(
			`trading run: relay margin ${relayMargin} over ${hops} hops exceeds the cleared amount ${result.amount} — lower trading.relayMargin`,
		)
	}
	for (let i = 1; i < hops; i++) {
		await settleDirect(ctx, network, result.tallyPath[i], result.route[i + 1], i * fee)
	}
}

/**
 * Book one direct (outside-lift) settle into the shared store AND project the changed capacity into the live
 * discovery link terms — exactly as {@link bookCommittedLift} projects a booked hop, so the next query sees it.
 */
async function settleDirect(ctx: PersistentLiftContext, network: Network, tally: number, from: number, amount: number): Promise<void> {
	await ctx.store.settle(network, tally, from, amount)
	ctx.sim.net.updateLinkTerms(linkIdForTally(tally), entityName(network.tallies[tally].stock), ctx.store.project(network, tally))
}

/**
 * The period-end call-due sweep (see the module header): per tally (ascending), per side — stock-as-creditor
 * first, then foil, each reading the LIVE record (so one side's settle is visible to the other) — compare the
 * consumed debt against `balanceFraction` × that side's limit (strictly above; an unlimited side never trips):
 * above ⇒ counter + 1, else reset to 0; at `periods`, settle the WHOLE debt to zero (a direct settle from the
 * creditor — the balance moves toward zero and cannot overshoot, the debt itself being the called portion),
 * record its value, and reset the counter. Returns the called values in sweep order.
 */
async function sweepCallDue(
	ctx: PersistentLiftContext,
	network: Network,
	spec: TradingCallDueSpec,
	counters: { stock: number[]; foil: number[] },
): Promise<number[]> {
	const called: number[] = []
	for (let tally = 0; tally < network.tallies.length; tally++) {
		const { stock, foil } = network.tallies[tally]
		const side = async (counter: number[], creditor: number, debtOf: (rec: BalanceState) => number, limitOf: (rec: BalanceState) => number): Promise<void> => {
			const rec = ctx.store.record(tally)
			const debt = debtOf(rec)
			const limit = limitOf(rec)
			if (!(Number.isFinite(limit) && debt > spec.balanceFraction * limit && debt > 0)) {
				counter[tally] = 0
				return
			}
			counter[tally]++
			if (counter[tally] >= spec.periods) {
				await settleDirect(ctx, network, tally, creditor, debt)
				called.push(debt)
				counter[tally] = 0
			}
		}
		await side(counters.stock, stock, (rec) => rec.balance, (rec) => rec.stockCreditLimit)
		await side(counters.foil, foil, (rec) => -rec.balance, (rec) => rec.foilCreditLimit)
	}
	return called
}

/** TTL for a direct lift's synthesized session code — matches `buildLift`'s transaction-code default. */
const DIRECT_SESSION_TTL_MS = 600_000

/**
 * Mint a deterministic, **structurally valid** session code for a direct lift. tallynet validates every
 * record's session code (a 32-byte self-expiring token: 8-byte expiry + 24 further bytes — see
 * `tallynet/src/session-code.ts`), so a plain label string is refused; but the bytes past the expiry carry
 * no meaning to settlement (the nonce map is never read for a session no discovery ran), so a **counter**
 * stands in for the randomness: the 24 bytes encode `(runSeed, seq)`, making each direct lift's code unique
 * per lift and byte-reproducible run to run. Validity (expiry within the peer ceiling) comes from the sim
 * clock's `now + ttlMs`.
 */
function mintDirectSessionCode(now: number, ttlMs: number, runSeed: number, seq: number): string {
	const counter = new Uint8Array(24)
	const view = new DataView(counter.buffer)
	view.setBigUint64(0, BigInt.asUintN(64, BigInt(Math.trunc(runSeed))))
	view.setBigUint64(8, BigInt.asUintN(64, BigInt(seq)))
	return generateSessionCode(ttlMs, { now, random: { randomBytes: (length) => counter.slice(0, length) } })
}

/**
 * Draw one payment size: uniform in `mean ± spread`, rounded, clamped ≥ 1. ALWAYS consumes exactly one
 * draw — a spread of 0 still draws, so the stream shape never depends on the profile's values.
 */
function drawPaymentSize(props: EntityProperties, rng: SeededRandom): number {
	const u = rng.nextFloat()
	return Math.max(1, Math.round(props.paymentSizeMean + (2 * u - 1) * props.paymentSizeSpread))
}

/**
 * Dispatch one payment of `size` from `payer`: flip the repeat coin, take the repeat (direct) path when an
 * eligible partner exists, else the one-off (discovery) path. Returns the classified attempt, stamped with
 * the originator's profile and bad-actor hop distance (the attributions the summariser buckets by); the
 * one-off path additionally records the period-start oracle's route-existence verdict. Draw order per
 * payment: the coin, then the payee pick (repeat) or the target draws (one-off) — the oracle consumes no
 * draw, so the stream is unchanged from the pre-observability driver.
 */
async function payOnce(
	ctx: PersistentLiftContext,
	network: Network,
	props: EntityProperties,
	partners: readonly IncidentEdge[],
	payer: number,
	size: number,
	depth: number,
	rng: SeededRandom,
	mintSessionCode: () => string,
	oracle: Oracle,
	badActorDistance: number,
): Promise<TradingPaymentAttempt> {
	if (rng.nextFloat() < props.repeatShare) {
		// Repeat: partners in tally-array order whose directed capacity from the payer covers the amount — the
		// pre-check that keeps a direct lift off the fast store's bounds throw (an under-capacity partner is
		// simply ineligible; the payment falls through and, routeless, settles outside — the over-limit rule).
		const eligible = partners.filter(({ tally }) => directedCapacity(ctx.store.record(tally), network, tally, payer) >= size)
		if (eligible.length > 0) {
			const { other } = eligible[rng.nextInt(eligible.length)]
			const attempt = await driveDirect(ctx, network, payer, other, size, depth, mintSessionCode())
			return { ...attempt, profile: props.profile, badActorDistance }
		}
		// No eligible partner: fall through to the one-off path, counted as one-off (the path actually taken).
	}
	const attempt = await driveOneOff(ctx, network, payer, size, depth, rng, oracle)
	return { ...attempt, profile: props.profile, badActorDistance }
}

/** The payer's directed capacity across one tally: payer = stock consumes `capStockToFoil`, payer = foil `capFoilToStock`. */
function directedCapacity(state: BalanceState, network: Network, tally: number, payer: number): number {
	return network.tallies[tally].stock === payer ? capStockToFoil(state) : capFoilToStock(state)
}

/**
 * Drive a **direct** lift (no discovery) over the one tally joining `payer → payee`, under a synthesized
 * deterministic session code (safe: settlement never reads the discovery nonce map — see
 * {@link buildDirectOutcome}). Events reset + origin set exactly as the sweep runner's query loop does.
 */
async function driveDirect(
	ctx: PersistentLiftContext,
	network: Network,
	payer: number,
	payee: number,
	size: number,
	depth: number,
	sessionCode: string,
): Promise<TradingPaymentAttempt> {
	ctx.events.length = 0 // reset in place — the sink holds this reference
	ctx.setOrigin(payer)
	const outcome = buildDirectOutcome(network, sessionCode, payer, payee)
	if (!outcome) {
		// Unreachable from payOnce (the payee came off the incident list), kept for a defensive direct caller.
		return { kind: 'repeat', outcome: 'settled-outside' }
	}
	const query: QuerySpec = { from: payer, to: payee, amount: size, depth }
	const result = await runLiftForOutcome(ctx.sim, network, outcome, query, ctx.liftOptionsFor(payer))
	return classify(ctx, network, 'repeat', result)
}

/**
 * Drive a **one-off** payment: draw a distinct target (re-drawn until ≠ payer, mirroring `drawPaymentPair`),
 * ask the period-start oracle whether a route exists (ground truth — no draw consumed), run real discovery at
 * `depth`, then drive the found plan — the consensus runner's linear path. The attempt carries the oracle's
 * verdict so the summariser can report success-given-route.
 */
async function driveOneOff(
	ctx: PersistentLiftContext,
	network: Network,
	payer: number,
	size: number,
	depth: number,
	rng: SeededRandom,
	oracle: Oracle,
): Promise<TradingPaymentAttempt> {
	let target = rng.nextInt(network.entityCount)
	while (target === payer) {
		target = rng.nextInt(network.entityCount)
	}
	const routeExisted = oracle.routeExistence(payer, target, size, depth).exists
	ctx.events.length = 0 // reset in place, BEFORE discovery (its events belong to this attempt)
	ctx.setOrigin(payer) // before discovery: makeFindAddress re-reads selfVotes per query
	const query: QuerySpec = { from: payer, to: target, amount: size, depth }
	const found = await runQuery(ctx.sim, query)
	const result = await runLiftForOutcome(ctx.sim, network, found, query, ctx.liftOptionsFor(payer))
	const attempt = await classify(ctx, network, 'one-off', result)
	// The attempt is terminal whatever its outcome (settled-outside/failed/pending are never retried), and a
	// commit has just booked inside classify — so this session's discovery contexts are dead on every path.
	// Evicting them (every node's store + nonce-map entries) is what keeps a year-long run's heap flat; it
	// consumes no rng draw, so the payment stream is unchanged.
	await ctx.sim.net.dropSession(found.sessionCode)
	return { ...attempt, routeExisted }
}

/**
 * Classify one attempt's {@link LiftResult} and book a commit. `undefined` (no plan found / none taken) is
 * **settled-outside** — the payment is presumed transacted by other means, NOT a failure, and is not
 * retried. `void` ⇒ failed; `pending` ⇒ pending.
 */
// NOTE: settled-outside is terminal per attempt — no retry at a smaller amount, no alternate-partner second
// try. If experiments need a richer policy (retry ladders, partial payments), add it here as a per-profile knob.
async function classify(
	ctx: PersistentLiftContext,
	network: Network,
	kind: TradingPaymentAttempt['kind'],
	result: LiftResult | undefined,
): Promise<TradingPaymentAttempt> {
	if (!result) {
		return { kind, outcome: 'settled-outside' }
	}
	if (result.outcome === 'commit') {
		await bookCommittedLift(ctx.sim, network, ctx.store, result)
		ctx.store.releaseLift?.(result.sessionCode, result.tallyPath) // booking complete — this lift's history is dead
		return { kind, outcome: 'committed' }
	}
	return { kind, outcome: result.outcome === 'void' ? 'failed' : 'pending' }
}

/** Every tally's current {@link BalanceState} off the live store, tally-array order (read-only by contract). */
function allBalances(store: TallyStore, network: Network): BalanceState[] {
	const balances: BalanceState[] = []
	for (let tally = 0; tally < network.tallies.length; tally++) {
		balances.push(store.record(tally))
	}
	return balances
}
