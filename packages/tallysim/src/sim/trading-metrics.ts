/**
 * Trading-run measurement: **one period's payment attempts + the store's balances in, period metrics out.**
 * A pure module (no network, no clock, no filesystem) in the exact spirit of `consensus-metrics.ts` — the
 * consensus tier's summariser — so it is testable with hand-built attempts and {@link BalanceState}s and
 * reusable unchanged in the browser. The trading driver (`trading-run.ts`) classifies each payment attempt,
 * reads the shared tally store's current records at the end of each period, and calls
 * {@link summarizeTradingPeriod}. See `docs/design.md` § Trading run.
 *
 * The metrics interface is sized for the whole trading-run ticket chain: the payment driver (this ticket)
 * fills the payment and capacity fields; the clearing / call-due / observability tiers fill the rest, which
 * are **zeroed placeholders** here so a period record's shape is stable across the chain from day one.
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
	/** Clearing lifts started this period. Zeroed placeholder — the clearing tier fills it. */
	clearingLiftsStarted: number
	/** Clearing lifts committed. Zeroed placeholder — the clearing tier fills it. */
	clearingLiftsCommitted: number
	/** Clearing attempts that found no loop. Zeroed placeholder — the clearing tier fills it. */
	clearingLiftsNoLoop: number
	/** Clearing lifts refused by a participant's policy. Zeroed placeholder — the clearing tier fills it. */
	clearingLiftsRefused: number
	/** Capacity recovered by clearing (vs {@link TradingPeriodMetrics.capacityStranded}). Zeroed placeholder. */
	capacityRecoveredByClearing: number
	/** Debts called due this period. Zeroed placeholder — the call-due tier fills it. */
	debtsCalledDue: number
	/** Value called due this period. Zeroed placeholder — the call-due tier fills it. */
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
 * The stranded capacity of one tally: when its **spend-direction** capacity (`capFoilToStock` — the
 * buyer-pays-seller direction the profiled generator wires: money flows foil → stock) is fully consumed
 * (= 0), the spare room on the wrong side (`capStockToFoil`, finite-capped so an unlimited tally
 * contributes `MAX_SAFE_INTEGER`, not `Infinity`) is stuck — no ordinary payment uses it, only a circular
 * (clearing) lift can rotate the balance back. Otherwise 0. The ONE definition of "stranded"; the clearing
 * tier (ticket 2) measures `capacityRecoveredByClearing` against this same quantity.
 */
// NOTE: this counts stranding only in the generator's canonical spend direction (foil → stock). The trading
// driver lets ANY entity pay ANY partner, so a tally pinned the other way (stock → foil to its limit) holds
// equally stuck spare room that this does NOT count. Fine now (no consumer reads this field until the clearing
// tier, feat-tallysim-trading-clearing); if that tier needs symmetric stranding, make this direction-aware.
export function strandedCapacity(state: BalanceState): number {
	return capFoilToStock(state) === 0 ? finiteCap(capStockToFoil(state)) : 0
}

/**
 * Summarise one period: count the attempts by outcome and by kind, and derive the capacity view from the
 * store's current records (`capacityInUse` = Σ |balance|; `capacityStranded` = Σ {@link strandedCapacity}).
 * Pure and O(attempts + balances); empty inputs yield the all-zero metrics (never NaN). The later tiers'
 * fields are zeroed here by construction.
 */
export function summarizeTradingPeriod(attempts: readonly TradingPaymentAttempt[], balances: readonly BalanceState[]): TradingPeriodMetrics {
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
		clearingLiftsStarted: 0,
		clearingLiftsCommitted: 0,
		clearingLiftsNoLoop: 0,
		clearingLiftsRefused: 0,
		capacityRecoveredByClearing: 0,
		debtsCalledDue: 0,
		valueCalledDue: 0,
		paymentsRouteExisted: 0,
		paymentsSuccessGivenRoute: 0,
	}
}
