/**
 * Trading-run measurement: **one period's payment attempts + the store's balances in, period metrics out.**
 * A pure module (no network, no clock, no filesystem) in the exact spirit of `consensus-metrics.ts` — the
 * consensus tier's summariser — so it is testable with hand-built attempts and {@link BalanceState}s and
 * reusable unchanged in the browser. The trading driver (`trading-run.ts`) classifies each payment attempt,
 * reads the shared tally store's current records at the end of each period, and calls
 * {@link summarizeTradingPeriod}. See `docs/design.md` § Trading run.
 *
 * The metrics interface is sized for the whole trading-run ticket chain: the payment driver (ticket 1)
 * fills the payment and capacity fields; the clearing / call-due tier (ticket 2) hands in its classified
 * {@link ClearingAttempt}s and called-due values, summarised here; only the observability fields remain
 * **zeroed placeholders**, so a period record's shape is stable across the chain from day one.
 *
 * Every derived fraction is guarded against 0/0 (→ 0, never NaN), as the sibling summarisers do — though
 * today's fields are all plain counts and sums, so the guard discipline shows up only in the stranded /
 * in-use definitions never dividing at all.
 */

import { capFoilToStock, capStockToFoil, type BalanceState } from '../capacity.js'
import type { GenerationReport } from '../population/generate.js'
import { finiteCap } from './terms.js'

/**
 * One classified payment attempt the driver hands the summariser.
 *
 * - `kind` — `repeat` (a direct lift over an existing tally, no discovery) vs `one-off` (a discovered
 *   route). A repeat *intent* that found no eligible partner falls through to the one-off path and is
 *   counted `one-off` (the driver classifies by the path actually taken).
 * - `outcome` — `committed` (the lift committed and booked), `settled-outside` (no route / no capacity /
 *   no partner — the payment is presumed transacted by other means: cash, a bank rail; NOT a failure),
 *   `failed` (the lift ran and voided), `pending` (the lift ran and stalled undecided).
 */
export interface TradingPaymentAttempt {
	kind: 'repeat' | 'one-off'
	outcome: 'committed' | 'settled-outside' | 'failed' | 'pending'
}

/**
 * One classified clearing attempt the driver hands the summariser (see `trading-run.ts` § the clearing
 * trigger). `no-loop` is a **counted** outcome, not a failure — the origin lay on no viable loop. `refused`
 * is the rare real clearing failure: the lift ran and voided (a voter majority refused). `pending` (a stalled
 * lift) counts toward `clearingLiftsStarted` only, visible as the `started − committed − noLoop − refused`
 * gap. `recovered` is the stranded capacity (Σ {@link strandedCapacity} over the loop's tallies) a committed
 * lift freed — before-minus-after across the booking, floored at 0; always 0 on a non-commit.
 */
export interface ClearingAttempt {
	outcome: 'committed' | 'no-loop' | 'refused' | 'pending'
	recovered: number
}

/** One period's metrics: the payment counts, the capacity view, and the later tiers' zeroed placeholders. */
export interface TradingPeriodMetrics {
	/** Payments attempted this period (every drawn payment that was dispatched, whatever its outcome). */
	paymentsAttempted: number
	/** Attempts whose lift committed (value moved over tallies). */
	paymentsCommitted: number
	/** Attempts settled outside the tally network (no route / capacity / partner) — not failures. */
	paymentsSettledOutside: number
	/** Attempts whose lift voided (a decided non-commit — e.g. a refuser on the route). */
	paymentsFailed: number
	/** Attempts whose lift stalled undecided (pending). */
	paymentsPending: number
	/** Attempts taken over the repeat (direct, existing-tally) path. */
	paymentsRepeat: number
	/** Attempts taken over the one-off (discovered-route) path. */
	paymentsOneOff: number
	/** Σ |balance| over every tally — total credit capacity currently in use at period end. */
	capacityInUse: number
	/**
	 * Σ stranded capacity over every tally (see {@link strandedCapacity}): spare room stuck on the wrong side
	 * of a pinned tally — the quantity the clearing tier (ticket 2) measures its recovery against.
	 */
	capacityStranded: number
	/** Clearing lifts started this period (every attempt past the trigger, whatever its outcome). */
	clearingLiftsStarted: number
	/** Clearing lifts committed (balance rotated around a loop and booked). */
	clearingLiftsCommitted: number
	/** Clearing attempts whose origin lay on no viable loop — counted, NOT failed. */
	clearingLiftsNoLoop: number
	/** Clearing lifts that ran and voided (a voter majority refused) — the rare real clearing failure. */
	clearingLiftsRefused: number
	/** Stranded capacity freed by committed clearing lifts (vs {@link TradingPeriodMetrics.capacityStranded}). */
	capacityRecoveredByClearing: number
	/** Debts called due this period (creditor called; settled outside the network — a counted outcome). */
	debtsCalledDue: number
	/** Total value called due this period (Σ the called debts, each settled to zero on the shared record). */
	valueCalledDue: number
	/** Attempts for which the oracle says a route existed. Zeroed placeholder — the observability tier. */
	paymentsRouteExisted: number
	/** `committed / routeExisted`, guarded to 0. Zeroed placeholder — the observability tier fills it. */
	paymentsSuccessGivenRoute: number
}

/**
 * One period of a trading run: the period index (0-based), the summarised metrics, and the profiled
 * generator's {@link GenerationReport} — carried on EVERY record **by reference** (one shared object per
 * run), so a consumer of any single period can read `report.flowClosure` without the run header. A
 * population whose flows do not close still runs (it drains; payments increasingly settle outside) — the
 * report is how the experiment notes that.
 */
export interface TradingPeriodRecord {
	/** The period index, `0 .. trading.periods - 1`. */
	period: number
	/** The period's summarised metrics. */
	metrics: TradingPeriodMetrics
	/** The profiled generator's honesty report (shared by reference across the run's records). */
	report: GenerationReport
}

/**
 * The stranded capacity of one tally, **symmetric** over both directions: when either directed capacity is
 * fully consumed (= 0 — the balance pinned at that bound), the spare room on the other side (finite-capped so
 * an unlimited tally contributes `MAX_SAFE_INTEGER`, not `Infinity`) is stuck — no ordinary payment uses it,
 * only a circular (clearing) lift can rotate the balance back. An unpinned tally contributes 0; a tally with
 * both directions at 0 (both limits 0) contributes 0 (there is no spare room to strand). The ONE definition
 * of "stranded"; the clearing tier measures `capacityRecoveredByClearing` against this same quantity.
 * (Ticket 1 counted only the generator's canonical foil → stock spend direction; the trading driver lets ANY
 * entity pay ANY partner, pinning tallies in both orientations, so the clearing tier made it symmetric — the
 * direction-awareness the original NOTE here anticipated.)
 */
export function strandedCapacity(state: BalanceState): number {
	const spend = capFoilToStock(state)
	const reverse = capStockToFoil(state)
	if (spend === 0) {
		return finiteCap(reverse)
	}
	return reverse === 0 ? finiteCap(spend) : 0
}

/**
 * Summarise one period: count the payment attempts by outcome and by kind, count the clearing attempts by
 * outcome and sum their recovered capacity, count/sum the called-due values, and derive the capacity view from
 * the store's current records (`capacityInUse` = Σ |balance|; `capacityStranded` = Σ {@link strandedCapacity}).
 * `clearing` / `calledDue` default to empty, so a caller summarising payments alone gets the same zeros as
 * before. Pure and O(attempts + balances + clearing + calledDue); empty inputs yield the all-zero metrics
 * (never NaN). The observability fields stay zeroed here by construction.
 */
export function summarizeTradingPeriod(
	attempts: readonly TradingPaymentAttempt[],
	balances: readonly BalanceState[],
	clearing: readonly ClearingAttempt[] = [],
	calledDue: readonly number[] = [],
): TradingPeriodMetrics {
	let committed = 0
	let settledOutside = 0
	let failed = 0
	let pending = 0
	let repeat = 0
	let oneOff = 0
	for (const attempt of attempts) {
		switch (attempt.outcome) {
			case 'committed': {
				committed++
				break
			}
			case 'settled-outside': {
				settledOutside++
				break
			}
			case 'failed': {
				failed++
				break
			}
			case 'pending': {
				pending++
				break
			}
		}
		if (attempt.kind === 'repeat') {
			repeat++
		} else {
			oneOff++
		}
	}
	let capacityInUse = 0
	let capacityStranded = 0
	for (const state of balances) {
		capacityInUse += Math.abs(state.balance)
		capacityStranded += strandedCapacity(state)
	}
	let clearingCommitted = 0
	let clearingNoLoop = 0
	let clearingRefused = 0
	let recovered = 0
	for (const attempt of clearing) {
		if (attempt.outcome === 'committed') {
			clearingCommitted++
		} else if (attempt.outcome === 'no-loop') {
			clearingNoLoop++
		} else if (attempt.outcome === 'refused') {
			clearingRefused++
		}
		recovered += attempt.recovered
	}
	let valueCalledDue = 0
	for (const value of calledDue) {
		valueCalledDue += value
	}
	return {
		paymentsAttempted: attempts.length,
		paymentsCommitted: committed,
		paymentsSettledOutside: settledOutside,
		paymentsFailed: failed,
		paymentsPending: pending,
		paymentsRepeat: repeat,
		paymentsOneOff: oneOff,
		capacityInUse,
		capacityStranded,
		clearingLiftsStarted: clearing.length,
		clearingLiftsCommitted: clearingCommitted,
		clearingLiftsNoLoop: clearingNoLoop,
		clearingLiftsRefused: clearingRefused,
		capacityRecoveredByClearing: recovered,
		debtsCalledDue: calledDue.length,
		valueCalledDue,
		paymentsRouteExisted: 0,
		paymentsSuccessGivenRoute: 0,
	}
}
