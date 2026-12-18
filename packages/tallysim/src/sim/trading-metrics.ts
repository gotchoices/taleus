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
 * {@link ClearingAttempt}s and called-due values; the observability tier (ticket 3) adds the oracle
 * ground-truth counts, the by-profile split, the clog count and the bad-actor hop-distance buckets — all
 * summarised here from per-attempt attributions and period-end snapshots the driver supplies.
 *
 * Every field is a plain count or sum — never a ratio — so period records aggregate by addition and no
 * guard against 0/0 is needed here (derived rates, e.g. success-given-route, are computed downstream, in
 * the CSV serialiser, with the 0/0 → 0 guard).
 */

import { capFoilToStock, capStockToFoil, totalSwing, type BalanceState } from '../capacity.js'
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
 * - `profile` / `routeExisted` / `badActorDistance` — optional per-attempt attributions the driver supplies
 *   for the observability tier; an attempt without them simply joins no by-profile bucket, no oracle-gated
 *   count, and the unattributed bad-actor bucket.
 */
export interface TradingPaymentAttempt {
	kind: 'repeat' | 'one-off'
	outcome: 'committed' | 'settled-outside' | 'failed' | 'pending'
	/** The originator's profile name; omitted ⇒ the attempt joins no by-profile bucket. */
	profile?: string
	/**
	 * One-off attempts only: whether the **period-start** oracle snapshot said a route existed for this
	 * payment. Deliberately absent on repeat (direct-tally) attempts — they route trivially over an existing
	 * one-hop tally, so they are reported in their own counters and never folded into the oracle-gated rate.
	 */
	routeExisted?: boolean
	/**
	 * Hop distance from the attempt's originator to the **nearest** bad actor over the (undirected) tally
	 * graph: 0 = the originator is itself a bad actor, 1 = a direct partner, 2+ = remote. Ties go to the
	 * lowest distance by construction (nearest actor). `Infinity` (or omitted) = no bad actor reaches the
	 * originator — such a failure counts {@link TradingPeriodMetrics.failedUnattributed}, never forced into
	 * a distance bucket.
	 */
	badActorDistance?: number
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
	/**
	 * One-off attempts for which the **period-start** oracle snapshot said a route existed (a count, so
	 * periods aggregate by addition). Repeat (direct-tally) attempts are never in this count — they route
	 * trivially over an existing one-hop tally and are reported by `paymentsRepeat` instead.
	 */
	paymentsRouteExisted: number
	/**
	 * Of {@link paymentsRouteExisted}, how many the protocol actually committed (a count). The reported
	 * success-given-route **rate** is `paymentsSuccessGivenRoute / paymentsRouteExisted` (0/0 → 0), derived
	 * downstream (CSV serialiser / plots), never stored here.
	 */
	paymentsSuccessGivenRoute: number
	/**
	 * The by-profile split of the payment counts plus each profile's held balance, keyed by profile name
	 * (keys emitted in sorted order, so a serialised record is deterministic). A profile with no entities
	 * and no attempts this run is simply absent — never a NaN bucket.
	 */
	byProfile: Record<string, TradingProfileMetrics>
	/**
	 * Tallies pinned at a credit limit at EVERY period end so far — the network's clogs (spare capacity
	 * stuck on the wrong side for the whole run). Derived from the driver's running per-tally
	 * "period-ends spent at capacity" counter: clogged ⇔ `counter === periods so far`. A tally that clears
	 * even once is never counted clogged again.
	 */
	talliesClogged: number
	/** Failed payments whose originator IS a bad actor (hop distance 0). */
	failedAtDistance0: number
	/** Failed payments whose originator is a bad actor's direct partner (hop distance 1). */
	failedAtDistance1: number
	/** Failed payments whose originator is ≥ 2 hops from every bad actor — the containment read (spec § Measuring). */
	failedAtDistance2Plus: number
	/** Failed payments with no bad actor reachable from the originator (distance ∞) — counted separately, never forced into a bucket. */
	failedUnattributed: number
}

/** One profile's slice of a period: its entities' payment outcomes (by originator) and held balance. */
export interface TradingProfileMetrics {
	/** Payments the profile's entities originated this period. */
	paymentsAttempted: number
	/** Of those, committed. */
	paymentsCommitted: number
	/** Of those, settled outside the network (not failures). */
	paymentsSettledOutside: number
	/** Of those, failed (the lift voided). */
	paymentsFailed: number
	/** Of those, stalled undecided. */
	paymentsPending: number
	/**
	 * Σ signed positions of the profile's entities at period end: value partners currently owe them minus
	 * value they owe partners, summed over every incident tally. Negative = the profile is a net debtor.
	 */
	balanceHeld: number
}

/** One entity's period-end holding the driver hands the summariser: its profile and its signed net position. */
export interface EntityHolding {
	profile: string
	balance: number
}

/** The period-end snapshots the driver supplies beyond the attempt lists (all optional; omitted ⇒ zeroed). */
export interface TradingPeriodExtras {
	/** One entry per entity: profile + signed net position (feeds {@link TradingProfileMetrics.balanceHeld}). */
	holdings?: readonly EntityHolding[]
	/** The driver's running per-tally count of period-ends spent pinned at a credit limit. */
	atCapacityPeriods?: readonly number[]
	/** Periods completed so far INCLUDING this one; a tally is clogged ⇔ its counter equals this. */
	periodsSoFar?: number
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
// NOTE: "pinned" is exact — a directed capacity hitting precisely 0 (balance === a credit limit). Payment
// balances are integers, but the realistic `profiles/` draw credit limits as FLOATS (drawRange, no rounding),
// so a float-limit population's tallies never pin exactly and strandedCapacity / isPinnedAtCapacity / the
// clog count all read ~0 regardless of how loaded the economy is. If a future question needs stranding
// measured over a float-limit population, give this an integer-rounding or small-epsilon tolerance; the
// experiments that exercise this path (experiments/trading-year/) use fixed INTEGER limits on purpose.
export function strandedCapacity(state: BalanceState): number {
	const spend = capFoilToStock(state)
	const reverse = capStockToFoil(state)
	if (spend === 0) {
		return finiteCap(reverse)
	}
	return reverse === 0 ? finiteCap(spend) : 0
}

/**
 * Whether a tally is **pinned at a credit limit**: one directed capacity is fully consumed (0) while the
 * tally has any swing at all (a tally with both limits 0 has no room to pin). The period-end predicate the
 * driver's per-tally at-capacity counter uses; `talliesClogged` counts tallies for which it held at EVERY
 * period end so far. (The related {@link strandedCapacity} measures the *amount* stuck; this is the boolean.)
 */
export function isPinnedAtCapacity(state: BalanceState): boolean {
	return totalSwing(state) > 0 && (capFoilToStock(state) === 0 || capStockToFoil(state) === 0)
}

/**
 * Summarise one period: count the payment attempts by outcome and by kind, count the clearing attempts by
 * outcome and sum their recovered capacity, count/sum the called-due values, and derive the capacity view from
 * the store's current records (`capacityInUse` = Σ |balance|; `capacityStranded` = Σ {@link strandedCapacity}).
 * The observability fields come from the per-attempt attributions (`profile` / `routeExisted` /
 * `badActorDistance`) and the `extras` snapshots; `clearing` / `calledDue` / `extras` all default to empty,
 * so a caller summarising payments alone gets zeros and an empty `byProfile`. Pure and O(attempts + balances
 * + clearing + calledDue + holdings + counters); empty inputs yield the all-zero metrics (never NaN).
 */
export function summarizeTradingPeriod(
	attempts: readonly TradingPaymentAttempt[],
	balances: readonly BalanceState[],
	clearing: readonly ClearingAttempt[] = [],
	calledDue: readonly number[] = [],
	extras: TradingPeriodExtras = {},
): TradingPeriodMetrics {
	let committed = 0
	let settledOutside = 0
	let failed = 0
	let pending = 0
	let repeat = 0
	let oneOff = 0
	let routeExisted = 0
	let successGivenRoute = 0
	let failedAtDistance0 = 0
	let failedAtDistance1 = 0
	let failedAtDistance2Plus = 0
	let failedUnattributed = 0
	const profiles = new Map<string, TradingProfileMetrics>()
	const profileBucket = (name: string): TradingProfileMetrics => {
		let bucket = profiles.get(name)
		if (!bucket) {
			bucket = { paymentsAttempted: 0, paymentsCommitted: 0, paymentsSettledOutside: 0, paymentsFailed: 0, paymentsPending: 0, balanceHeld: 0 }
			profiles.set(name, bucket)
		}
		return bucket
	}
	for (const attempt of attempts) {
		const bucket = attempt.profile !== undefined ? profileBucket(attempt.profile) : undefined
		if (bucket) {
			bucket.paymentsAttempted++
		}
		switch (attempt.outcome) {
			case 'committed': {
				committed++
				if (bucket) {
					bucket.paymentsCommitted++
				}
				if (attempt.routeExisted === true) {
					successGivenRoute++
				}
				break
			}
			case 'settled-outside': {
				settledOutside++
				if (bucket) {
					bucket.paymentsSettledOutside++
				}
				break
			}
			case 'failed': {
				failed++
				if (bucket) {
					bucket.paymentsFailed++
				}
				const distance = attempt.badActorDistance ?? Infinity
				if (distance === 0) {
					failedAtDistance0++
				} else if (distance === 1) {
					failedAtDistance1++
				} else if (Number.isFinite(distance)) {
					failedAtDistance2Plus++
				} else {
					failedUnattributed++
				}
				break
			}
			case 'pending': {
				pending++
				if (bucket) {
					bucket.paymentsPending++
				}
				break
			}
		}
		if (attempt.routeExisted === true) {
			routeExisted++
		}
		if (attempt.kind === 'repeat') {
			repeat++
		} else {
			oneOff++
		}
	}
	for (const holding of extras.holdings ?? []) {
		profileBucket(holding.profile).balanceHeld += holding.balance
	}
	let talliesClogged = 0
	const periodsSoFar = extras.periodsSoFar ?? 0
	if (periodsSoFar > 0) {
		for (const count of extras.atCapacityPeriods ?? []) {
			if (count === periodsSoFar) {
				talliesClogged++
			}
		}
	}
	// Emit byProfile with sorted keys so a serialised record is byte-deterministic whatever order the
	// attempts / holdings arrived in.
	const byProfile: Record<string, TradingProfileMetrics> = {}
	for (const name of [...profiles.keys()].sort()) {
		byProfile[name] = profiles.get(name) as TradingProfileMetrics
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
		paymentsRouteExisted: routeExisted,
		paymentsSuccessGivenRoute: successGivenRoute,
		byProfile,
		talliesClogged,
		failedAtDistance0,
		failedAtDistance1,
		failedAtDistance2Plus,
		failedUnattributed,
	}
}
