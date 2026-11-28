/**
 * Tests for the pure Filter rule. No sigma, no DOM — hand-built {@link FilterInput} fixtures in, a plain
 * {@link FilterResult} out. Locks the semantics from ux.md § Large networks item 3: Tallies ≥ N and
 * Capacity ≥ X hide (never dim), an unlimited tally passes any capacity floor, a hidden endpoint hides its
 * tally (no dangling edges), the entity count chip reads shown/total, and `availableCriteria` exposes only
 * the criteria the loaded data carries.
 */

import { applyFilter, availableCriteria } from './filter.js'
import type { FilterCriteria, FilterEntity, FilterInput, FilterTally } from './filter.js'

/** A {@link FilterInput} with empty entities/tallies and no criteria; tests override what they exercise. */
function input(over: Partial<FilterInput>): FilterInput {
	return { entities: [], tallies: [], criteria: {}, ...over }
}

/** Entities 0..n-1 with the given tally counts (degrees), by position. */
function entities(tallyCounts: number[]): FilterEntity[] {
	return tallyCounts.map((tallyCount, id) => ({ id, tallyCount }))
}

/** A chain 0–1–2–3 of 3 finite tallies, each total capacity 10, for the endpoint-hidden tests. */
const CHAIN_TALLIES: FilterTally[] = [
	{ index: 0, a: 0, b: 1, totalCapacity: 10 },
	{ index: 1, a: 1, b: 2, totalCapacity: 10 },
	{ index: 2, a: 2, b: 3, totalCapacity: 10 },
]

describe('applyFilter — no criteria', () => {
	test('empty criteria ⇒ inactive, nothing hidden, every entity shown', () => {
		const result = applyFilter(input({ entities: entities([1, 2, 3]), tallies: CHAIN_TALLIES }))
		expect(result).toEqual({
			hiddenNodes: new Set(),
			hiddenEdges: new Set(),
			shownNodeCount: 3,
			totalNodeCount: 3,
			active: false,
		})
	})
})

describe('applyFilter — tallies ≥ N', () => {
	test('hides every entity below the tally-count floor; counts the survivors', () => {
		// Degrees 1, 3, 2, 5; floor 3 keeps entities 1 and 3 (degree 3 and 5), hides 0 and 2.
		const result = applyFilter(input({ entities: entities([1, 3, 2, 5]), criteria: { minTallies: 3 } }))
		expect(result.hiddenNodes).toEqual(new Set([0, 2]))
		expect(result.shownNodeCount).toBe(2)
		expect(result.totalNodeCount).toBe(4)
		expect(result.active).toBe(true)
	})

	test('an entity exactly at the floor passes (≥, not >)', () => {
		const result = applyFilter(input({ entities: entities([2, 3]), criteria: { minTallies: 3 } }))
		expect(result.hiddenNodes).toEqual(new Set([0]))
	})

	test('a floor above the hub degree hides everything → showing 0 of N', () => {
		const result = applyFilter(input({ entities: entities([1, 2, 3]), criteria: { minTallies: 99 } }))
		expect(result.hiddenNodes).toEqual(new Set([0, 1, 2]))
		expect(result.shownNodeCount).toBe(0)
		expect(result.totalNodeCount).toBe(3)
		expect(result.active).toBe(true)
	})
})

describe('applyFilter — capacity ≥ X', () => {
	test('hides a tally below the capacity floor; passes one at or above it', () => {
		const tallies: FilterTally[] = [
			{ index: 0, a: 0, b: 1, totalCapacity: 5 }, // below floor 10 → hidden
			{ index: 1, a: 1, b: 2, totalCapacity: 10 }, // at floor → passes
			{ index: 2, a: 2, b: 3, totalCapacity: 20 }, // above floor → passes
		]
		const result = applyFilter(input({ entities: entities([1, 2, 2, 1]), tallies, criteria: { minCapacity: 10 } }))
		expect(result.hiddenEdges).toEqual(new Set([0]))
		// Capacity is an edge-only criterion: no entity is hidden by it, so all entities still show.
		expect(result.hiddenNodes).toEqual(new Set())
		expect(result.shownNodeCount).toBe(4)
	})

	test('an unlimited (Infinity) tally passes any finite capacity floor — never a NaN-compare', () => {
		const tallies: FilterTally[] = [
			{ index: 0, a: 0, b: 1, totalCapacity: Number.POSITIVE_INFINITY },
			{ index: 1, a: 1, b: 2, totalCapacity: 3 },
		]
		const result = applyFilter(input({ entities: entities([1, 2, 1]), tallies, criteria: { minCapacity: 1000 } }))
		expect(result.hiddenEdges).toEqual(new Set([1])) // only the finite 3 is below 1000; the Infinity passes
	})

	test('a zero-capacity tally (a valid state) fails any positive floor', () => {
		const tallies: FilterTally[] = [{ index: 0, a: 0, b: 1, totalCapacity: 0 }]
		const result = applyFilter(input({ entities: entities([1, 1]), tallies, criteria: { minCapacity: 1 } }))
		expect(result.hiddenEdges).toEqual(new Set([0]))
	})
})

describe('applyFilter — no dangling edges (hidden endpoint ⇒ hidden tally)', () => {
	test('filtering entity 2 out hides every tally touching entity 2, even where capacity passes', () => {
		// Degrees: entity 2 has degree 1 (below floor 2) → hidden; tallies 1 (1-2) and 2 (2-3) touch it and must be
		// hidden although their capacity is fine (no minCapacity set). Tally 0 (0-1) touches neither → shown.
		const result = applyFilter(
			input({ entities: entities([2, 2, 1, 2]), tallies: CHAIN_TALLIES, criteria: { minTallies: 2 } }),
		)
		expect(result.hiddenNodes).toEqual(new Set([2]))
		expect(result.hiddenEdges).toEqual(new Set([1, 2]))
	})

	test('a tally is hidden by a hidden endpoint OR a failed capacity — union of both reasons', () => {
		const tallies: FilterTally[] = [
			{ index: 0, a: 0, b: 1, totalCapacity: 100 }, // endpoints fine; capacity fine → shown
			{ index: 1, a: 1, b: 2, totalCapacity: 1 }, // capacity below floor → hidden (capacity reason)
			{ index: 2, a: 2, b: 3, totalCapacity: 100 }, // endpoint 3 hidden by degree → hidden (endpoint reason)
		]
		// Degrees 2,2,2,1: entity 3 (degree 1) fails the tally floor of 2.
		const result = applyFilter(
			input({ entities: entities([2, 2, 2, 1]), tallies, criteria: { minTallies: 2, minCapacity: 10 } }),
		)
		expect(result.hiddenNodes).toEqual(new Set([3]))
		expect(result.hiddenEdges).toEqual(new Set([1, 2]))
	})
})

describe('applyFilter — active flag edge cases', () => {
	test('minTallies: 0 is a set criterion (active) that hides nothing → showing N of N', () => {
		const result = applyFilter(input({ entities: entities([0, 1, 2]), criteria: { minTallies: 0 } }))
		expect(result.active).toBe(true)
		expect(result.hiddenNodes).toEqual(new Set())
		expect(result.shownNodeCount).toBe(3)
	})
})

describe('availableCriteria — only the data that exists', () => {
	test('phase-3 data (no profiles) ⇒ tally-count + capacity only', () => {
		expect(availableCriteria({ hasProfiles: false })).toEqual(['minTallies', 'minCapacity'])
	})

	test('the profile criterion appears once profiles exist (ux.md "profile filter appears when profiles exist")', () => {
		expect(availableCriteria({ hasProfiles: true })).toEqual(['minTallies', 'minCapacity', 'profile'])
	})
})

// A tiny type-level reminder that FilterCriteria stays optional-only (the shell maps empty inputs to undefined).
const _criteriaShape: FilterCriteria = {}
void _criteriaShape
