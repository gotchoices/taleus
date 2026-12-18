/**
 * Tests for the pure Focus rule. No sigma, no DOM — hand-built {@link FocusInput} fixtures (plain object
 * literals, `new Set([...])`, a `neighbours` function built from a small tally list) in, a plain
 * {@link FocusResult} out. Locks the semantics from ux.md § Large networks item 1: Payment dims, Path
 * shows-only (hides the rest), Neighbourhood hides, and the inert fallback for each mode with no data.
 */

import { computeFocus, isPathIsolated } from './focus.js'
import type { FocusInput, FocusMode, FocusTally } from './focus.js'

/** A {@link FocusInput} with every field defaulted to empty/off; tests override only what they exercise. */
function input(over: Partial<FocusInput> & Pick<FocusInput, 'mode'>): FocusInput {
	return {
		nodeCount: 0,
		tallies: [],
		neighbours: () => [],
		touchedNodes: new Set(),
		touchedEdges: new Set(),
		...over,
	}
}

/** Undirected adjacency built from a list of `[a, b]` pairs, as the neighbourhood BFS expects. */
function neighboursFromPairs(pairs: ReadonlyArray<readonly [number, number]>): (id: number) => number[] {
	const adjacency = new Map<number, number[]>()
	const add = (from: number, to: number): void => {
		adjacency.set(from, [...(adjacency.get(from) ?? []), to])
	}
	for (const [a, b] of pairs) {
		add(a, b)
		add(b, a)
	}
	return (id) => adjacency.get(id) ?? []
}

/** A chain 0–1–2–3–4–5 of 5 tallies, for the neighbourhood BFS tests. */
const CHAIN_TALLIES: FocusTally[] = [
	{ index: 0, a: 0, b: 1 },
	{ index: 1, a: 1, b: 2 },
	{ index: 2, a: 2, b: 3 },
	{ index: 3, a: 3, b: 4 },
	{ index: 4, a: 4, b: 5 },
]
const chainNeighbours = neighboursFromPairs(CHAIN_TALLIES.map((t) => [t.a, t.b] as const))

describe('computeFocus — off', () => {
	test('nothing hidden, nothing dimmed, not inert', () => {
		const result = computeFocus(input({ mode: { kind: 'off' }, nodeCount: 3, tallies: CHAIN_TALLIES.slice(0, 2) }))
		expect(result).toEqual({ hiddenNodes: new Set(), hiddenEdges: new Set(), dimmedNodes: new Set(), dimmedEdges: new Set(), inert: false })
	})
})

describe('computeFocus — payment', () => {
	test('dims exactly the complement of the touched nodes and edges; hides nothing', () => {
		const tallies: FocusTally[] = [
			{ index: 0, a: 0, b: 1 },
			{ index: 1, a: 1, b: 2 },
			{ index: 2, a: 2, b: 3 },
		]
		const result = computeFocus(
			input({
				mode: { kind: 'payment' },
				nodeCount: 4,
				tallies,
				touchedNodes: new Set([0, 1]),
				touchedEdges: new Set([0]),
			}),
		)
		expect(result.dimmedNodes).toEqual(new Set([2, 3]))
		expect(result.dimmedEdges).toEqual(new Set([1, 2]))
		expect(result.hiddenNodes).toEqual(new Set())
		expect(result.hiddenEdges).toEqual(new Set())
		expect(result.inert).toBe(false)
	})

	test('empty touchedNodes (no payment loaded) → inert, all sets empty', () => {
		const result = computeFocus(input({ mode: { kind: 'payment' }, nodeCount: 4, tallies: CHAIN_TALLIES }))
		expect(result).toEqual({ hiddenNodes: new Set(), hiddenEdges: new Set(), dimmedNodes: new Set(), dimmedEdges: new Set(), inert: true })
	})
})

describe('computeFocus — path', () => {
	test('hides every node off the path; keeps pathEdges plus every tally with an endpoint on the path', () => {
		// Chain 0-1-2-3-4; path is {1, 2} with its one path edge (tally 1). Tally 0 (0-1) and tally 2 (2-3) each
		// touch a path entity but are NOT in pathEdges — they must still survive via the direct-tallies rule.
		// Tally 3 (3-4) touches neither path entity and must be hidden.
		const result = computeFocus(
			input({
				mode: { kind: 'path' },
				nodeCount: 5,
				tallies: CHAIN_TALLIES.slice(0, 4),
				pathNodes: new Set([1, 2]),
				pathEdges: new Set([1]),
			}),
		)
		expect(result.hiddenNodes).toEqual(new Set([0, 3, 4]))
		expect(result.hiddenEdges).toEqual(new Set([3]))
		expect(result.dimmedNodes).toEqual(new Set())
		expect(result.dimmedEdges).toEqual(new Set())
		expect(result.inert).toBe(false)
	})

	test('pathEdges undefined defaults to empty before the union — direct tallies alone still keep their edges', () => {
		const result = computeFocus(
			input({
				mode: { kind: 'path' },
				nodeCount: 3,
				tallies: [{ index: 0, a: 0, b: 1 }],
				pathNodes: new Set([0, 1]),
			}),
		)
		expect(result.hiddenEdges).toEqual(new Set())
		expect(result.hiddenNodes).toEqual(new Set([2]))
	})

	test('undefined pathNodes → inert', () => {
		const result = computeFocus(input({ mode: { kind: 'path' }, nodeCount: 3, tallies: CHAIN_TALLIES }))
		expect(result.inert).toBe(true)
		expect(result.hiddenNodes).toEqual(new Set())
	})

	test('empty pathNodes → inert', () => {
		const result = computeFocus(input({ mode: { kind: 'path' }, nodeCount: 3, pathNodes: new Set() }))
		expect(result.inert).toBe(true)
	})
})

describe('computeFocus — neighbourhood', () => {
	test('k=1 keeps only the immediate neighbours; a 2-hop node is hidden', () => {
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 1 },
				nodeCount: 6,
				tallies: CHAIN_TALLIES,
				neighbours: chainNeighbours,
				selected: 2,
			}),
		)
		expect(result.hiddenNodes).toEqual(new Set([0, 4, 5]))
	})

	test('k=2 ball excludes the 3-hop node', () => {
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 2 },
				nodeCount: 6,
				tallies: CHAIN_TALLIES,
				neighbours: chainNeighbours,
				selected: 2,
			}),
		)
		// keep = {0, 1, 2, 3, 4}; node 5 is 3 hops away and must be excluded.
		expect(result.hiddenNodes).toEqual(new Set([5]))
	})

	test('k=3 reaches the whole chain from the middle', () => {
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 3 },
				nodeCount: 6,
				tallies: CHAIN_TALLIES,
				neighbours: chainNeighbours,
				selected: 2,
			}),
		)
		expect(result.hiddenNodes).toEqual(new Set())
		expect(result.hiddenEdges).toEqual(new Set())
	})

	test('a tally is kept iff both endpoints are kept', () => {
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 1 },
				nodeCount: 6,
				tallies: CHAIN_TALLIES,
				neighbours: chainNeighbours,
				selected: 2,
			}),
		)
		// keep = {1, 2, 3}. Tally 0 (0-1): 0 not kept → hidden. Tally 1 (1-2) and 2 (2-3): both kept → shown.
		// Tally 3 (3-4) and 4 (4-5): the far endpoint is not kept → hidden.
		expect(result.hiddenEdges).toEqual(new Set([0, 3, 4]))
	})

	test('undefined selected → inert', () => {
		const result = computeFocus(input({ mode: { kind: 'neighbourhood', hops: 2 }, nodeCount: 6, tallies: CHAIN_TALLIES, neighbours: chainNeighbours }))
		expect(result.inert).toBe(true)
		expect(result.hiddenNodes).toEqual(new Set())
	})

	test('selected entity with no tallies → keep is just itself, everything else hidden', () => {
		const result = computeFocus(input({ mode: { kind: 'neighbourhood', hops: 2 }, nodeCount: 3, selected: 0 }))
		expect(result.hiddenNodes).toEqual(new Set([1, 2]))
		expect(result.hiddenEdges).toEqual(new Set())
		expect(result.inert).toBe(false)
	})

	test('a disconnected component is never reached and causes no hang', () => {
		// Chain 0-5 plus an isolated node 6 with no tally and no neighbours.
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 3 },
				nodeCount: 7,
				tallies: CHAIN_TALLIES,
				neighbours: chainNeighbours,
				selected: 2,
			}),
		)
		expect(result.hiddenNodes).toEqual(new Set([6]))
	})

	test('self-loops and parallel tallies classify independently by tally index', () => {
		const tallies: FocusTally[] = [
			{ index: 0, a: 0, b: 0 }, // self-loop on the selected (kept) entity
			{ index: 1, a: 0, b: 1 }, // parallel tally A, both endpoints kept
			{ index: 2, a: 0, b: 1 }, // parallel tally B, both endpoints kept
			{ index: 3, a: 3, b: 3 }, // self-loop on an unreachable (hidden) entity
			{ index: 4, a: 1, b: 2 }, // pushes node 2 to hop 2, excluded at hops: 1
		]
		const neighbours = neighboursFromPairs([
			[0, 1],
			[0, 1],
			[1, 2],
		])
		const result = computeFocus(
			input({
				mode: { kind: 'neighbourhood', hops: 1 },
				nodeCount: 4,
				tallies,
				neighbours,
				selected: 0,
			}),
		)
		// keep = {0, 1}.
		expect(result.hiddenNodes).toEqual(new Set([2, 3]))
		expect(result.hiddenEdges).toEqual(new Set([3, 4])) // the hidden self-loop and the hop-2 edge
	})
})

describe('isPathIsolated (regression for 9.46 — Focus stuck on Path)', () => {
	test('a dropdown sequence Payment → Path → Off → Neighbourhood(2) → Payment, with manualIsolate held false, isolates only on Path', () => {
		const sequence: FocusMode[] = [
			{ kind: 'payment' },
			{ kind: 'path' },
			{ kind: 'off' },
			{ kind: 'neighbourhood', hops: 2 },
			{ kind: 'payment' },
		]
		const results = sequence.map((mode) => isPathIsolated(mode, false))
		expect(results).toEqual([false, true, false, false, false])
	})

	test('a manualIsolate set by the step-3 button survives a Focus change away from Path', () => {
		expect(isPathIsolated({ kind: 'off' }, true)).toBe(true)
	})
})
