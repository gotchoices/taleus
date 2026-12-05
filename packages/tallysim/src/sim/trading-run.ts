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
 * here), `spendPerPeriod`, `savingShare`, `timing`, `repeatShare`, `paymentSizeMean` / `paymentSizeSpread`.
 * (`clearing.*`, `voterRole`, `hostility`, `availabilityShare` are later tickets'.) The generation report is
 * not re-validated — it rides on every period record by reference so the experiment can note `flowClosure`.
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
 * Payments are **strictly ordered** — each lift is awaited (and its booking applied) before the next draw,
 * within and across periods. This is the consensus runner's sequential-lift invariant: a tally's balance
 * between two lifts is defined only under a fixed lift order, so there is no concurrent mode here either.
 *
 * ── Seeds ────────────────────────────────────────────────────────────────────────────────────────────────
 * Every driver draw — payment size, the repeat coin, the payee pick, the one-off target — comes from ONE
 * dedicated stream, `new SeededRandom(trading.seed + runSeed + TRADING_SEED_OFFSET)`, in defined order
 * (periods ascending, entity ids ascending, per payment: size → coin → payee). No `Math.random`. The other
 * streams keep their usual `+ runSeed` offsets via {@link buildPersistentLiftContext} /
 * `materializeProfiledNetwork`, so a run seed folds across every stream at once.
 */

import { SeededRandom } from 'tallynet/testing'
import { generate as generateSessionCode, type TraceSink } from 'tallynet'
import type { BalanceState } from '../capacity.js'
import { capFoilToStock, capStockToFoil } from '../capacity.js'
import type { Network } from '../model.js'
import type { EntityProperties } from '../population/model.js'
import { TRADING_SEED_OFFSET, type SimScenario, type TradingSpec } from '../scenario.js'
import { materializeProfiledNetwork } from '../workload.js'
import { assertScenarioRunnable } from '../world/capability.js'
import { bookCommittedLift, buildPersistentLiftContext, type PersistentLiftContext } from './consensus-runner.js'
import { runLiftForOutcome, type LiftResult } from './consensus-harness.js'
import { resolveEntity, type TallyStore } from './entity.js'
import { runQuery, type QuerySpec } from './harness.js'
import { buildDirectOutcome, incidentTallies, type IncidentEdge } from './route.js'
import { summarizeTradingPeriod, type TradingPaymentAttempt, type TradingPeriodRecord } from './trading-metrics.js'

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
	if (!Number.isInteger(trading.periods) || trading.periods <= 0) {
		throw new Error(`trading run: trading.periods must be a positive integer, got ${String(trading.periods)}`)
	}
	if (!('population' in scenario.network)) {
		throw new Error(
			'trading run: the network source is not a population recipe — a plain synthetic network has no per-entity ' +
				'economic profiles to trade on (use a `{ population, profiles, seed }` source)',
		)
	}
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
	const rng = new SeededRandom(trading.seed + runSeed + TRADING_SEED_OFFSET)
	// Per-entity spendable-budget accumulators (income after saving, minus everything spent). Credit-timing
	// entities may go negative — spend ahead of income is their point; the tally gates bound actual exposure.
	const accumulator = new Array<number>(network.entityCount).fill(0)
	const sessionTtlMs = scenario.consensus?.ttlMs ?? DIRECT_SESSION_TTL_MS
	let directSeq = 0
	const mintSessionCode = (): string => mintDirectSessionCode(ctx.sim.net.clock.now(), sessionTtlMs, runSeed, directSeq++)

	for (let period = 0; period < trading.periods; period++) {
		const attempts: TradingPaymentAttempt[] = []
		for (let payer = 0; payer < network.entityCount; payer++) {
			const props = properties[payer]
			if (period % props.incomePeriod === 0 && props.incomePerPeriod > 0) {
				accumulator[payer] += props.incomePerPeriod * (1 - props.savingShare)
			}
			let budget = props.timing === 'debit' ? Math.min(props.spendPerPeriod, accumulator[payer]) : props.spendPerPeriod
			if (props.paymentSizeMean <= 0 || budget < 1) {
				continue
			}
			while (budget >= 1) {
				const size = drawPaymentSize(props, rng)
				if (size > budget) {
					break // the draw is consumed either way (fixed stream shape); an unaffordable size ends the period's spending
				}
				budget -= size
				accumulator[payer] -= size
				attempts.push(await payOnce(ctx, network, props, incident[payer], payer, size, scenario.workload.depth, rng, mintSessionCode))
			}
		}
		yield { period, metrics: summarizeTradingPeriod(attempts, allBalances(ctx.store, network)), report }
	}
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
 * eligible partner exists, else the one-off (discovery) path. Returns the classified attempt. Draw order per
 * payment: the coin, then the payee pick (repeat) or the target draws (one-off).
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
): Promise<TradingPaymentAttempt> {
	if (rng.nextFloat() < props.repeatShare) {
		// Repeat: partners in tally-array order whose directed capacity from the payer covers the amount — the
		// pre-check that keeps a direct lift off the fast store's bounds throw (an under-capacity partner is
		// simply ineligible; the payment falls through and, routeless, settles outside — the over-limit rule).
		const eligible = partners.filter(({ tally }) => directedCapacity(ctx.store.record(tally), network, tally, payer) >= size)
		if (eligible.length > 0) {
			const { other } = eligible[rng.nextInt(eligible.length)]
			return driveDirect(ctx, network, payer, other, size, depth, mintSessionCode())
		}
		// No eligible partner: fall through to the one-off path, counted as one-off (the path actually taken).
	}
	return driveOneOff(ctx, network, payer, size, depth, rng)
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
 * run real discovery at `depth`, then drive the found plan — the consensus runner's linear path.
 */
async function driveOneOff(
	ctx: PersistentLiftContext,
	network: Network,
	payer: number,
	size: number,
	depth: number,
	rng: SeededRandom,
): Promise<TradingPaymentAttempt> {
	let target = rng.nextInt(network.entityCount)
	while (target === payer) {
		target = rng.nextInt(network.entityCount)
	}
	ctx.events.length = 0 // reset in place, BEFORE discovery (its events belong to this attempt)
	ctx.setOrigin(payer) // before discovery: makeFindAddress re-reads selfVotes per query
	const query: QuerySpec = { from: payer, to: target, amount: size, depth }
	const found = await runQuery(ctx.sim, query)
	const result = await runLiftForOutcome(ctx.sim, network, found, query, ctx.liftOptionsFor(payer))
	return classify(ctx, network, 'one-off', result)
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
