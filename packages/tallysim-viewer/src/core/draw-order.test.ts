/**
 * Tests for the pure draw-order rank. No sigma, no DOM — just the ordering the two paint tiers rely on: a
 * payment-touched (active) item draws above a resting one, a resting item above a dimmed one, and within the active
 * tier pruned < searched < promised < settled < lit. The absolute numbers are sigma's business (it only compares);
 * these lock the *order*.
 */

import { drawRank } from './draw-order.js'
import type { DrawCategory } from './draw-order.js'

describe('drawRank', () => {
	test('the full chain is strictly increasing: dimmed < resting < pruned < searched < found < promised < settled < lit', () => {
		const chain: DrawCategory[] = ['dimmed', 'resting', 'pruned', 'searched', 'found', 'promised', 'settled', 'lit']
		const ranks = chain.map(drawRank)
		for (let i = 1; i < ranks.length; i += 1) {
			expect(ranks[i]).toBeGreaterThan(ranks[i - 1])
		}
	})

	test('an active item (pruned, the lowest active tier) draws above a resting one', () => {
		expect(drawRank('pruned')).toBeGreaterThan(drawRank('resting'))
	})

	test('a resting item draws above a dimmed one', () => {
		expect(drawRank('resting')).toBeGreaterThan(drawRank('dimmed'))
	})

	test('the lit (hovered/picked) item outranks every other category', () => {
		const others: DrawCategory[] = ['dimmed', 'resting', 'pruned', 'searched', 'found', 'promised', 'settled']
		for (const category of others) {
			expect(drawRank('lit')).toBeGreaterThan(drawRank(category))
		}
	})

	test('settled outranks searched (a committed route draws above the spread marks)', () => {
		expect(drawRank('settled')).toBeGreaterThan(drawRank('searched'))
	})
})
