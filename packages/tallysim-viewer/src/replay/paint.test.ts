/**
 * Tests for the pure overlay builder. No sigma, no DOM — a hand-built {@link ActiveSet} (+ a {@link HopModel} and,
 * where needed, a {@link ConsensusState}) plus the real palette in, a plain {@link ReplayOverlay} out. Locks the
 * encodings the renderer relies on: the hop-ramp fill (incl. the hop→index mapping and the 6+ clamp), the
 * unreached-vs-payer distinction, the searched-tally colour, the role-ring precedence, the vote badges, the
 * pruned fade + reason note, the `colourBy` fill gate, isolate dim, and the consensus/payment-state layer.
 */

import { applyFocusResult, buildOverlay, hopRampIndex, VOID_FLASH_MS } from './paint.js'
import type { OverlayEdgeStyle, OverlayNodeStyle, ReplayOverlay } from './paint.js'
import { drawRank } from '../core/draw-order.js'
import { lightPalette } from '../app/theme.js'
import type { ActiveEdge, ActiveSet, ConsensusState } from '../core/timeline.js'
import type { PruneReason } from 'tallynet'
import type { HopModel } from '../core/hops.js'
import type { FocusResult } from '../core/focus.js'

/** An empty active set; tests fill only the fields they exercise. */
function emptyActive(): ActiveSet {
	return { nodes: [], edges: [], pruned: [], foundPlans: [] }
}

/**
 * An {@link ActiveEdge} with `received`/`pruneReasons` folded from the event kind (the `timeline.ts` hop-vs-
 * discarded rule). Paint reads neither `round`/`depth` nor these two directly (it keys off `active.pruned`), so
 * they default sensibly; override any field (e.g. a received hop that also dropped a loop-back candidate).
 */
function edge(tally: number, lastEventKind: ActiveEdge['lastEventKind'], over: Partial<ActiveEdge> = {}): ActiveEdge {
	const received = lastEventKind === 'query-received' || lastEventKind === 'plan-returned' || lastEventKind === 'late-answer-folded'
	const pruneReasons: PruneReason[] = lastEventKind === 'candidate-pruned' ? ['cycle'] : []
	return { tally, round: 0, depth: 0, lastEventKind, received, pruneReasons, ...over }
}

/**
 * A {@link HopModel} fixture from plain entries. The second arg feeds `tallyReachHop` (the per-tally reach hop the
 * paint tier now colours edges by); `tallyHops` (the inspector's asker-hop map) is left empty — paint never reads it.
 */
function hops(
	nodeHops: [number, number][],
	tallyReachHop: [number, number][] = [],
	recipientFinalTallies: number[] = [],
): HopModel {
	return {
		nodeHops: new Map(nodeHops),
		tallyHops: new Map(),
		tallyReachHop: new Map(tallyReachHop),
		recipientFinalTallies,
	}
}

/** A full {@link ConsensusState} with empty defaults; tests override only the fields they exercise. */
function consensusState(over: Partial<ConsensusState>): ConsensusState {
	return {
		transactionCode: 'TX1',
		edges: [],
		nodes: [],
		voters: [],
		pulled: [],
		equivocators: [],
		contradictions: [],
		decision: undefined,
		settledTime: undefined,
		unresolved: [],
		...over,
	}
}

describe('hopRampIndex', () => {
	test('maps hop N to ramp step N−1 (no 0/1 collapse): hop 1 → step 0 … hop ≥ 6 clamps to the last step', () => {
		const len = 6
		expect([1, 2, 3, 4, 5, 6, 7, 99].map((h) => hopRampIndex(h, len))).toEqual([0, 1, 2, 3, 4, 5, 5, 5])
	})

	test('hop 0 (the payer, which the node pass skips) and a negative hop clamp defensively to step 0', () => {
		expect(hopRampIndex(0, 6)).toBe(0)
		expect(hopRampIndex(-3, 6)).toBe(0)
	})
})

describe('buildOverlay — hop fill (colourBy: hops)', () => {
	test('lit nodes take the hop-ramp colour by their distance from the payer (hop N → step N−1)', () => {
		const active = emptyActive()
		active.nodes = [
			{ node: 1, round: 0, depth: 0 }, // hop 1 → step 0
			{ node: 4, round: 0, depth: 0 }, // hop 2 → step 1
			{ node: 9, round: 0, depth: 0 }, // hop 6 → clamps to the last step
		]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([
				[1, 1],
				[4, 2],
				[9, 6],
			]),
		})
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.hopScale[0]) // hop 1 → step 0
		expect(overlay.nodes.get('4')?.color).toBe(lightPalette.hopScale[1]) // hop 2 → step 1
		expect(overlay.nodes.get('9')?.color).toBe(lightPalette.hopScale[5]) // hop 6 → clamp to step 5
		// A hop-filled node rises to the searched rank so it draws above the resting/dimmed crowd.
		expect(overlay.nodes.get('1')?.zIndex).toBe(drawRank('searched'))
		expect(overlay.dim).toBeUndefined()
	})

	test('three rings out take three DIFFERENT ramp steps (no two rings collapse together)', () => {
		const active = emptyActive()
		active.nodes = [
			{ node: 1, round: 0, depth: 0 }, // hop 1 → step 0
			{ node: 2, round: 0, depth: 0 }, // hop 2 → step 1
			{ node: 3, round: 0, depth: 0 }, // hop 3 → step 2
		]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([[1, 1], [2, 2], [3, 3]]),
		})
		const colours = ['1', '2', '3'].map((k) => overlay.nodes.get(k)?.color)
		expect(colours).toEqual([lightPalette.hopScale[0], lightPalette.hopScale[1], lightPalette.hopScale[2]])
		expect(new Set(colours).size).toBe(3) // three rings, three distinct colours — the Defect-2 point
	})

	test('the payer (hop 0) takes NO hop fill — it is ring-only, left unkeyed to rest neutral under its ring', () => {
		const active = emptyActive()
		active.nodes = [
			{ node: 0, round: 0, depth: 0 }, // payer, hop 0 → no fill
			{ node: 1, round: 0, depth: 0 }, // hop 1 → step 0 fill
		]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([[0, 0], [1, 1]]),
			payer: 0,
		})
		// The payer is keyed for its ring but carries no hop-fill colour; a hop-1 node takes the first step.
		expect(overlay.nodes.get('0')?.color).toBeUndefined()
		expect(overlay.nodes.get('0')?.ring).toBe('payer')
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.hopScale[0])
	})

	test('a lit entity absent from nodeHops (graph-unreachable) is NOT keyed — it rests neutral', () => {
		const active = emptyActive()
		active.nodes = [
			{ node: 1, round: 0, depth: 0 }, // hop 1 → keyed
			{ node: 7, round: 0, depth: 0 }, // lit but not in the hop map → unreached
		]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([[1, 1]]),
		})
		// A reachable node is keyed; the unreached entity is absent (rests neutral), distinct from the keyed ring.
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.hopScale[0])
		expect(overlay.nodes.has('7')).toBe(false)
	})

	test('a lit tally takes the hop colour of the entity it REACHES (its farther endpoint); an unreachable-reach edge rises uncoloured', () => {
		const active = emptyActive()
		active.edges = [
			edge(5, 'query-received'), // reaches hop 3 → step 2
			edge(8, 'query-received'), // no reach hop → no colour
		]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([], [[5, 3]]), // tally 5 reaches hop 3 → step 2
		})
		expect(overlay.edges.get('T5')?.color).toBe(lightPalette.hopScale[2])
		expect(overlay.edges.get('T5')?.zIndex).toBe(drawRank('searched'))
		// The edge with no reach hop rises above un-lit ones but carries no hop colour (rests neutral).
		expect(overlay.edges.get('T8')?.color).toBeUndefined()
		expect(overlay.edges.get('T8')?.zIndex).toBe(drawRank('searched'))
	})

	test('pruned edges fade and carry the reason, overriding the hop colour on the same tally', () => {
		const active = emptyActive()
		active.edges = [edge(2, 'candidate-pruned')]
		active.pruned = [{ tally: 2, reason: 'cycle' }]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([], [[2, 1]]),
		})
		expect(overlay.edges.get('T2')?.color).toBe(lightPalette.pruned)
		expect(overlay.edges.get('T2')?.note).toBe('rejected: cycle')
		expect(overlay.edges.get('T2')?.zIndex).toBe(drawRank('pruned'))
	})
})

describe('buildOverlay — recipient + final tally lit at plan-found (Defect 1, no bound lift)', () => {
	// The recipient (9, hop 3) is reached by a peer-match, so no discovery event touches it or crosses the final
	// tally (T8, reaches hop 3): both are absent from the active set. The hop encoding must light them from the graph
	// once a plan is found — even with NO bound lift / foundRoute (the discovery-only run the developer rechecks).
	const base = {
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
		payer: 0,
		recipient: 9,
		// nodeHops incl. the recipient at hop 3; T8 reaches hop 3; T8 is the recipient's final-hop tally.
		hops: hops([[0, 0], [1, 1], [2, 2], [9, 3]], [[8, 3]], [8]),
	}
	function reachedRelays(foundPlans: { time: number; node: number }[]): ActiveSet {
		const active = emptyActive()
		active.nodes = [{ node: 1, round: 1, depth: 1 }, { node: 2, round: 2, depth: 2 }]
		active.foundPlans = foundPlans
		return active
	}

	test('before any plan is found, the recipient and final tally stay neutral (unkeyed)', () => {
		const overlay = buildOverlay({ ...base, active: reachedRelays([]) })
		expect(overlay.nodes.get('9')?.color).toBeUndefined() // only the recipient RING, no hop fill yet
		expect(overlay.edges.has('T8')).toBe(false)
	})

	test('once a plan is found, the recipient and its final tally light at the recipient hop (step 2) from the graph', () => {
		const overlay = buildOverlay({ ...base, active: reachedRelays([{ time: 100, node: 2 }]) })
		expect(overlay.nodes.get('9')?.color).toBe(lightPalette.hopScale[2]) // hop 3 → step 2
		expect(overlay.nodes.get('9')?.ring).toBe('recipient') // the ring survives the fill
		expect(overlay.edges.get('T8')?.color).toBe(lightPalette.hopScale[2]) // reaches hop 3 → step 2
		expect(overlay.edges.get('T8')?.touched).toBe(true)
	})
})

describe('buildOverlay — colourBy gates only the hop fill', () => {
	test('colourBy: payment-state emits NO hop fill, but the consensus layer still colours (and commit still reads)', () => {
		const active = emptyActive()
		active.nodes = [{ node: 0, round: 0, depth: 0 }]
		active.edges = [edge(0, 'query-sent')]
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'committed' }],
			nodes: [{ node: 0, phase: 'settled' }],
			decision: 'commit',
			settledTime: 40,
		})
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'payment-state',
			hops: hops([[0, 0]], [[0, 0]]), // present, but must be ignored in payment-state mode
			consensus,
			currentTime: 1000,
		})
		// No hop fill: the committed consensus colour is the node/edge colour, not a hop step.
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.committed)
		expect(overlay.edges.get('T0')?.color).toBe(lightPalette.committed)
	})

	test('rings and badges are a separate channel from the fill — they still emit when colourBy is not hops', () => {
		const active = emptyActive()
		active.nodes = [{ node: 1, round: 0, depth: 0 }]
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'payment-state', // fill off…
			hops: hops([[1, 0]]),
			payer: 1,
			consensus: consensusState({ voters: [{ key: 'm1', node: 1, role: 'participant', vote: 'C' }] }),
			currentTime: 10,
		})
		// …but the role ring + vote badge survive: the hop fill is gated, the marks are not.
		expect(overlay.nodes.get('1')?.color).toBeUndefined()
		expect(overlay.nodes.get('1')?.ring).toBe('payer')
		expect(overlay.nodes.get('1')?.badges).toEqual(['C'])
	})

	test('colourBy: profile / balance (phase-1: no data) emit no hop fill — the entity rests neutral', () => {
		const active = emptyActive()
		active.nodes = [{ node: 3, round: 0, depth: 0 }]
		for (const colourBy of ['profile', 'balance'] as const) {
			const overlay = buildOverlay({
				active,
				sleeping: new Set(),
				late: new Set(),
				palette: lightPalette,
				colourBy,
				hops: hops([[3, 2]]),
			})
			expect(overlay.nodes.get('3')?.color).toBeUndefined()
		}
	})
})

describe('buildOverlay — role rings', () => {
	const base = {
		active: emptyActive(),
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
	}

	test('payer, recipient, offline and slow rings emit from the query ends and the conditioned sets', () => {
		const overlay = buildOverlay({
			...base,
			payer: 0,
			recipient: 9,
			sleeping: new Set([3]),
			late: new Set([4]),
		})
		expect(overlay.nodes.get('0')?.ring).toBe('payer')
		expect(overlay.nodes.get('9')?.ring).toBe('recipient')
		expect(overlay.nodes.get('3')?.ring).toBe('offline')
		expect(overlay.nodes.get('4')?.ring).toBe('slow')
		// A roled-but-unfilled node still rises to the searched rank so its ring draws above the resting crowd.
		expect(overlay.nodes.get('0')?.zIndex).toBe(drawRank('searched'))
	})

	test('a voter ring emits for a participant voter, and a fault ring for an equivocator', () => {
		const overlay = buildOverlay({
			...base,
			consensus: consensusState({
				voters: [{ key: 'mA', node: 5, role: 'participant', vote: 'C' }],
				equivocators: [6],
			}),
			currentTime: 10,
		})
		expect(overlay.nodes.get('5')?.ring).toBe('voter')
		expect(overlay.nodes.get('6')?.ring).toBe('fault')
	})

	test('ring precedence: payer > recipient > fault > offline > slow > voter', () => {
		const overlay = buildOverlay({
			...base,
			payer: 1,
			recipient: 2,
			sleeping: new Set([4]),
			late: new Set([5, 4]), // 4 is both late and sleeping
			consensus: consensusState({
				voters: [
					{ key: 'm1', node: 1, role: 'participant', vote: 'C' }, // also payer → payer wins
					{ key: 'm2', node: 2, role: 'participant', vote: 'C' }, // also recipient → recipient wins
					{ key: 'm3', node: 3, role: 'participant', vote: 'C' }, // also fault → fault wins
					{ key: 'm4', node: 4, role: 'participant', vote: 'C' }, // also sleeping+late → offline wins
					{ key: 'm5', node: 5, role: 'participant', vote: 'C' }, // also late → slow wins
					{ key: 'm7', node: 7, role: 'participant', vote: 'C' }, // voter only
				],
				equivocators: [3],
			}),
			currentTime: 10,
		})
		expect(overlay.nodes.get('1')?.ring).toBe('payer')
		expect(overlay.nodes.get('2')?.ring).toBe('recipient')
		expect(overlay.nodes.get('3')?.ring).toBe('fault')
		expect(overlay.nodes.get('4')?.ring).toBe('offline') // sleeping wins over late
		expect(overlay.nodes.get('5')?.ring).toBe('slow')
		expect(overlay.nodes.get('7')?.ring).toBe('voter')
	})
})

describe('buildOverlay — vote badges', () => {
	const base = {
		active: emptyActive(),
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
	}

	test('C / V badges from a participant commit / no-commit vote, ! from an equivocator, ↓ from a pull', () => {
		const overlay = buildOverlay({
			...base,
			consensus: consensusState({
				voters: [
					{ key: 'mC', node: 1, role: 'participant', vote: 'C' },
					{ key: 'mNC', node: 2, role: 'participant', vote: 'NC' },
				],
				equivocators: [3],
				pulled: [4],
			}),
			currentTime: 10,
		})
		expect(overlay.nodes.get('1')?.badges).toEqual(['C'])
		expect(overlay.nodes.get('2')?.badges).toEqual(['V'])
		expect(overlay.nodes.get('3')?.badges).toEqual(['!'])
		expect(overlay.nodes.get('4')?.badges).toEqual(['↓'])
	})

	test('a node can carry several badges in the fixed order C/V, !, ↓', () => {
		const overlay = buildOverlay({
			...base,
			consensus: consensusState({
				voters: [{ key: 'm8', node: 8, role: 'participant', vote: 'C' }],
				pulled: [8], // voted commit AND recovered by pull
			}),
			currentTime: 10,
		})
		expect(overlay.nodes.get('8')?.badges).toEqual(['C', '↓'])
	})

	test('an off-route referee voter (no node) produces no ring/badge and no graph key', () => {
		const overlay = buildOverlay({
			...base,
			consensus: consensusState({ voters: [{ key: 'mRef', role: 'referee', vote: 'NC' }] }),
			currentTime: 10,
		})
		expect(overlay.nodes.size).toBe(0)
	})
})

describe('buildOverlay — hop fill and marks compose', () => {
	test('a lit hop-filled node carries both its hop fill and its role ring (fill + mark coexist)', () => {
		const active = emptyActive()
		active.nodes = [{ node: 1, round: 0, depth: 0 }] // hop 1, and the recipient → ring + fill
		const overlay = buildOverlay({
			active,
			sleeping: new Set(),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([[1, 1]]),
			recipient: 1,
		})
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.hopScale[0]) // hop 1 → step 0 fill
		expect(overlay.nodes.get('1')?.ring).toBe('recipient') // ring survives alongside the fill
	})
})

describe('buildOverlay — isolate', () => {
	test('keys only the route nodes/edges in found, sets dim, and suppresses hop fill / rings / badges', () => {
		const active = emptyActive()
		active.nodes = [{ node: 9, round: 0, depth: 0 }]
		active.edges = [edge(9, 'query-sent')]
		const overlay = buildOverlay({
			active,
			sleeping: new Set([9]),
			late: new Set(),
			palette: lightPalette,
			colourBy: 'hops',
			hops: hops([[9, 1]], [[9, 1]]),
			payer: 9,
			consensus: consensusState({ equivocators: [9] }),
			currentTime: 10,
			isolate: { nodes: [0, 1, 2], tallies: [3, 4] },
		})
		expect([...overlay.nodes.keys()].sort()).toEqual(['0', '1', '2'])
		expect([...overlay.edges.keys()].sort()).toEqual(['T3', 'T4'])
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.found)
		expect(overlay.nodes.get('0')?.zIndex).toBe(drawRank('settled')) // the isolated route sits in the top settled tier
		expect(overlay.edges.get('T3')?.color).toBe(lightPalette.found)
		expect(overlay.edges.get('T3')?.zIndex).toBe(drawRank('settled'))
		expect(overlay.dim).toEqual({ node: lightPalette.dimmed, edge: lightPalette.dimmed })
		// Node 9 (lit, asleep, payer, equivocator) is not keyed at all — it dims with everything else.
		expect(overlay.nodes.has('9')).toBe(false)
	})
})

describe('buildOverlay — found route (foundRoute: light the chosen route in place)', () => {
	const base = {
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
	}

	// A compact fixture mirroring the large sample's shape: the search spread reached the payer (0) and two
	// relays (1, 2) and lit two hops (T5, T6), but the recipient (9) and the final tally (T8) are NOT in the
	// active set — on the real trace they never appear in a discovery event (the last relay recognises the
	// target by peer-match and emits `plan-found` without forwarding). The chosen route (from the header lift)
	// is the only place 9 and T8 appear.
	function spreadReachedRelays(): ActiveSet {
		const active = emptyActive()
		active.nodes = [
			{ node: 0, round: 0, depth: 0 }, // payer, hop 0
			{ node: 1, round: 1, depth: 1 }, // hop 1
			{ node: 2, round: 2, depth: 2 }, // hop 2
		]
		active.edges = [
			edge(5, 'query-received'),
			edge(6, 'query-received'),
		]
		return active
	}
	const route = { nodes: [0, 1, 2, 9], tallies: [5, 6, 8] }

	test('lights the whole chosen route — recipient and final tally included — green at the found rank, edges touched', () => {
		const overlay = buildOverlay({
			...base,
			active: spreadReachedRelays(),
			hops: hops([[0, 0], [1, 1], [2, 2]], [[5, 1], [6, 2]]),
			payer: 0,
			recipient: 9,
			foundRoute: route,
		})
		// Every route node — including recipient 9, which was absent from the active set — is lit `found`.
		for (const id of route.nodes) {
			expect(overlay.nodes.get(String(id))?.color).toBe(lightPalette.found)
			expect(overlay.nodes.get(String(id))?.zIndex).toBe(drawRank('found'))
		}
		// Every route edge — including final tally T8, absent from the active set — is lit `found` and touched.
		for (const tally of route.tallies) {
			expect(overlay.edges.get(`T${tally}`)?.color).toBe(lightPalette.found)
			expect(overlay.edges.get(`T${tally}`)?.zIndex).toBe(drawRank('found'))
			expect(overlay.edges.get(`T${tally}`)?.touched).toBe(true)
		}
		// The green fill sits ABOVE the searched spread: found rank > searched rank.
		expect(drawRank('found')).toBeGreaterThan(drawRank('searched'))
	})

	test('merges over the spread: a route node keeps its ring and a route edge is still keyed when it was already searched', () => {
		const overlay = buildOverlay({
			...base,
			active: spreadReachedRelays(),
			hops: hops([[0, 0], [1, 1], [2, 2]], [[5, 1], [6, 2]]),
			payer: 0,
			recipient: 9,
			foundRoute: route,
		})
		// The payer ring (set in the spread path) survives the found-route recolour (merge, not replace).
		expect(overlay.nodes.get('0')?.ring).toBe('payer')
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.found)
		// The recipient ring likewise survives on the route's end node.
		expect(overlay.nodes.get('9')?.ring).toBe('recipient')
	})

	test('the consensus walk composes OVER the found route, winning the hops it has reached', () => {
		const consensus = consensusState({
			// The first hop has committed; the second is still a promise in flight — both must overwrite the found green.
			edges: [{ tally: 5, phase: 'committed' }, { tally: 6, phase: 'promised' }],
			nodes: [{ node: 0, phase: 'settled' }],
			decision: 'commit',
			settledTime: 40,
		})
		const overlay = buildOverlay({
			...base,
			active: spreadReachedRelays(),
			hops: hops([[0, 0], [1, 1], [2, 2]], [[5, 1], [6, 2]]),
			payer: 0,
			recipient: 9,
			foundRoute: route,
			consensus,
			currentTime: 1000,
		})
		// The committed hop wins (consensus is layered after the found route)…
		expect(overlay.edges.get('T5')?.color).toBe(lightPalette.committed)
		expect(overlay.edges.get('T5')?.zIndex).toBe(drawRank('settled'))
		// …a promise-in-flight hop likewise overwrites the found green, drawing at the promised rank (which the
		// draw-order chain keeps ABOVE `found` — the promise colour must walk over the lit route, not under it)…
		expect(overlay.edges.get('T6')?.color).toBe(lightPalette.promised)
		expect(overlay.edges.get('T6')?.zIndex).toBe(drawRank('promised'))
		expect(drawRank('promised')).toBeGreaterThan(drawRank('found'))
		// …while a route hop the walk has not reached at all stays the found green.
		expect(overlay.edges.get('T8')?.color).toBe(lightPalette.found)
	})

	test('foundRoute is ignored in isolate mode — the isolate overlay owns the route and nothing else is keyed', () => {
		const overlay = buildOverlay({
			...base,
			active: spreadReachedRelays(),
			hops: hops([[0, 0], [1, 1], [2, 2]], [[5, 1], [6, 2]]),
			payer: 0,
			recipient: 9,
			isolate: { nodes: [0, 1], tallies: [5] },
			foundRoute: route, // present, but must be suppressed by the isolate early-return
		})
		// Only the isolate route is keyed; the found route's extra nodes/edges (2, 9, T6, T8) are absent.
		expect([...overlay.nodes.keys()].sort()).toEqual(['0', '1'])
		expect([...overlay.edges.keys()].sort()).toEqual(['T5'])
		// The isolate route sits in the top settled tier, not the found tier — the two paths are distinct.
		expect(overlay.nodes.get('0')?.zIndex).toBe(drawRank('settled'))
		expect(overlay.dim).toEqual({ node: lightPalette.dimmed, edge: lightPalette.dimmed })
	})
})

describe('overlay — the Focus hide / dim carrier (styling the controller fold writes)', () => {
	// The Focus *rule* (which ids land hidden/dimmed) is tested in `core/focus.test.ts`; `buildOverlay` itself never
	// sets `hidden` — the fold that does lives in `controls.ts`. These lock only the overlay's carrier fields: a
	// hidden node round-trips, and a dimmed node/edge keys to `palette.dimmed`.
	test('a node style carries `hidden: true` through the overlay', () => {
		const node: OverlayNodeStyle = { hidden: true }
		const overlay: ReplayOverlay = { nodes: new Map([['3', node]]), edges: new Map() }
		expect(overlay.nodes.get('3')?.hidden).toBe(true)
	})

	test('a dimmed node and edge key to the dim colour', () => {
		const dimNode: OverlayNodeStyle = { color: lightPalette.dimmed }
		const dimEdge: OverlayEdgeStyle = { color: lightPalette.dimmed }
		const overlay: ReplayOverlay = {
			nodes: new Map([['4', dimNode]]),
			edges: new Map([['T2', dimEdge]]),
		}
		expect(overlay.nodes.get('4')?.color).toBe(lightPalette.dimmed)
		expect(overlay.edges.get('T2')?.color).toBe(lightPalette.dimmed)
	})
})

/** A {@link FocusResult} with empty defaults; tests override only the sets they exercise. */
function focusResult(over: Partial<FocusResult> = {}): FocusResult {
	return { hiddenNodes: new Set(), hiddenEdges: new Set(), dimmedNodes: new Set(), dimmedEdges: new Set(), inert: false, ...over }
}

describe('applyFocusResult — the Focus/Filter hide-dim fold (the browser-wiring half of core/focus.ts)', () => {
	const DIM = '#dimmed'

	test('a hidden node strips ring/badges but keeps every other existing field, and sets hidden', () => {
		const overlay: ReplayOverlay = {
			nodes: new Map([['1', { color: '#abc', size: 5, zIndex: 3, ring: 'payer', badges: ['C'] }]]),
			edges: new Map(),
		}
		applyFocusResult(overlay, focusResult({ hiddenNodes: new Set([1]) }), DIM)
		expect(overlay.nodes.get('1')).toEqual({ color: '#abc', size: 5, zIndex: 3, ring: undefined, badges: undefined, hidden: true })
	})

	test('a hidden edge keeps every existing field (colour, size, touched, note) and only adds hidden', () => {
		const overlay: ReplayOverlay = {
			nodes: new Map(),
			edges: new Map([['T2', { color: '#abc', size: 4, zIndex: 1, touched: true, note: 'x' }]]),
		}
		applyFocusResult(overlay, focusResult({ hiddenEdges: new Set([2]) }), DIM)
		expect(overlay.edges.get('T2')).toEqual({ color: '#abc', size: 4, zIndex: 1, touched: true, note: 'x', hidden: true })
	})

	test('a dimmed node keeps its ring and badges (unlike hide) and every other field — only colour changes', () => {
		const overlay: ReplayOverlay = {
			nodes: new Map([['3', { size: 6, ring: 'payer', badges: ['C', '↓'] }]]),
			edges: new Map(),
		}
		applyFocusResult(overlay, focusResult({ dimmedNodes: new Set([3]) }), DIM)
		expect(overlay.nodes.get('3')).toEqual({ size: 6, ring: 'payer', badges: ['C', '↓'], color: DIM })
	})

	test('a dimmed edge keeps every field except colour', () => {
		const overlay: ReplayOverlay = {
			nodes: new Map(),
			edges: new Map([['T4', { size: 3, zIndex: 2, touched: true, note: 'y', color: '#orig' }]]),
		}
		applyFocusResult(overlay, focusResult({ dimmedEdges: new Set([4]) }), DIM)
		expect(overlay.edges.get('T4')).toEqual({ size: 3, zIndex: 2, touched: true, note: 'y', color: DIM })
	})

	test('a hide-only result leaves the dim loops as no-ops — nothing is added for ids outside the hidden sets', () => {
		const overlay: ReplayOverlay = { nodes: new Map(), edges: new Map() }
		applyFocusResult(overlay, focusResult({ hiddenNodes: new Set([1]), hiddenEdges: new Set([2]) }), DIM)
		expect(overlay.nodes.size).toBe(1)
		expect(overlay.edges.size).toBe(1)
		expect(overlay.nodes.get('1')?.hidden).toBe(true)
		expect(overlay.edges.get('T2')?.hidden).toBe(true)
	})

	test('a dim-only result leaves the hide loops as no-ops — nothing is added for ids outside the dimmed sets', () => {
		const overlay: ReplayOverlay = { nodes: new Map(), edges: new Map() }
		applyFocusResult(overlay, focusResult({ dimmedNodes: new Set([5]), dimmedEdges: new Set([6]) }), DIM)
		expect(overlay.nodes.size).toBe(1)
		expect(overlay.edges.size).toBe(1)
		expect(overlay.nodes.get('5')?.color).toBe(DIM)
		expect(overlay.edges.get('T6')?.color).toBe(DIM)
	})

	test('folding onto overlay keys absent from the maps does not throw (spreading undefined) and sets the style from scratch', () => {
		const overlay: ReplayOverlay = { nodes: new Map(), edges: new Map() }
		expect(() =>
			applyFocusResult(overlay, focusResult({ hiddenNodes: new Set([7]), dimmedEdges: new Set([9]) }), DIM),
		).not.toThrow()
		expect(overlay.nodes.get('7')).toEqual({ ring: undefined, badges: undefined, hidden: true })
		expect(overlay.edges.get('T9')).toEqual({ color: DIM })
	})
})

describe('buildOverlay — consensus / payment-state layer', () => {
	const SETTLED = 40
	const base = {
		active: emptyActive(),
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
	}

	test('a committed lift solidifies every route edge and settles its nodes', () => {
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'committed' }, { tally: 1, phase: 'committed' }],
			nodes: [{ node: 0, phase: 'settled' }, { node: 1, phase: 'settled' }, { node: 2, phase: 'settled', vote: 'C' }],
			decision: 'commit',
			settledTime: SETTLED,
		})
		const overlay = buildOverlay({ ...base, consensus, currentTime: 1000 })
		for (const key of ['T0', 'T1']) {
			expect(overlay.edges.get(key)?.color).toBe(lightPalette.committed)
			expect(overlay.edges.get(key)?.size).toBe(6)
			expect(overlay.edges.get(key)?.zIndex).toBe(drawRank('settled'))
		}
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.committed)
		expect(overlay.nodes.get('0')?.zIndex).toBe(drawRank('settled')) // a settled node draws in the top settled tier
		expect(overlay.nodes.get('2')?.color).toBe(lightPalette.committed)
	})

	test('a voided lift flashes its released hop inside the window, then clears to resting after', () => {
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'released' }],
			nodes: [{ node: 0, phase: 'settled' }, { node: 2, phase: 'settled', vote: 'NC' }],
			decision: 'void',
			settledTime: SETTLED,
		})
		const flashing = buildOverlay({ ...base, consensus, currentTime: SETTLED + VOID_FLASH_MS })
		expect(flashing.edges.get('T0')?.color).toBe(lightPalette.voidFlash)
		expect(flashing.nodes.get('0')?.color).toBe(lightPalette.voidFlash)

		const cleared = buildOverlay({ ...base, consensus, currentTime: SETTLED + VOID_FLASH_MS + 1 })
		expect(cleared.edges.has('T0')).toBe(false)
		expect(cleared.nodes.has('0')).toBe(false)
	})

	test('a stalled (undecided) lift keeps its promised hops promised', () => {
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'promised' }, { tally: 1, phase: 'promised' }],
			nodes: [{ node: 0, phase: 'promised' }, { node: 1, phase: 'promised' }],
		})
		const overlay = buildOverlay({ ...base, consensus, currentTime: 1000 })
		expect(overlay.edges.get('T0')?.color).toBe(lightPalette.promised)
		expect(overlay.edges.get('T0')?.zIndex).toBe(drawRank('promised'))
		expect(overlay.edges.get('T0')?.size).toBeUndefined()
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.promised)
		expect(overlay.nodes.get('1')?.zIndex).toBe(drawRank('promised')) // a promise in flight rises to the promised rank
	})

	test('an in-flight vote previews differently for commit-pending (C) vs no-commit (NC)', () => {
		const consensus = consensusState({
			nodes: [{ node: 1, phase: 'voted', vote: 'C' }, { node: 2, phase: 'voted', vote: 'NC' }],
		})
		const overlay = buildOverlay({ ...base, consensus, currentTime: 20 })
		expect(overlay.nodes.get('1')?.color).toBe(lightPalette.committed)
		expect(overlay.nodes.get('2')?.color).toBe(lightPalette.voidFlash)
	})

	test('the consensus layer composes over the hop fill, winning the hops it touches — and keeps the ring', () => {
		const active = emptyActive()
		active.nodes = [{ node: 0, round: 1, depth: 1 }]
		active.edges = [edge(0, 'query-sent')]
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'committed' }],
			nodes: [{ node: 0, phase: 'settled' }],
			decision: 'commit',
			settledTime: SETTLED,
		})
		const overlay = buildOverlay({
			...base,
			active,
			hops: hops([[0, 0]], [[0, 0]]),
			payer: 0,
			consensus,
			currentTime: 1000,
		})
		// Consensus is later in event time, so it wins the fill over the hop colour — but the payer ring survives.
		expect(overlay.edges.get('T0')?.color).toBe(lightPalette.committed)
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.committed)
		expect(overlay.nodes.get('0')?.ring).toBe('payer')
	})

	test('a pulled member takes the recovery accent while keeping its settled size boost and gains the ↓ badge', () => {
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'committed' }],
			nodes: [{ node: 2, phase: 'settled', vote: 'C' }],
			voters: [{ key: 'm2', node: 2, role: 'participant', vote: 'C' }], // the vote badge is sourced from voters
			decision: 'commit',
			settledTime: SETTLED,
			pulled: [2],
		})
		const overlay = buildOverlay({ ...base, consensus, currentTime: 1000 })
		expect(overlay.nodes.get('2')?.color).toBe(lightPalette.pulled)
		expect(overlay.nodes.get('2')?.size).toBe(7)
		expect(overlay.nodes.get('2')?.badges).toEqual(['C', '↓'])
	})

	test('payment-state wins past settlement regardless of colourBy', () => {
		const consensus = consensusState({
			edges: [{ tally: 0, phase: 'committed' }],
			nodes: [{ node: 0, phase: 'settled' }],
			decision: 'commit',
			settledTime: SETTLED,
		})
		const overlay = buildOverlay({ ...base, colourBy: 'payment-state', consensus, currentTime: 100000 })
		expect(overlay.nodes.get('0')?.color).toBe(lightPalette.committed)
		expect(overlay.edges.get('T0')?.color).toBe(lightPalette.committed)
	})
})

describe('buildOverlay — level-of-detail carriers (ux.md § Large networks item 4)', () => {
	const base = {
		sleeping: new Set<number>(),
		late: new Set<number>(),
		palette: lightPalette,
		colourBy: 'hops' as const,
	}

	// `touched` is the flag the zoomed-out renderer reads to KEEP a payment tally's colour/width while thinning
	// every untouched resting tally to a hairline. It must ride on every payment-keying site; these lock that it
	// does (the renderer's thinning itself is build-gated and eyeballed, not jest-covered).
	test('a searched (lit) tally is marked touched — both with and without a hop colour', () => {
		const active = emptyActive()
		active.edges = [
			edge(5, 'query-sent'), // searched (in tallyHops) → hop colour
			edge(8, 'query-received'), // lit but unsearched → no colour
		]
		const overlay = buildOverlay({ ...base, active, hops: hops([], [[5, 3]]) })
		expect(overlay.edges.get('T5')?.touched).toBe(true)
		expect(overlay.edges.get('T8')?.touched).toBe(true)
	})

	test('a lit tally is marked touched even when colourBy is not hops (the no-hop-fill branch)', () => {
		const active = emptyActive()
		active.edges = [edge(8, 'query-received')]
		const overlay = buildOverlay({ ...base, active, colourBy: 'payment-state', hops: hops([]) })
		expect(overlay.edges.get('T8')?.touched).toBe(true)
	})

	test('a pruned tally is marked touched', () => {
		const active = emptyActive()
		active.edges = [edge(2, 'candidate-pruned')]
		active.pruned = [{ tally: 2, reason: 'cycle' }]
		const overlay = buildOverlay({ ...base, active, hops: hops([], [[2, 1]]) })
		expect(overlay.edges.get('T2')?.touched).toBe(true)
	})

	test('committed / promised / isolate route edges are all marked touched', () => {
		const committed = buildOverlay({
			...base,
			active: emptyActive(),
			consensus: consensusState({ edges: [{ tally: 0, phase: 'committed' }], decision: 'commit', settledTime: 40 }),
			currentTime: 1000,
		})
		expect(committed.edges.get('T0')?.touched).toBe(true)

		const promised = buildOverlay({
			...base,
			active: emptyActive(),
			consensus: consensusState({ edges: [{ tally: 0, phase: 'promised' }] }),
			currentTime: 1000,
		})
		expect(promised.edges.get('T0')?.touched).toBe(true)

		const isolated = buildOverlay({ ...base, active: emptyActive(), isolate: { nodes: [0, 1], tallies: [3] } })
		expect(isolated.edges.get('T3')?.touched).toBe(true)
	})

	// `important` is the entity-id set the zoomed-out renderer reads to KEEP a node's label/ring at any zoom.
	test('buildOverlay attaches an `important` set from payer / recipient / selected / voters — but NOT the hovered node', () => {
		const overlay = buildOverlay({
			...base,
			active: emptyActive(),
			payer: 1,
			recipient: 2,
			selected: 7,
			consensus: consensusState({
				voters: [
					{ key: 'm1', node: 3, role: 'participant', vote: 'C' },
					{ key: 'mRef', role: 'referee', vote: 'C' }, // off-route referee (no node) → not a voter id
				],
			}),
			currentTime: 20,
		})
		expect(overlay.important).toBeDefined()
		expect(overlay.important?.payer).toBe(1)
		expect(overlay.important?.recipient).toBe(2)
		expect(overlay.important?.selected).toBe(7)
		expect([...(overlay.important?.voters ?? [])]).toEqual([3]) // the off-route referee carries no node id
		expect(overlay.important?.hovered).toBeUndefined() // the render tier adds the hovered node, not paint.ts
		expect([...(overlay.important?.path ?? [])]).toEqual([]) // no isolate ⇒ empty path
	})

	test('in isolate mode the `important` path is the isolated route and voters are suppressed', () => {
		const overlay = buildOverlay({
			...base,
			active: emptyActive(),
			payer: 9,
			consensus: consensusState({ voters: [{ key: 'm1', node: 3, role: 'participant', vote: 'C' }] }),
			isolate: { nodes: [0, 1, 2], tallies: [3, 4] },
			currentTime: 10,
		})
		expect([...(overlay.important?.path ?? [])].sort()).toEqual([0, 1, 2])
		expect([...(overlay.important?.voters ?? [])]).toEqual([]) // isolate suppresses voters, matching the overlay
		expect(overlay.important?.payer).toBe(9)
	})
})
