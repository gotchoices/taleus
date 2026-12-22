import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { proposerBackedVoters, trustedVotersForReading } from './trust.js'

/** A tally joining `a` and `b` (capacity irrelevant to trust — only the endpoints matter). */
function link(a: number, b: number): Tally {
	return { stock: a, foil: b, balance: 0, stockCreditLimit: 1, foilCreditLimit: 1 }
}

function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A star: hub 0 joined to leaves 1..leafCount. */
function star(leafCount: number): Network {
	const tallies = Array.from({ length: leafCount }, (_unused, i) => link(0, i + 1))
	return net(leafCount + 1, tallies)
}

/** A line 0—1—…—(length-1). */
function line(length: number): Network {
	const tallies = Array.from({ length: length - 1 }, (_unused, i) => link(i, i + 1))
	return net(length, tallies)
}

/** Sorted array of a trusted set, for stable comparison. */
function sorted(set: Set<number>): number[] {
	return [...set].sort((a, b) => a - b)
}

describe('trust readings — partners', () => {
	it('is self plus direct partners, both directions', () => {
		const trust = trustedVotersForReading(star(3), 'partners')
		expect(sorted(trust(0))).toEqual([0, 1, 2, 3]) // hub: self + all leaves
		expect(sorted(trust(1))).toEqual([0, 1]) // leaf: self + hub
	})

	it('dedupes parallel tallies between the same pair (counted as one partner)', () => {
		const trust = trustedVotersForReading(net(2, [link(0, 1), link(0, 1), link(1, 0)]), 'partners')
		expect(sorted(trust(0))).toEqual([0, 1])
		expect(sorted(trust(1))).toEqual([0, 1])
	})

	it('a party with no tallies trusts only itself', () => {
		const trust = trustedVotersForReading(net(3, [link(0, 1)]), 'partners')
		expect(sorted(trust(2))).toEqual([2])
	})
})

describe('trust readings — partners-of-partners', () => {
	it('reaches one tally further than partners', () => {
		const trust = trustedVotersForReading(line(4), 'partners-of-partners') // 0—1—2—3
		expect(sorted(trust(0))).toEqual([0, 1, 2]) // self, partner 1, partner-of-partner 2
		expect(sorted(trust(1))).toEqual([0, 1, 2, 3]) // self, partners 0 & 2, partner-of-partner 3
	})
})

describe('trust readings — well-known', () => {
	it('is self plus the top-degree hubs; fraction 0 leaves only self; fraction 1 is everyone', () => {
		const network = star(3) // hub 0 (degree 3), leaves degree 1
		expect(sorted(trustedVotersForReading(network, 'well-known', 0.25)(1))).toEqual([0, 1]) // top-1 hub + self
		expect(sorted(trustedVotersForReading(network, 'well-known', 0)(1))).toEqual([1]) // no hubs ⇒ only self
		expect(sorted(trustedVotersForReading(network, 'well-known', 1)(1))).toEqual([0, 1, 2, 3]) // everyone
	})

	it('the hub itself trusts itself and the hub set (it is the hub)', () => {
		expect(sorted(trustedVotersForReading(star(3), 'well-known', 0.25)(0))).toEqual([0])
	})

	it('throws when a fraction is not supplied', () => {
		expect(() => trustedVotersForReading(star(3), 'well-known')).toThrow()
	})
})

describe('trust readings — partners+well-known', () => {
	it('is the union of the partners set and the well-known set', () => {
		// Line 0—1—2—3—4; hub by degree is an interior node (degree 2). Top-1 by degree ties → lowest id (node 1).
		const trust = trustedVotersForReading(line(5), 'partners+well-known', 0.2)
		// Leaf 0: partners {0,1}; well-known top-1 = node 1 (degree 2, lowest-id tie). Union {0,1}.
		expect(sorted(trust(0))).toEqual([0, 1])
		// Leaf 4: partners {3,4}; plus well-known node 1. Union {1,3,4}.
		expect(sorted(trust(4))).toEqual([1, 3, 4])
	})

	it('throws when a fraction is not supplied', () => {
		expect(() => trustedVotersForReading(star(3), 'partners+well-known')).toThrow()
	})
})

describe('trust readings — nomination-backed (route-level)', () => {
	it('has no per-party accessor: trustedVotersForReading rejects it', () => {
		expect(() => trustedVotersForReading(star(3), 'nomination-backed')).toThrow(/route-level/)
	})

	it('nomination-backed-no-stall-bond is also route-level: trustedVotersForReading rejects it', () => {
		expect(() => trustedVotersForReading(star(3), 'nomination-backed-no-stall-bond')).toThrow(/route-level/)
	})

	it('proposerBackedVoters gives the proposer\'s direct partners, never the proposer itself', () => {
		const backed = proposerBackedVoters(star(3)) // hub 0 — leaves 1,2,3
		expect(sorted(backed(0))).toEqual([1, 2, 3]) // the hub bonds for every leaf, not for itself
		expect(sorted(backed(1))).toEqual([0]) // a leaf bonds only for the hub
	})

	it('dedupes parallel tallies and ignores self-loops in the backed pool (matches `partners` adjacency)', () => {
		const backed = proposerBackedVoters(net(3, [link(0, 1), link(0, 1), link(1, 0), link(2, 2)]))
		expect(sorted(backed(0))).toEqual([1]) // two parallel 0–1 tallies + the reverse all count as one partner
		expect(sorted(backed(2))).toEqual([]) // a self-loop adds no partner, so an isolated proposer bonds for no one
	})
})
