import { FORMAT_VERSION, type Network, type Tally } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import { deriveHops, hopsFromPayer } from './hops.js'
import type { ResolveTally } from './timeline.js'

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
