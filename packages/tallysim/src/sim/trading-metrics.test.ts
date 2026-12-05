/**
 * Unit tests for the pure trading-period summariser (`trading-metrics.ts`): the all-zero empty case (never
 * NaN), the kind × outcome counting, `capacityInUse` = Σ |balance|, and the one documented
 * `strandedCapacity` definition (a tally pinned in the spend direction contributes its wrong-side spare,
 * finite-capped; a fresh tally contributes 0).
 */

import type { BalanceState } from '../capacity.js'
import { strandedCapacity, summarizeTradingPeriod, type ClearingAttempt, type TradingPaymentAttempt } from './trading-metrics.js'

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
