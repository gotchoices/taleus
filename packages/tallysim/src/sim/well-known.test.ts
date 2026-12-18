import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { trustedVotersForNetwork } from '../scenario.js'
import { highestDegreeEntity, makeNomineesFor, wellKnownEntities } from './well-known.js'

/** A network from an entity count and undirected `[stock, foil]` edges (only degree matters here). */
function net(entityCount: number, pairs: [number, number][]): Network {
	const tallies: Tally[] = pairs.map(([stock, foil]) => ({
		stock,
		foil,
		balance: 0,
		stockCreditLimit: 100,
		foilCreditLimit: 100,
	}))
	return {
		entityCount,
		tallies,
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION },
	}
}

/**
 * Degrees: 0→3, 1→1, 2→2, 3→2, 4→0. Entity 0 is the clear top hub; 2 and 3 tie at degree 2 (lower id 2
 * wins the tiebreak); 1 and 4 trail. Used across the well-known and nomination cases.
 */
function degreeGraph(): Network {
	return net(5, [[0, 1], [0, 2], [0, 3], [2, 3]])
}

describe('wellKnownEntities — top fraction by degree', () => {
	it('returns the exact top-k by degree, ties broken by lower id', () => {
		// round(0.4 · 5) = 2 → the two highest degrees: 0 (deg 3) then the deg-2 tie, lower id 2 over 3.
		expect(wellKnownEntities(degreeGraph(), 0.4)).toEqual(new Set([0, 2]))
	})

	it('includes both sides of a degree tie once the count reaches them', () => {
		// round(0.6 · 5) = 3 → 0, then the full deg-2 tie {2, 3}; 1 (deg 1) and 4 (deg 0) stay out.
		expect(wellKnownEntities(degreeGraph(), 0.6)).toEqual(new Set([0, 2, 3]))
	})

	it('fraction 0 ⇒ empty set', () => {
		expect(wellKnownEntities(degreeGraph(), 0)).toEqual(new Set())
	})

	it('fraction ≥ 1 ⇒ every entity (including a degree-0 isolate)', () => {
		expect(wellKnownEntities(degreeGraph(), 1)).toEqual(new Set([0, 1, 2, 3, 4]))
	})

	it('an empty network has no well-known entities at any fraction', () => {
		expect(wellKnownEntities(net(0, []), 0.5)).toEqual(new Set())
	})
})

describe('highestDegreeEntity — top-1 by degree among candidates (the hub-ranking primitive)', () => {
	it('picks the highest-degree candidate, ties broken by lower id', () => {
		const g = degreeGraph()
		expect(highestDegreeEntity(g, new Set([2, 3]))).toBe(2) // deg-2 tie → lower id 2 wins
		expect(highestDegreeEntity(g, new Set([4, 1, 0]))).toBe(0) // 0 (deg 3) is the clear top
	})

	it('an empty candidate set ⇒ undefined (no hub to nominate)', () => {
		expect(highestDegreeEntity(degreeGraph(), new Set())).toBeUndefined()
	})
})

describe("trustedVotersForNetwork — world-setup derivation of each node's trusted-voter list", () => {
	it('hands every node the same top-degree set today (single-set model), as a node-local copy', () => {
		const { trustedVotersFor } = trustedVotersForNetwork(degreeGraph(), 0.4) // round(0.4·5)=2 → {0,2}
		expect(trustedVotersFor(0)).toEqual(new Set([0, 2]))
		expect(trustedVotersFor(4)).toEqual(new Set([0, 2])) // an obscure node reads the same set today
	})

	it('resolves the hub as the highest-degree entity in the trusted set (ties → lower id)', () => {
		const { hubFor } = trustedVotersForNetwork(degreeGraph(), 0.6) // {0,2,3}; 0 is top degree
		expect(hubFor(0)).toBe(0)
		expect(hubFor(3)).toBe(0) // same hub for every node in the single-set model
	})

	it('empty trusted set (fraction 0) ⇒ empty set and no hub — both degrade gracefully, no throw', () => {
		const { trustedVotersFor, hubFor } = trustedVotersForNetwork(degreeGraph(), 0)
		expect(trustedVotersFor(2)).toEqual(new Set())
		expect(hubFor(2)).toBeUndefined()
	})

	it('is deterministic — membership comes from the explicit degree sort, not unordered-key iteration', () => {
		// Two derivations over the SAME edges in different insertion order agree exactly (set + hub), proving the
		// degree sort (ties → lower id), not Set/object iteration order, decides membership.
		const a = trustedVotersForNetwork(net(5, [[0, 1], [0, 2], [0, 3], [2, 3]]), 0.6)
		const b = trustedVotersForNetwork(net(5, [[2, 3], [0, 3], [0, 2], [0, 1]]), 0.6) // same edges, shuffled
		expect(a.trustedVotersFor(0)).toEqual(b.trustedVotersFor(0))
		expect(a.hubFor(0)).toBe(b.hubFor(0))
		expect(a.trustedVotersFor(0)).toEqual(new Set([0, 2, 3]))
		expect(a.hubFor(0)).toBe(0)
	})
})

describe('makeNomineesFor — referee nominations by policy', () => {
	it("'self' nominates nobody (the node self-votes via the selfVotes knob, not a nomination)", () => {
		const nomineesFor = makeNomineesFor(() => 0, 'self') // hubFor is ignored for 'self'
		expect(nomineesFor(3)).toEqual([]) // 'self' is the selfVotes setup knob, not a referee nomination
		expect(nomineesFor(0)).toEqual([])
	})

	it("'well-known' nominates the hub each node's hubFor resolves, for every node", () => {
		const { hubFor } = trustedVotersForNetwork(degreeGraph(), 0.4) // trusted {0,2}; hub = 0 (top degree)
		const nomineesFor = makeNomineesFor(hubFor, 'well-known')
		expect(nomineesFor(4)).toEqual([{ name: '0' }]) // an obscure node still nominates its hub
		expect(nomineesFor(2)).toEqual([{ name: '0' }]) // so does a well-known-but-not-top node
	})

	it("'well-known' with no hub (empty trusted set) nominates nobody — degrades without throwing", () => {
		const { hubFor } = trustedVotersForNetwork(degreeGraph(), 0) // empty set ⇒ hubFor(id) === undefined
		const nomineesFor = makeNomineesFor(hubFor, 'well-known')
		expect(nomineesFor(0)).toEqual([])
	})

	it('reads the node-local hub per call — a per-node hubFor can hand two nodes different hubs', () => {
		// The single-set model gives every node the same hub, but the interface is per-node: makeNomineesFor reads
		// hubFor(id), so a future per-node derivation that differs by id threads through unchanged.
		const nomineesFor = makeNomineesFor((id) => (id === 1 ? 2 : 0), 'well-known')
		expect(nomineesFor(0)).toEqual([{ name: '0' }])
		expect(nomineesFor(1)).toEqual([{ name: '2' }]) // node 1's own hub
	})

	it('returns a fresh array per call (no shared mutable nomination list)', () => {
		const { hubFor } = trustedVotersForNetwork(degreeGraph(), 0.4)
		const nomineesFor = makeNomineesFor(hubFor, 'well-known')
		expect(nomineesFor(1)).not.toBe(nomineesFor(1))
		expect(nomineesFor(1)).toEqual(nomineesFor(1))
	})

	it('rejects an unknown nomination policy', () => {
		// @ts-expect-error — exhaustiveness guard: an unlisted policy must throw.
		expect(() => makeNomineesFor(() => undefined, 'bogus')).toThrow(/unknown nomination policy/)
	})
})
