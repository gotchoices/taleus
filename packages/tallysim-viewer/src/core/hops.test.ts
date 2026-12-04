import { FORMAT_VERSION, type Network, type Tally } from 'tallysim'
import type { PruneReason, TraceEvent } from 'tallynet'
import { deriveHops, hopRampIndex, hopsFromPayer, presentHopSteps } from './hops.js'
import type { ActiveEdge, ActiveSet, ResolveTally } from './timeline.js'

/**
 * An {@link ActiveEdge} with `received`/`pruneReasons` folded from the event kind (the `timeline.ts` hop-vs-
 * discarded rule); `round`/`depth` are noise to `presentHopSteps`, so they default to 0. Override any field.
 */
function edge(tally: number, lastEventKind: ActiveEdge['lastEventKind'], over: Partial<ActiveEdge> = {}): ActiveEdge {
	const received = lastEventKind === 'query-received' || lastEventKind === 'plan-returned' || lastEventKind === 'late-answer-folded'
	const pruneReasons: PruneReason[] = lastEventKind === 'candidate-pruned' ? ['cycle'] : []
	return { tally, round: 0, depth: 0, lastEventKind, received, pruneReasons, ...over }
}

/** A minimal network wrapper so each test states only the tallies it cares about (matches model.test.ts). */
function networkOf(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION } }
}

/** A finite tally with the given endpoints — only `stock`/`foil` matter for hops (capacity is ignored). */
function tally(stock: number, foil: number): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }
}

/** A `query-sent` event: `node` asks over `nonce` (the fields hops.ts reads; depth/round deliberately noisy). */
function querySent(node: number, nonce: string): TraceEvent {
	return { time: 0, nodeId: String(node), sessionCode: 'S1', type: 'query-sent', nonce, depth: 1, round: 1 }
}

describe('hopsFromPayer — BFS distance over the undirected tally graph', () => {
	it('puts the payer at hop 0 and its direct partners at hop 1, deeper partners at hop 2', () => {
		// A simple chain 0—1—2—3.
		const hops = hopsFromPayer(networkOf(4, [tally(0, 1), tally(1, 2), tally(2, 3)]), 0)
		expect(hops.get(0)).toBe(0)
		expect(hops.get(1)).toBe(1)
		expect(hops.get(2)).toBe(2)
		expect(hops.get(3)).toBe(3)
	})

	it('measures distance regardless of tally orientation (stock/foil is not a direction here)', () => {
		// Same chain but every tally points "inward" (foil nearer the payer): hops are unchanged.
		const hops = hopsFromPayer(networkOf(3, [tally(1, 0), tally(2, 1)]), 0)
		expect(hops.get(1)).toBe(1)
		expect(hops.get(2)).toBe(2)
	})

	it('keeps the SHORTER hop when an entity is reachable on two branches (the min, never the max)', () => {
		// Diamond: payer 0 reaches 3 both via 0—1—3 (2 hops) and via 0—2—4—3 (3 hops). BFS keeps 2.
		const hops = hopsFromPayer(networkOf(5, [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 4), tally(4, 3)]), 0)
		expect(hops.get(3)).toBe(2)
	})

	it('returns a hop beyond 6 faithfully (the 6+ clamp is the paint tier\'s job, not this module\'s)', () => {
		// A 7-link chain 0..7: entity 7 is a true 7 hops away and must come back as 7, not clamped.
		const chain = Array.from({ length: 7 }, (_, i) => tally(i, i + 1))
		const hops = hopsFromPayer(networkOf(8, chain), 0)
		expect(hops.get(7)).toBe(7)
	})

	it('omits an entity with no path from the payer (unreached ⇒ absent, distinct from hop 0)', () => {
		// Entity 2 sits in its own component; it is never reached, so it has NO hop (not 0).
		const hops = hopsFromPayer(networkOf(3, [tally(0, 1)]), 0)
		expect(hops.get(0)).toBe(0) // the payer is present at hop 0...
		expect(hops.has(2)).toBe(false) // ...an unreachable entity is absent, so the two are distinguishable
	})

	it('measures hops from whichever entity is the payer (not always entity 0)', () => {
		const hops = hopsFromPayer(networkOf(3, [tally(0, 1), tally(1, 2)]), 2)
		expect(hops.get(2)).toBe(0)
		expect(hops.get(1)).toBe(1)
		expect(hops.get(0)).toBe(2)
	})
})

describe('deriveHops — node + searched-tally maps', () => {
	// n0 decodes to tally 0 (0—1), n1 to tally 1 (1—2); any other nonce is unresolvable.
	const resolveTally: ResolveTally = (nonce) => new Map([['n0', 0], ['n1', 1]]).get(nonce)
	const network = networkOf(3, [tally(0, 1), tally(1, 2)])

	it('maps each searched tally to the asker\'s hop (payer-asked ⇒ 0, hop-1-asked ⇒ 1)', () => {
		const events: TraceEvent[] = [querySent(0, 'n0'), querySent(1, 'n1')]
		const { nodeHops, tallyHops } = deriveHops({ payer: 0, network, events, resolveTally })
		expect(nodeHops.get(0)).toBe(0)
		expect(nodeHops.get(1)).toBe(1)
		expect(nodeHops.get(2)).toBe(2)
		// tally 0 was asked by the payer (hop 0); tally 1 was asked by entity 1 (hop 1).
		expect(tallyHops.get(0)).toBe(0)
		expect(tallyHops.get(1)).toBe(1)
	})

	it('does NOT read the hop from the event depth field (every query-sent here carries depth:1)', () => {
		// Both askers emit depth:1 (as the real sim does); the hops must still differ by graph distance.
		const events: TraceEvent[] = [querySent(0, 'n0'), querySent(1, 'n1')]
		const { tallyHops } = deriveHops({ payer: 0, network, events, resolveTally })
		expect(tallyHops.get(0)).not.toBe(tallyHops.get(1)) // depth would have collapsed them to the same value
	})

	it('keeps the lowest asker hop when a tally is asked from both ends', () => {
		// Entity 1 (hop 1) asks tally 0 too; the payer (hop 0) also asked it — hop 0 wins.
		const events: TraceEvent[] = [querySent(1, 'n0'), querySent(0, 'n0')]
		const { tallyHops } = deriveHops({ payer: 0, network, events, resolveTally })
		expect(tallyHops.get(0)).toBe(0)
	})

	it('skips an unresolvable nonce (not an edge), matching timeline.ts', () => {
		const events: TraceEvent[] = [querySent(0, 'nonexistent'), querySent(1, 'n1')]
		const { tallyHops } = deriveHops({ payer: 0, network, events, resolveTally })
		expect(tallyHops.has(0)).toBe(false) // the bad nonce produced no tally entry
		expect(tallyHops.get(1)).toBe(1)
		expect(tallyHops.size).toBe(1)
	})

	it('ignores non-query-sent events and the empty originator nonce', () => {
		const events: TraceEvent[] = [
			{ time: 0, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
			{ time: 0, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: '', depth: 1, round: 1 },
		]
		const { tallyHops } = deriveHops({ payer: 0, network, events, resolveTally })
		expect(tallyHops.size).toBe(0) // query-received is not an "ask"; an empty nonce is not an edge
	})
})

describe('hopRampIndex — hop N → ramp step N−1', () => {
	it('maps hop 1 → step 0, hop 2 → step 1, …, and clamps hop ≥ rampLen (and a defensive hop 0 / negative) to the ends', () => {
		expect([1, 2, 3, 6, 7].map((h) => hopRampIndex(h, 6))).toEqual([0, 1, 2, 5, 5])
		expect(hopRampIndex(0, 6)).toBe(0) // the payer (hop 0) is ring-only; this path only arises defensively
		expect(hopRampIndex(-2, 6)).toBe(0)
	})
})

describe('deriveHops — tallyReachHop (the paint tier\'s per-tally reach hop)', () => {
	// Chain 0—1—2: tally 0 = (0,1), tally 1 = (1,2). Reach hop = the farther endpoint's hop.
	const network = networkOf(3, [tally(0, 1), tally(1, 2)])
	const noEvents: TraceEvent[] = []
	const resolveTally: ResolveTally = () => undefined

	it('colours a tally by the hop of the entity it REACHES (max endpoint), not the asker — payer\'s tally → 1, next ring → 2', () => {
		const { tallyReachHop } = deriveHops({ payer: 0, network, events: noEvents, resolveTally })
		expect(tallyReachHop.get(0)).toBe(1) // (0,1): max(hop 0, hop 1) = 1 — no longer step 0 like the payer
		expect(tallyReachHop.get(1)).toBe(2) // (1,2): max(hop 1, hop 2) = 2 — a different ring, a different step
	})

	it('omits a tally with no reachable endpoint (its own disconnected component)', () => {
		const disjoint = networkOf(4, [tally(0, 1), tally(2, 3)]) // 2—3 is a separate component from payer 0
		const { tallyReachHop } = deriveHops({ payer: 0, network: disjoint, events: noEvents, resolveTally })
		expect(tallyReachHop.get(0)).toBe(1) // 0—1 is reachable
		expect(tallyReachHop.has(1)).toBe(false) // 2—3 has no reachable endpoint → absent
	})
})

describe('deriveHops — recipientFinalTallies (the tallies that reach the recipient from one ring closer)', () => {
	const resolveTally: ResolveTally = () => undefined
	const noEvents: TraceEvent[] = []

	it('holds the final hop(s) into the recipient — incident tallies whose other end is at hop R−1', () => {
		// 0—1—2, recipient 2 (hop 2): tally 1 = (1,2) has its other end (1) at hop 1 = R−1 → it is the final tally.
		const network = networkOf(3, [tally(0, 1), tally(1, 2)])
		const { recipientFinalTallies } = deriveHops({ payer: 0, recipient: 2, network, events: noEvents, resolveTally })
		expect(recipientFinalTallies).toEqual([1])
	})

	it('holds every final-hop tally when the recipient has more than one neighbour one ring closer', () => {
		// 0—1—3, 0—2—3: recipient 3 (hop 2) is reached from both 1 and 2 (each hop 1) → both final tallies.
		const network = networkOf(4, [tally(0, 1), tally(0, 2), tally(1, 3), tally(2, 3)])
		const { recipientFinalTallies } = deriveHops({ payer: 0, recipient: 3, network, events: noEvents, resolveTally })
		expect([...recipientFinalTallies].sort((a, b) => a - b)).toEqual([2, 3]) // tally 2 = (1,3), tally 3 = (2,3)
	})

	it('is empty with no recipient, or a graph-unreachable recipient', () => {
		const network = networkOf(4, [tally(0, 1), tally(1, 2)]) // entity 3 is isolated
		expect(deriveHops({ payer: 0, network, events: noEvents, resolveTally }).recipientFinalTallies).toEqual([])
		expect(deriveHops({ payer: 0, recipient: 3, network, events: noEvents, resolveTally }).recipientFinalTallies).toEqual([])
	})
})

describe('presentHopSteps — the ramp steps actually painted, and whether a reachable entity is still neutral', () => {
	const resolveTally: ResolveTally = () => undefined
	const noEvents: TraceEvent[] = []
	const network = networkOf(3, [tally(0, 1), tally(1, 2)]) // 0—1—2
	const model = deriveHops({ payer: 0, recipient: 2, network, events: noEvents, resolveTally })

	/** An active set with the given lit nodes/edges and found plans; pruned defaults empty. */
	function active(over: Partial<ActiveSet> = {}): ActiveSet {
		return { nodes: [], edges: [], pruned: [], foundPlans: [], ...over }
	}

	it('returns exactly the painted steps, and flags a reachable-but-unlit entity as not reached', () => {
		const a = active({
			nodes: [{ node: 1, round: 1, depth: 1 }], // hop 1 → step 0
			edges: [edge(0, 'query-received')], // reaches hop 1 → step 0
		})
		const { steps, hasUnreached } = presentHopSteps(a, model, 2, 6)
		expect([...steps].sort()).toEqual([0]) // only ring-1 is on screen
		expect(hasUnreached).toBe(true) // entity 2 (hop 2) is reachable but not lit
	})

	it('adds the recipient step and its final-hop tally once a plan is found, and no longer counts the recipient as unreached', () => {
		const a = active({
			nodes: [{ node: 1, round: 1, depth: 1 }],
			edges: [edge(0, 'query-received')],
			foundPlans: [{ time: 50, node: 1 }],
		})
		const { steps, hasUnreached } = presentHopSteps(a, model, 2, 6)
		expect([...steps].sort()).toEqual([0, 1]) // ring 1 (step 0) + the recipient/final tally at hop 2 (step 1)
		expect(hasUnreached).toBe(false) // the only other reachable entity (2) is the now-lit recipient
	})

	it('does not count a pruned tally as a painted hop step (it reads as rejected, a separate row)', () => {
		const a = active({
			edges: [edge(1, 'candidate-pruned')], // would reach hop 2 → step 1
			pruned: [{ tally: 1, reason: 'cycle' }],
		})
		const { steps } = presentHopSteps(a, model, 2, 6)
		expect(steps.has(1)).toBe(false) // pruned ⇒ no hop step contributed
	})

	it('DOES count a received hop that also dropped a loop-back candidate (it is not in active.pruned)', () => {
		const a = active({
			// tally 1 reaches hop 2 → step 1; a received hop carrying a dropped loop-back, but NOT a discarded track.
			edges: [edge(1, 'query-received', { pruneReasons: ['cycle'] })],
		})
		const { steps } = presentHopSteps(a, model, 2, 6)
		expect(steps.has(1)).toBe(true) // received ⇒ its reach-hop step is still painted (the prune does not remove it)
	})
})
