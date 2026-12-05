/**
 * Unit tests for the pure trading-period summariser (`trading-metrics.ts`): the all-zero empty case (never
 * NaN), the kind × outcome counting, `capacityInUse` = Σ |balance|, and the one documented
 * `strandedCapacity` definition (a tally pinned in the spend direction contributes its wrong-side spare,
 * finite-capped; a fresh tally contributes 0).
 */

import type { BalanceState } from '../capacity.js'
import { isPinnedAtCapacity, strandedCapacity, summarizeTradingPeriod, type ClearingAttempt, type TradingPaymentAttempt } from './trading-metrics.js'

/** A quick BalanceState literal. */
function state(balance: number, stockCreditLimit: number, foilCreditLimit: number): BalanceState {
	return { balance, stockCreditLimit, foilCreditLimit }
}

describe('summarizeTradingPeriod', () => {
	it('yields the all-zero metrics on empty inputs — every numeric field 0, byProfile empty, none NaN', () => {
		const metrics = summarizeTradingPeriod([], [])
		expect(metrics.byProfile).toEqual({})
		// `Object.entries` on a fixed-shape (non-index) object types its values `any`; cast to the known
		// record so the per-field assertion stays type-safe (every metric but byProfile is a number).
		for (const [key, value] of Object.entries(metrics as unknown as Record<string, number | object>)) {
			if (key === 'byProfile') {
				continue
			}
			expect({ key, value }).toEqual({ key, value: 0 })
		}
	})

	it('counts attempts by outcome and by kind independently', () => {
		const attempts: TradingPaymentAttempt[] = [
			{ kind: 'repeat', outcome: 'committed' },
			{ kind: 'repeat', outcome: 'committed' },
			{ kind: 'one-off', outcome: 'committed' },
			{ kind: 'one-off', outcome: 'settled-outside' },
			{ kind: 'repeat', outcome: 'failed' },
			{ kind: 'one-off', outcome: 'pending' },
		]
		const metrics = summarizeTradingPeriod(attempts, [])
		expect(metrics.paymentsAttempted).toBe(6)
		expect(metrics.paymentsCommitted).toBe(3)
		expect(metrics.paymentsSettledOutside).toBe(1)
		expect(metrics.paymentsFailed).toBe(1)
		expect(metrics.paymentsPending).toBe(1)
		expect(metrics.paymentsRepeat).toBe(3)
		expect(metrics.paymentsOneOff).toBe(3)
	})

	it('capacityInUse is the sum of absolute balances', () => {
		const balances = [state(5, 10, 10), state(-7, 10, 10), state(0, 10, 10)]
		expect(summarizeTradingPeriod([], balances).capacityInUse).toBe(12)
	})

	it('keeps the observability placeholder fields zero regardless of inputs', () => {
		const clearing: ClearingAttempt[] = [{ outcome: 'committed', recovered: 7 }]
		const metrics = summarizeTradingPeriod([{ kind: 'repeat', outcome: 'committed' }], [state(3, 5, 5)], clearing, [4])
		expect(metrics.paymentsRouteExisted).toBe(0)
		expect(metrics.paymentsSuccessGivenRoute).toBe(0)
	})

	it('omitted clearing / calledDue default to empty — a payments-only caller gets the same zeros as before', () => {
		const metrics = summarizeTradingPeriod([{ kind: 'repeat', outcome: 'committed' }], [state(3, 5, 5)])
		expect(metrics.clearingLiftsStarted).toBe(0)
		expect(metrics.clearingLiftsCommitted).toBe(0)
		expect(metrics.clearingLiftsNoLoop).toBe(0)
		expect(metrics.clearingLiftsRefused).toBe(0)
		expect(metrics.capacityRecoveredByClearing).toBe(0)
		expect(metrics.debtsCalledDue).toBe(0)
		expect(metrics.valueCalledDue).toBe(0)
	})

	it('counts clearing attempts by outcome, sums recovered, and counts/sums the called-due values', () => {
		const clearing: ClearingAttempt[] = [
			{ outcome: 'committed', recovered: 15 },
			{ outcome: 'committed', recovered: 5 },
			{ outcome: 'no-loop', recovered: 0 },
			{ outcome: 'refused', recovered: 0 },
			{ outcome: 'pending', recovered: 0 },
		]
		const metrics = summarizeTradingPeriod([], [], clearing, [10, 3])
		expect(metrics.clearingLiftsStarted).toBe(5)
		expect(metrics.clearingLiftsCommitted).toBe(2)
		expect(metrics.clearingLiftsNoLoop).toBe(1)
		expect(metrics.clearingLiftsRefused).toBe(1)
		// `pending` counts in started only — visible as the started − committed − noLoop − refused gap (= 1).
		expect(metrics.capacityRecoveredByClearing).toBe(20)
		expect(metrics.debtsCalledDue).toBe(2)
		expect(metrics.valueCalledDue).toBe(13)
	})
})

describe('strandedCapacity', () => {
	it('a tally pinned in the spend direction (capFoilToStock = 0) contributes its wrong-side spare', () => {
		// balance at +stockCreditLimit ⇒ foil→stock capacity 0; spare = capStockToFoil = balance + foilCreditLimit.
		expect(strandedCapacity(state(10, 10, 5))).toBe(15)
		const balances = [state(10, 10, 5), state(0, 10, 5)]
		expect(summarizeTradingPeriod([], balances).capacityStranded).toBe(15)
	})

	it('a fresh (unpinned) tally contributes 0', () => {
		expect(strandedCapacity(state(0, 10, 5))).toBe(0)
		expect(strandedCapacity(state(9, 10, 5))).toBe(0) // one unit of spend room left ⇒ not stranded
	})

	it('guards an unlimited wrong side with finiteCap (MAX_SAFE_INTEGER, never Infinity)', () => {
		expect(strandedCapacity(state(10, 10, Number.POSITIVE_INFINITY))).toBe(Number.MAX_SAFE_INTEGER)
	})

	it('is symmetric: a tally pinned in the REVERSE direction (capStockToFoil = 0) strands the spend-side spare', () => {
		// balance at −foilCreditLimit ⇒ stock→foil capacity 0; spare = capFoilToStock = stockLimit − balance = 15.
		expect(strandedCapacity(state(-5, 10, 5))).toBe(15)
	})

	it('a tally with both limits 0 contributes 0 (no spare room to strand)', () => {
		expect(strandedCapacity(state(0, 0, 0))).toBe(0)
	})
})

describe('summarizeTradingPeriod — by-profile split', () => {
	it('buckets attempts by originator profile, merges holdings, and emits keys sorted — an untagged attempt joins no bucket', () => {
		const attempts: TradingPaymentAttempt[] = [
			{ kind: 'one-off', outcome: 'committed', profile: 'b' },
			{ kind: 'repeat', outcome: 'failed', profile: 'a' },
			{ kind: 'one-off', outcome: 'settled-outside', profile: 'a' },
			{ kind: 'repeat', outcome: 'committed' }, // no profile ⇒ joins no by-profile bucket (still in the top-line counts)
		]
		// Holdings arrive in b-then-a-then-c order; `c` has a holding but NO attempt (a creditor that only accrued).
		const metrics = summarizeTradingPeriod(attempts, [], [], [], {
			holdings: [
				{ profile: 'a', balance: -5 },
				{ profile: 'a', balance: -5 },
				{ profile: 'b', balance: 10 },
				{ profile: 'c', balance: 0 },
			],
		})
		// Top-line counts include the untagged attempt.
		expect(metrics.paymentsAttempted).toBe(4)
		expect(metrics.paymentsCommitted).toBe(2)
		// Keys are emitted sorted even though the attempts/holdings inserted them as b, a, c.
		expect(Object.keys(metrics.byProfile)).toEqual(['a', 'b', 'c'])
		expect(metrics.byProfile).toEqual({
			a: { paymentsAttempted: 2, paymentsCommitted: 0, paymentsSettledOutside: 1, paymentsFailed: 1, paymentsPending: 0, balanceHeld: -10 },
			b: { paymentsAttempted: 1, paymentsCommitted: 1, paymentsSettledOutside: 0, paymentsFailed: 0, paymentsPending: 0, balanceHeld: 10 },
			c: { paymentsAttempted: 0, paymentsCommitted: 0, paymentsSettledOutside: 0, paymentsFailed: 0, paymentsPending: 0, balanceHeld: 0 },
		})
	})

	it('a profile with neither an attempt nor a holding is absent — never a zero/NaN bucket', () => {
		const metrics = summarizeTradingPeriod([{ kind: 'one-off', outcome: 'committed', profile: 'a' }], [])
		expect(Object.keys(metrics.byProfile)).toEqual(['a'])
		expect(metrics.byProfile.b).toBeUndefined()
	})
})

describe('summarizeTradingPeriod — oracle-gated counts', () => {
	it('counts routeExisted only when true, and successGivenRoute only when a routed attempt committed', () => {
		const attempts: TradingPaymentAttempt[] = [
			{ kind: 'one-off', outcome: 'committed', routeExisted: true }, // in both counts
			{ kind: 'one-off', outcome: 'failed', routeExisted: true }, // routeExisted only
			{ kind: 'one-off', outcome: 'settled-outside', routeExisted: true }, // routeExisted only
			{ kind: 'one-off', outcome: 'committed', routeExisted: false }, // neither (oracle said no route)
			{ kind: 'one-off', outcome: 'committed' }, // neither (undefined — a direct/repeat-style attempt)
		]
		const metrics = summarizeTradingPeriod(attempts, [])
		expect(metrics.paymentsRouteExisted).toBe(3)
		expect(metrics.paymentsSuccessGivenRoute).toBe(1)
	})
})

describe('summarizeTradingPeriod — bad-actor hop buckets', () => {
	it('buckets FAILED attempts by hop distance (0 / 1 / 2+ / ∞-or-absent) and never buckets a non-failed attempt', () => {
		const attempts: TradingPaymentAttempt[] = [
			{ kind: 'one-off', outcome: 'failed', badActorDistance: 0 },
			{ kind: 'one-off', outcome: 'failed', badActorDistance: 1 },
			{ kind: 'one-off', outcome: 'failed', badActorDistance: 2 },
			{ kind: 'one-off', outcome: 'failed', badActorDistance: 7 },
			{ kind: 'one-off', outcome: 'failed', badActorDistance: Infinity },
			{ kind: 'one-off', outcome: 'failed' }, // undefined ⇒ ∞ ⇒ unattributed
			{ kind: 'repeat', outcome: 'committed', badActorDistance: 0 }, // committed ⇒ not bucketed
			{ kind: 'one-off', outcome: 'settled-outside', badActorDistance: 1 }, // settled ⇒ not bucketed
			{ kind: 'one-off', outcome: 'pending', badActorDistance: 0 }, // pending ⇒ not bucketed
		]
		const metrics = summarizeTradingPeriod(attempts, [])
		expect(metrics.paymentsFailed).toBe(6)
		expect(metrics.failedAtDistance0).toBe(1)
		expect(metrics.failedAtDistance1).toBe(1)
		expect(metrics.failedAtDistance2Plus).toBe(2) // distances 2 and 7
		expect(metrics.failedUnattributed).toBe(2) // Infinity and the absent one
		// A bad-actor distance on a non-failed attempt moves no bucket.
		expect(metrics.failedAtDistance0 + metrics.failedAtDistance1 + metrics.failedAtDistance2Plus + metrics.failedUnattributed).toBe(6)
	})
})

describe('summarizeTradingPeriod — clog counting', () => {
	it('counts a tally clogged ONLY when its at-capacity counter equals periodsSoFar', () => {
		const metrics = summarizeTradingPeriod([], [], [], [], { atCapacityPeriods: [3, 2, 3, 0], periodsSoFar: 3 })
		expect(metrics.talliesClogged).toBe(2) // the two tallies pinned at every one of the 3 period-ends
	})

	it('is 0 at periodsSoFar 0 (no period completed yet) and 0 when extras are omitted', () => {
		expect(summarizeTradingPeriod([], [], [], [], { atCapacityPeriods: [0, 0], periodsSoFar: 0 }).talliesClogged).toBe(0)
		expect(summarizeTradingPeriod([], []).talliesClogged).toBe(0)
	})
})

describe('isPinnedAtCapacity', () => {
	it('is true when EITHER directed capacity is fully consumed and the tally has swing', () => {
		expect(isPinnedAtCapacity(state(10, 10, 5))).toBe(true) // capFoilToStock = 0 (balance at +stockLimit)
		expect(isPinnedAtCapacity(state(-5, 10, 5))).toBe(true) // capStockToFoil = 0 (balance at −foilLimit)
	})

	it('is false for an unpinned tally, a both-limits-0 tally, and an unlimited (never-pinnable) tally', () => {
		expect(isPinnedAtCapacity(state(0, 10, 5))).toBe(false) // room both ways
		expect(isPinnedAtCapacity(state(0, 0, 0))).toBe(false) // no swing at all
		expect(isPinnedAtCapacity(state(0, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY))).toBe(false) // both caps Infinity
	})
})
