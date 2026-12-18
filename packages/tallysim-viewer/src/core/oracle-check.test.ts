import { FORMAT_VERSION, Oracle, type Network, type Tally } from 'tallysim'
import { checkNoRoute } from './oracle-check.js'

/** A minimal network wrapper so each test states only the tallies it cares about (mirrors hops.test.ts). */
function networkOf(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION } }
}

/**
 * A tally with symmetric capacity `cap` in both directions. Recall (capacity.ts):
 *   cap(stock→foil) = balance + foilCreditLimit;  cap(foil→stock) = stockCreditLimit − balance.
 * With balance 0 and both limits = `cap`, both directions carry `cap`.
 */
function edge(a: number, b: number, cap: number): Tally {
	return { stock: a, foil: b, balance: 0, stockCreditLimit: cap, foilCreditLimit: cap }
}

/**
 * A tally that carries `cap` only in the `from → to` direction (`to → from` is 0). stock = `from`, foil = `to`,
 * balance 0, stockCreditLimit 0, foilCreditLimit `cap` ⇒ cap(from→to) = cap, cap(to→from) = 0.
 */
function directed(from: number, to: number, cap: number): Tally {
	return { stock: from, foil: to, balance: 0, stockCreditLimit: 0, foilCreditLimit: cap }
}

describe('checkNoRoute — depth shortfall (the network has a route, deeper than the search looked)', () => {
	it('reports depth-shortfall with the shortest hop count when the only route is deeper than searchedDepth', () => {
		// A 5-entity line 0—1—2—3—4; the route 0→4 is 4 hops, the search only looked 2 deep.
		const network = networkOf(5, [edge(0, 1, 100), edge(1, 2, 100), edge(2, 3, 100), edge(3, 4, 100)])
		const result = checkNoRoute({ network, from: 0, to: 4, amount: 50, searchedDepth: 2 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.shortestHops).toBe(4)
		expect(result.text).toBe('No path found. The whole-network check says a path exists (4 hops) but the search depth was 2.')
	})

	it('uses the entity count as the generous bound — a route of entityCount−1 hops is still found', () => {
		// The 4-hop route above is entityCount−1 (5 − 1). It is found despite searchedDepth 2, so the oracle
		// ran at a bound ≥ 4, i.e. the entity count — not the searched depth.
		const network = networkOf(5, [edge(0, 1, 100), edge(1, 2, 100), edge(2, 3, 100), edge(3, 4, 100)])
		const result = checkNoRoute({ network, from: 0, to: 4, amount: 50, searchedDepth: 2 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.shortestHops).toBe(4)
	})

	it('reports kind none (not depth-shortfall) when a route exists WITHIN the searched depth', () => {
		// Route 0→2 is 2 hops and the search looked 5 deep: the network could carry it, so the cause is not depth.
		const network = networkOf(3, [edge(0, 1, 100), edge(1, 2, 100)])
		const result = checkNoRoute({ network, from: 0, to: 2, amount: 50, searchedDepth: 5 })
		expect(result.kind).toBe('none')
		expect(result.shortestHops).toBe(2)
		expect(result.maxFlow).toBeUndefined()
		expect(result.text).toContain('within the searched depth of 5')
	})
})

describe('checkNoRoute — capacity shortfall (no single route carries the amount, aggregate falls short)', () => {
	it('reports capacity-shortfall with the real max-flow when every route has a too-thin edge', () => {
		// Two parallel routes 0—1—3 and 0—2—3; each has a 10-capacity bottleneck. No single route carries 50,
		// and the aggregate max-flow is 10 + 10 = 20 < 50.
		const network = networkOf(4, [
			edge(0, 1, 100),
			edge(1, 3, 10),
			edge(0, 2, 100),
			edge(2, 3, 10),
		])
		const result = checkNoRoute({ network, from: 0, to: 3, amount: 50, searchedDepth: 6 })
		expect(result.kind).toBe('capacity-shortfall')
		expect(result.maxFlow).toBe(20)
		expect(result.shortestHops).toBeUndefined()
		expect(result.text).toBe('No path found. The whole-network check says no path can carry 50 (max 20).')
	})

	it('reports kind none (aggregate) when no single route carries the amount but the max-flow could, split across routes', () => {
		// Same shape, but each bottleneck is 30: no single route carries 50, yet max-flow 30 + 30 = 60 ≥ 50.
		const network = networkOf(4, [
			edge(0, 1, 100),
			edge(1, 3, 30),
			edge(0, 2, 100),
			edge(2, 3, 30),
		])
		const result = checkNoRoute({ network, from: 0, to: 3, amount: 50, searchedDepth: 6 })
		expect(result.kind).toBe('none')
		expect(result.maxFlow).toBe(60)
		expect(result.shortestHops).toBeUndefined()
		expect(result.text).toContain('no single route that can carry 50')
		expect(result.text).toContain('total capacity between them is 60')
	})
})

describe('checkNoRoute — Infinity capacities (an unlimited path is never a capacity shortfall)', () => {
	it('finds a route over an all-unlimited path even for a huge amount (Infinity passes the capacity filter)', () => {
		// 0—1—2, every tally unlimited. A payment of a billion still routes; searchedDepth 1 makes it a depth story.
		const network = networkOf(3, [edge(0, 1, Infinity), edge(1, 2, Infinity)])
		const result = checkNoRoute({ network, from: 0, to: 2, amount: 1_000_000_000, searchedDepth: 1 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.shortestHops).toBe(2)
	})

	it('never calls an unlimited path a capacity shortfall even when the route is within the searched depth', () => {
		const network = networkOf(3, [edge(0, 1, Infinity), edge(1, 2, Infinity)])
		const result = checkNoRoute({ network, from: 0, to: 2, amount: 1_000_000_000, searchedDepth: 5 })
		expect(result.kind).not.toBe('capacity-shortfall')
		expect(result.kind).toBe('none') // a route exists within depth — the network could carry it
		expect(result.shortestHops).toBe(2)
	})

	it('confirms the oracle returns Infinity from maxFlow on an all-unlimited path (passed through, not clamped)', () => {
		// Guard the assumption the module leans on: maxFlow over unlimited capacities is Infinity, not a finite number.
		const network = networkOf(3, [edge(0, 1, Infinity), edge(1, 2, Infinity)])
		expect(Oracle.fromNetwork(network).maxFlow(0, 2)).toBe(Infinity)
	})
})

describe('checkNoRoute — self-payment (a cycle back to the payer, never a length-0 path)', () => {
	it('reports a found loop with its cycle length (loop wording, not "path to recipient")', () => {
		// A directed cycle 0→1→2→0 (no cheap 2-cycle, since the reverse directions are 0). Shortest loop is 3.
		const network = networkOf(3, [directed(0, 1, 100), directed(1, 2, 100), directed(2, 0, 100)])
		const result = checkNoRoute({ network, from: 0, to: 0, amount: 50, searchedDepth: 2 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.shortestHops).toBe(3)
		expect(result.text).toBe('No loop found. The whole-network check says a loop back to the payer exists (3 hops) but the search depth was 2.')
	})

	it('reports no loop with the loop wording (and no max-flow) when no cycle returns to the payer', () => {
		// A directed line 0→1→2 with no edge back to 0: there is no loop at all.
		const network = networkOf(3, [directed(0, 1, 100), directed(1, 2, 100)])
		const result = checkNoRoute({ network, from: 0, to: 0, amount: 50, searchedDepth: 2 })
		expect(result.kind).toBe('capacity-shortfall')
		expect(result.maxFlow).toBeUndefined() // maxFlow(from, from) is 0 and meaningless; not consulted
		expect(result.text).toBe('No loop found. The whole-network check finds no loop back to the payer that can carry 50.')
	})

	it('reports kind none with the loop wording when a cycle exists WITHIN the searched depth', () => {
		// Directed cycle 0→1→2→0 (shortest loop 3); the search looked 5 deep, so depth is not the cause.
		const network = networkOf(3, [directed(0, 1, 100), directed(1, 2, 100), directed(2, 0, 100)])
		const result = checkNoRoute({ network, from: 0, to: 0, amount: 50, searchedDepth: 5 })
		expect(result.kind).toBe('none')
		expect(result.shortestHops).toBe(3)
		expect(result.maxFlow).toBeUndefined()
		expect(result.text).toBe('No loop found. The whole-network check says a loop back to the payer exists (3 hops) within the searched depth of 5 — the network could carry it, so the live search or an active fault, not the network, blocked it.')
	})
})

describe('checkNoRoute — capacity-shortfall boundaries', () => {
	it('reports capacity-shortfall with max-flow 0 when the recipient is unreachable (disconnected)', () => {
		// Entity 2 has no tally at all: no path, and the max s→t flow between 0 and 2 is 0.
		const network = networkOf(3, [edge(0, 1, 100)])
		const result = checkNoRoute({ network, from: 0, to: 2, amount: 50, searchedDepth: 6 })
		expect(result.kind).toBe('capacity-shortfall')
		expect(result.maxFlow).toBe(0)
		expect(result.text).toBe('No path found. The whole-network check says no path can carry 50 (max 0).')
	})

	it('reports kind none (not capacity-shortfall) when the aggregate max-flow exactly equals the amount', () => {
		// Two parallel routes, each bottlenecked at 25: no single route carries 50, but max-flow is exactly 25+25=50.
		const network = networkOf(4, [
			edge(0, 1, 100),
			edge(1, 3, 25),
			edge(0, 2, 100),
			edge(2, 3, 25),
		])
		const result = checkNoRoute({ network, from: 0, to: 3, amount: 50, searchedDepth: 6 })
		expect(result.kind).toBe('none') // flow (50) is not < amount (50)
		expect(result.maxFlow).toBe(50)
		expect(result.shortestHops).toBeUndefined()
	})
})

describe('checkNoRoute — amount/depth guards (never passed through to the oracle to throw)', () => {
	it('does not throw on a non-positive amount; it returns a safe "could not run" result', () => {
		// The oracle throws on amount <= 0; the wrapper must guard it instead of letting that reach the UI.
		const network = networkOf(2, [edge(0, 1, 100)])
		expect(() => checkNoRoute({ network, from: 0, to: 1, amount: 0, searchedDepth: 2 })).not.toThrow()
		const result = checkNoRoute({ network, from: 0, to: 1, amount: -5, searchedDepth: 2 })
		expect(result.kind).toBe('none')
		expect(result.text).toBe('The whole-network check could not run for this payment.')
	})

	it('does not throw on a non-finite amount', () => {
		const network = networkOf(2, [edge(0, 1, 100)])
		expect(() => checkNoRoute({ network, from: 0, to: 1, amount: Number.NaN, searchedDepth: 2 })).not.toThrow()
		expect(() => checkNoRoute({ network, from: 0, to: 1, amount: Infinity, searchedDepth: 2 })).not.toThrow()
	})

	it('normalises a non-integer searched depth (truncates toward zero) rather than throwing', () => {
		// Route 0→4 is 4 hops; a searchedDepth of 2.9 normalises to 2, so 4 > 2 ⇒ depth-shortfall "... was 2".
		const network = networkOf(5, [edge(0, 1, 100), edge(1, 2, 100), edge(2, 3, 100), edge(3, 4, 100)])
		const result = checkNoRoute({ network, from: 0, to: 4, amount: 50, searchedDepth: 2.9 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.text).toBe('No path found. The whole-network check says a path exists (4 hops) but the search depth was 2.')
	})

	it('clamps a negative searched depth to zero', () => {
		const network = networkOf(5, [edge(0, 1, 100), edge(1, 2, 100), edge(2, 3, 100), edge(3, 4, 100)])
		const result = checkNoRoute({ network, from: 0, to: 4, amount: 50, searchedDepth: -5 })
		expect(result.kind).toBe('depth-shortfall')
		expect(result.text).toContain('the search depth was 0')
	})

	it('guards an out-of-range endpoint without throwing', () => {
		const network = networkOf(2, [edge(0, 1, 100)])
		expect(() => checkNoRoute({ network, from: 0, to: 9, amount: 50, searchedDepth: 2 })).not.toThrow()
		const result = checkNoRoute({ network, from: 0, to: 9, amount: 50, searchedDepth: 2 })
		expect(result.kind).toBe('none')
		expect(result.text).toBe('The whole-network check could not run for this payment.')
	})
})
