import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import {
	acceptanceThreshold,
	evaluateRoute,
	votingRule,
	type AcceptanceTest,
	type NominationBacking,
	type VotingRule,
} from './acceptance.js'
import { proposerBackedVoters, trustedVotersForReading } from './trust.js'

// ── Hand-built graph helpers ─────────────────────────────────────────────────────────────────────────

function link(a: number, b: number): Tally {
	return { stock: a, foil: b, balance: 0, stockCreditLimit: 1, foilCreditLimit: 1 }
}

function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

function line(length: number): Network {
	return net(length, Array.from({ length: length - 1 }, (_unused, i) => link(i, i + 1)))
}

function star(leafCount: number): Network {
	return net(leafCount + 1, Array.from({ length: leafCount }, (_unused, i) => link(0, i + 1)))
}

// ── Independent brute force (exhaustive subset enumeration) ──────────────────────────────────────────

/** Every `k`-element combination of `items`. */
function combinations<T>(items: T[], k: number): T[][] {
	if (k === 0) {
		return [[]]
	}
	if (k > items.length) {
		return []
	}
	const [head, ...rest] = items
	const withHead = combinations(rest, k - 1).map((combo) => [head, ...combo])
	const withoutHead = combinations(rest, k)
	return [...withHead, ...withoutHead]
}

function popcount(mask: number): number {
	let count = 0
	let bits = mask
	while (bits !== 0) {
		bits &= bits - 1
		count++
	}
	return count
}

type TrustFor = (p: number) => Set<number>

/** A subset is acceptable iff every party distrusts at most `t` of its voters. */
function accepts(subset: number[], route: number[], trustedFor: TrustFor, t: number): boolean {
	return route.every((p) => {
		const trusted = trustedFor(p)
		return subset.filter((v) => !trusted.has(v)).length <= t
	})
}

/** The `L`-bit signature of entity `id`: bit `j` set iff route party `j` trusts it. */
function signatureOf(id: number, route: number[], trustedFor: TrustFor): number {
	let mask = 0
	for (let j = 0; j < route.length; j++) {
		if (trustedFor(route[j]).has(id)) {
			mask |= 1 << j
		}
	}
	return mask
}

function countByMask(subset: number[], route: number[], trustedFor: TrustFor): Map<number, number> {
	const counts = new Map<number, number>()
	for (const id of subset) {
		const mask = signatureOf(id, route, trustedFor)
		counts.set(mask, (counts.get(mask) ?? 0) + 1)
	}
	return counts
}

/**
 * The documented tie-break's pick, computed independently of the solver: among all acceptable size-`n`
 * subsets, the one maximising the per-signature count vector (signatures ordered by popcount desc, then
 * bitmask asc — "most route-parties-trusting first"), breaking ties by lowest sorted id list. Returns the
 * chosen ids ascending, or `undefined` when no acceptable subset exists.
 */
function bruteChoose(entityCount: number, n: number, route: number[], trustedFor: TrustFor, t: number): number[] | undefined {
	if (entityCount < n) {
		return undefined
	}
	const universe = Array.from({ length: entityCount }, (_unused, i) => i)
	const acceptable = combinations(universe, n).filter((subset) => accepts(subset, route, trustedFor, t))
	if (acceptable.length === 0) {
		return undefined
	}
	acceptable.sort((a, b) => compareChosen(a, b, route, trustedFor))
	return [...acceptable[0]].sort((x, y) => x - y)
}

/** `< 0` when `a` is the preferred (DFS-first) acceptable subset over `b`. */
function compareChosen(a: number[], b: number[], route: number[], trustedFor: TrustFor): number {
	const ca = countByMask(a, route, trustedFor)
	const cb = countByMask(b, route, trustedFor)
	const masks = [...new Set([...ca.keys(), ...cb.keys()])].sort((x, y) => popcount(y) - popcount(x) || x - y)
	for (const mask of masks) {
		// More voters of an earlier (higher-preference) signature ⇒ preferred ⇒ comes first.
		const diff = (cb.get(mask) ?? 0) - (ca.get(mask) ?? 0)
		if (diff !== 0) {
			return diff
		}
	}
	// Same per-signature counts ⇒ lower sorted id list wins (lowest-id materialisation).
	const sa = [...a].sort((x, y) => x - y)
	const sb = [...b].sort((x, y) => x - y)
	for (let i = 0; i < sa.length; i++) {
		if (sa[i] !== sb[i]) {
			return sa[i] - sb[i]
		}
	}
	return 0
}

// ── Formula assertions (the t values for each rule × test) ────────────────────────────────────────────

describe('acceptance thresholds — closed form', () => {
	it('single-referee gives t = 0 for all three tests', () => {
		const rule = votingRule('single-referee', 3)
		expect(rule).toEqual({ n: 1, Q: 1, label: 'single-referee' })
		for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
			expect(acceptanceThreshold(rule, test)).toBe(0)
		}
	})

	it('3-of-4 gives c7 = 2, split = 1, stall = 1', () => {
		const rule = votingRule('3-of-4', 3)
		expect(rule).toEqual({ n: 4, Q: 3, label: '3-of-4' })
		expect(acceptanceThreshold(rule, 'c7')).toBe(2)
		expect(acceptanceThreshold(rule, 'split')).toBe(1)
		expect(acceptanceThreshold(rule, 'stall')).toBe(1)
	})

	it('5-of-7 gives c7 = 4, split = 2, stall = 2', () => {
		const rule = votingRule('5-of-7', 3)
		expect(rule).toEqual({ n: 7, Q: 5, label: '5-of-7' })
		expect(acceptanceThreshold(rule, 'c7')).toBe(4)
		expect(acceptanceThreshold(rule, 'split')).toBe(2)
		expect(acceptanceThreshold(rule, 'stall')).toBe(2)
	})

	it('all-participants derives n = L and Q = floor(2L/3) + 1 per route', () => {
		expect(votingRule('all-participants', 2)).toEqual({ n: 2, Q: 2, label: 'all-participants' })
		expect(votingRule('all-participants', 3)).toEqual({ n: 3, Q: 3, label: 'all-participants' })
		expect(votingRule('all-participants', 4)).toEqual({ n: 4, Q: 3, label: 'all-participants' })
		expect(votingRule('all-participants', 5)).toEqual({ n: 5, Q: 4, label: 'all-participants' })
		expect(votingRule('all-participants', 6)).toEqual({ n: 6, Q: 5, label: 'all-participants' })
	})
})

// ── Brute-force cross-check of the existence search and chosen set ────────────────────────────────────

describe('evaluateRoute vs. exhaustive subset enumeration', () => {
	/** Build a random per-party trust accessor over `entityCount` entities (each party always trusts itself). */
	function randomTrust(entityCount: number, parties: number[], pick: SeededRandom): TrustFor {
		const sets = new Map<number, Set<number>>()
		for (const p of parties) {
			const trusted = new Set<number>([p])
			for (let id = 0; id < entityCount; id++) {
				if (pick.nextInt(2) === 0) {
					trusted.add(id)
				}
			}
			sets.set(p, trusted)
		}
		return (p) => sets.get(p) as Set<number>
	}

	function checkAgainstBrute(
		entityCount: number,
		route: number[],
		trustedFor: TrustFor,
		rule: VotingRule,
		test: AcceptanceTest,
	): void {
		const t = acceptanceThreshold(rule, test)
		const expectedChosen = bruteChoose(entityCount, rule.n, route, trustedFor, t)
		const decision = evaluateRoute(route, trustedFor, rule, test, new Set(), entityCount)
		expect(decision.exists).toBe(expectedChosen !== undefined)
		if (expectedChosen !== undefined) {
			expect(decision.chosen).toEqual(expectedChosen)
			// The solver's own chosen set must itself be acceptable.
			expect(accepts(decision.chosen as number[], route, trustedFor, t)).toBe(true)
			expect((decision.chosen as number[]).length).toBe(rule.n)
		}
	}

	it('matches on single-referee and 3-of-4 across random trust relations', () => {
		const pick = new SeededRandom(9100)
		const entityCount = 6
		for (let trial = 0; trial < 120; trial++) {
			const parties = [pick.nextInt(entityCount), pick.nextInt(entityCount), pick.nextInt(entityCount)]
			const route = [...new Set(parties)] // distinct parties, order preserved
			const trustedFor = randomTrust(entityCount, route, pick)
			for (const label of ['single-referee', '3-of-4'] as const) {
				const rule = votingRule(label, route.length)
				for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
					checkAgainstBrute(entityCount, route, trustedFor, rule, test)
				}
			}
		}
	})

	it('matches on 5-of-7 (n near the universe size) across random trust relations', () => {
		const pick = new SeededRandom(5700)
		const entityCount = 8
		for (let trial = 0; trial < 60; trial++) {
			const route = [...new Set([pick.nextInt(entityCount), pick.nextInt(entityCount)])]
			const trustedFor = randomTrust(entityCount, route, pick)
			const rule = votingRule('5-of-7', route.length)
			for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
				checkAgainstBrute(entityCount, route, trustedFor, rule, test)
			}
		}
	})

	it('matches on all-participants across random trust relations', () => {
		const pick = new SeededRandom(1234)
		const entityCount = 7
		for (let trial = 0; trial < 80; trial++) {
			const parties = Array.from({ length: 2 + pick.nextInt(3) }, () => pick.nextInt(entityCount))
			const route = [...new Set(parties)]
			const trustedFor = randomTrust(entityCount, route, pick)
			const rule = votingRule('all-participants', route.length)
			for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
				const t = acceptanceThreshold(rule, test)
				// For all-participants the voter set is fixed to the route parties — brute over that one set.
				const acceptable = accepts(route, route, trustedFor, t)
				const decision = evaluateRoute(route, trustedFor, rule, test, new Set(), entityCount)
				expect(decision.exists).toBe(acceptable)
				if (acceptable) {
					expect(decision.chosen).toEqual([...route].sort((a, b) => a - b))
				}
			}
		}
	})
})

// ── Closed-form anchors (hand-built graphs; the hypotheses as math) ───────────────────────────────────

describe('single-referee is acceptable iff one entity is trusted by every route party', () => {
	it('accepts when a common trusted voter exists, and names it', () => {
		// Parties 0,1,2 each trust a shared outsider 5 (plus themselves).
		const trustedFor: TrustFor = (p) => new Set([p, 5])
		const decision = evaluateRoute([0, 1, 2], trustedFor, votingRule('single-referee', 3), 'c7', new Set(), 6)
		expect(decision.exists).toBe(true)
		expect(decision.chosen).toEqual([5])
		expect(decision).toMatchObject({ onRouteCount: 0, outsiderCount: 1 })
	})

	it('rejects when no single entity is trusted by all parties', () => {
		const trustedFor: TrustFor = (p) => new Set([p, p === 2 ? 4 : 5]) // party 2 breaks the shared trust in 5
		const decision = evaluateRoute([0, 1, 2], trustedFor, votingRule('single-referee', 3), 'c7', new Set(), 6)
		expect(decision).toEqual({ exists: false })
	})
})

describe('star network — the hub is the trusted referee', () => {
	it('single-referee picks the hub for a leaf—hub—leaf route under partners trust', () => {
		const trustedFor = trustedVotersForReading(star(3), 'partners')
		const decision = evaluateRoute([1, 0, 2], trustedFor, votingRule('single-referee', 3), 'c7', new Set([0]), 4)
		expect(decision.exists).toBe(true)
		expect(decision.chosen).toEqual([0]) // the hub, trusted by both leaves and itself
		expect(decision).toMatchObject({ onRouteCount: 1, outsiderCount: 0, wellKnownCount: 1 })
	})
})

describe('straight-line network — all-participants under partners trust', () => {
	it('for L = 5, c7 accepts but split and stall fail (interior parties distrust far voters)', () => {
		// Line 0—1—2—3—4: each party trusts only itself and its neighbours, so end parties distrust 3 of the
		// 5 voters and interior parties distrust 2. Rule all-participants: n=5, Q=4 ⇒ c7 t=3, split t=2, stall t=1.
		const trustedFor = trustedVotersForReading(line(5), 'partners')
		const route = [0, 1, 2, 3, 4]
		const rule = votingRule('all-participants', 5)
		expect(acceptanceThreshold(rule, 'c7')).toBe(3)
		expect(acceptanceThreshold(rule, 'split')).toBe(2)
		expect(acceptanceThreshold(rule, 'stall')).toBe(1)
		expect(evaluateRoute(route, trustedFor, rule, 'c7', new Set(), 5).exists).toBe(true)
		expect(evaluateRoute(route, trustedFor, rule, 'split', new Set(), 5)).toEqual({ exists: false })
		expect(evaluateRoute(route, trustedFor, rule, 'stall', new Set(), 5)).toEqual({ exists: false })
	})

	it('a short 2-party route (payer—payee) has a defined answer for every rule', () => {
		const trustedFor = trustedVotersForReading(line(2), 'partners') // 0—1, partners of each other
		for (const label of ['single-referee', '3-of-4', '5-of-7', 'all-participants'] as const) {
			const rule = votingRule(label, 2)
			for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
				const decision = evaluateRoute([0, 1], trustedFor, rule, test, new Set(), 2)
				expect(typeof decision.exists).toBe('boolean')
			}
		}
	})
})

// ── Edge cases & determinism ──────────────────────────────────────────────────────────────────────────

describe('evaluateRoute — edge cases', () => {
	it('returns exists:false when the universe has fewer entities than n', () => {
		const trustedFor: TrustFor = (p) => new Set([p])
		const decision = evaluateRoute([0, 1], trustedFor, votingRule('5-of-7', 2), 'c7', new Set(), 3)
		expect(decision).toEqual({ exists: false })
	})

	it('a negative threshold is never satisfiable, even when every party trusts every voter', () => {
		// Synthetic choosing rule n=4, Q=2 ⇒ split t = 2·2 − 4 − 1 = −1.
		const rule: VotingRule = { n: 4, Q: 2, label: '3-of-4' }
		expect(acceptanceThreshold(rule, 'split')).toBe(-1)
		const trustedFor: TrustFor = () => new Set([0, 1, 2, 3, 4, 5]) // everyone trusts everyone
		expect(evaluateRoute([0, 1], trustedFor, rule, 'split', new Set(), 6)).toEqual({ exists: false })
	})

	it('wellKnownFraction = 1 (everyone well-known) makes every voter trusted ⇒ always acceptable', () => {
		const network = star(3)
		const trustedFor = trustedVotersForReading(network, 'well-known', 1)
		const decision = evaluateRoute([1, 2], trustedFor, votingRule('3-of-4', 2), 'c7', new Set(), 4)
		expect(decision.exists).toBe(true)
		expect((decision.chosen as number[]).length).toBe(4)
	})

	it('counts an on-route voter in onRouteCount and classifies well-known voters', () => {
		// Everyone trusts everyone ⇒ any n voters acceptable; the tie-break picks the lowest-popcount-sorted set.
		const trustedFor: TrustFor = () => new Set([0, 1, 2, 3, 4, 5])
		const decision = evaluateRoute([0, 1], trustedFor, votingRule('3-of-4', 2), 'c7', new Set([2, 3]), 6)
		expect(decision.exists).toBe(true)
		const chosen = decision.chosen as number[]
		expect(chosen.length).toBe(4)
		const onRoute = chosen.filter((id) => id === 0 || id === 1).length
		const wk = chosen.filter((id) => id === 2 || id === 3).length
		expect(decision.onRouteCount).toBe(onRoute)
		expect(decision.outsiderCount).toBe(4 - onRoute)
		expect(decision.wellKnownCount).toBe(wk)
	})

	it('materialises the lowest-id candidates of an over-supplied, non-contiguous signature type', () => {
		// The softest tie-break claim: among subsets with the same per-signature count vector, the solver's
		// "lowest-id candidates per mask" must equal the lex-min sorted id list. Stress it where a single mask
		// holds MORE than n candidates spread across non-contiguous ids — the case where picking anything but
		// the lowest ids would break the claim.
		const trustedFor: TrustFor = (p) => {
			if (p === 0) {
				return new Set([0, 3, 5, 7, 9, 11]) // party 0 trusts these
			}
			return new Set([1, 3, 5, 7, 9, 11]) // party 1 trusts these
		}
		// Both parties trust {3,5,7,9,11} (mask 0b11, five candidates > n=4, non-contiguous ids).
		const route = [0, 1]
		const rule = votingRule('3-of-4', 2) // n=4, Q=3 ⇒ c7 t=2, need = n − t = 2
		const decision = evaluateRoute(route, trustedFor, rule, 'c7', new Set(), 12)
		expect(decision.exists).toBe(true)
		// Lowest four of the over-supplied both-trusted type — not {3,5,7,11} or any higher-id selection.
		expect(decision.chosen).toEqual([3, 5, 7, 9])
		// And it agrees with the independent exhaustive tie-break.
		expect(decision.chosen).toEqual(bruteChoose(12, rule.n, route, trustedFor, acceptanceThreshold(rule, 'c7')))
	})

	it('is deterministic: identical inputs give an identical chosen set', () => {
		const trustedFor: TrustFor = (p) => {
			const s = new Set<number>([p])
			for (let id = 0; id < 8; id++) {
				if ((id * 7 + p) % 3 === 0) {
					s.add(id)
				}
			}
			return s
		}
		const first = evaluateRoute([0, 3, 6], trustedFor, votingRule('3-of-4', 3), 'c7', new Set(), 8)
		const second = evaluateRoute([0, 3, 6], trustedFor, votingRule('3-of-4', 3), 'c7', new Set(), 8)
		expect(first).toEqual(second)
	})
})

// ── Nomination-backed reading (13.991): acceptance turns on the proposer's degree ─────────────────────

describe('nomination-backed reading — acceptance turns on the proposer degree', () => {
	// The per-party accessor is ignored under nomination-backed; this stub satisfies the signature (never called).
	const STUB: TrustFor = () => new Set<number>()
	const WK = new Set<number>()

	/** A nomination with a proposer that bonds for `degree` distinct outsider voters (ids 10..10+degree−1). */
	function pool(proposer: number, degree: number): NominationBacking {
		return { proposer, backedPool: new Set(Array.from({ length: degree }, (_unused, i) => 10 + i)) }
	}

	it('a degree-2 proposer fails 3-of-4/split and /stall but passes single-referee and 3-of-4/c7', () => {
		const route = [3, 4, 0] // proposer = payee = last party = 0
		const nomination = pool(0, 2) // the proposer bonds for exactly two voters {10, 11}
		// single-referee n=1, t=0: shortfall = 1 − 1 = 0 ≤ 0 ⇒ acceptable (any degree ≥ 1 clears a lone referee).
		expect(evaluateRoute(route, STUB, votingRule('single-referee', 3), 'c7', WK, 20, undefined, nomination).exists).toBe(true)
		// 3-of-4 c7 t=2: shortfall = 4 − 2 = 2 ≤ 2 ⇒ acceptable.
		expect(evaluateRoute(route, STUB, votingRule('3-of-4', 3), 'c7', WK, 20, undefined, nomination).exists).toBe(true)
		// 3-of-4 split/stall t=1: shortfall 2 > 1 ⇒ the real availability limit — a low-degree proposer cannot
		// fill a split-safe panel.
		expect(evaluateRoute(route, STUB, votingRule('3-of-4', 3), 'split', WK, 20, undefined, nomination)).toEqual({ exists: false })
		expect(evaluateRoute(route, STUB, votingRule('3-of-4', 3), 'stall', WK, 20, undefined, nomination)).toEqual({ exists: false })
	})

	it('5-of-7/split needs proposer degree ≥ n − t = 5', () => {
		const route = [0, 1] // proposer = 1
		const rule = votingRule('5-of-7', 2) // n = 7; split t = 2 ⇒ need shortfall = 7 − degree ≤ 2 ⇒ degree ≥ 5
		expect(evaluateRoute(route, STUB, rule, 'split', WK, 30, undefined, pool(1, 5)).exists).toBe(true)
		expect(evaluateRoute(route, STUB, rule, 'split', WK, 30, undefined, pool(1, 4))).toEqual({ exists: false })
	})

	it('a proposer with ≥ n partners fills the panel from its pool alone (u = 0; chosen = lowest-id partners)', () => {
		const route = [7, 8, 0] // proposer = 0, bonds for {10..14} (degree 5 ≥ n = 4)
		const d = evaluateRoute(route, STUB, votingRule('3-of-4', 3), 'stall', WK, 20, undefined, pool(0, 5))
		expect(d.exists).toBe(true)
		expect(d.chosen).toEqual([10, 11, 12, 13]) // the four lowest-id bonded partners, no shortfall filler
		expect(d).toMatchObject({ onRouteCount: 0, outsiderCount: 4 })
	})

	it('all-participants is acceptable on every route (u = 0 — the degenerate corner), even for an isolated proposer', () => {
		const route = [0, 1, 2, 3, 4] // L = 5
		const nomination: NominationBacking = { proposer: 4, backedPool: new Set() } // bonds for no one — still fine
		for (const test of ['c7', 'split', 'stall'] as AcceptanceTest[]) {
			const d = evaluateRoute(route, STUB, votingRule('all-participants', 5), test, WK, 5, undefined, nomination)
			expect(d.exists).toBe(true)
			expect(d.chosen).toEqual([0, 1, 2, 3, 4]) // the voters are the route parties themselves
		}
	})

	it('shortfall slots fill route-locally first (route parties), then the lowest-id outsiders', () => {
		const route = [0, 1] // proposer = 1, bonds for {20,21,22} (degree 3)
		const rule = votingRule('5-of-7', 2) // n = 7; c7 t = 4 ⇒ shortfall = 7 − 3 = 4 ≤ 4 ⇒ acceptable
		const d = evaluateRoute(route, STUB, rule, 'c7', WK, 30, undefined, { proposer: 1, backedPool: new Set([20, 21, 22]) })
		expect(d.exists).toBe(true)
		// pool {20,21,22} + the two route parties {0,1} + the two lowest remaining outsiders {2,3}.
		expect(d.chosen).toEqual([0, 1, 2, 3, 20, 21, 22])
		expect(d).toMatchObject({ onRouteCount: 2, outsiderCount: 5 })
	})

	it('is deterministic and id-orders the chosen set regardless of pool Set order', () => {
		const route = [5, 6, 2] // proposer = 2
		const nomination: NominationBacking = { proposer: 2, backedPool: new Set([9, 1, 4]) } // degree 3, unsorted
		const rule = votingRule('3-of-4', 3) // n = 4, c7 t = 2 ⇒ shortfall 1, filled by the lowest route party (2)
		const a = evaluateRoute(route, STUB, rule, 'c7', WK, 12, undefined, nomination)
		const b = evaluateRoute(route, STUB, rule, 'c7', WK, 12, undefined, nomination)
		expect(a).toEqual(b)
		expect(a.chosen).toEqual([1, 2, 4, 9]) // lowest-id bonded partners {1,4,9} + route party 2 as the shortfall slot
	})

	it('proposer endpoint matters per route when the two endpoints have different degrees', () => {
		// Same route [0, 1, 2]; 3-of-4/c7 needs proposer degree ≥ n − t = 2. Payee (2) bonds for one voter,
		// payer (0) bonds for three — so flipping the endpoint flips the verdict on this very route.
		const route = [0, 1, 2]
		const rule = votingRule('3-of-4', 3)
		const payee: NominationBacking = { proposer: 2, backedPool: new Set([1]) } // degree 1 ⇒ shortfall 3 > 2
		const payer: NominationBacking = { proposer: 0, backedPool: new Set([1, 7, 8]) } // degree 3 ⇒ shortfall 1 ≤ 2
		expect(evaluateRoute(route, STUB, rule, 'c7', WK, 10, undefined, payee)).toEqual({ exists: false })
		expect(evaluateRoute(route, STUB, rule, 'c7', WK, 10, undefined, payer).exists).toBe(true)
	})

	it('agrees with proposerBackedVoters on a hand-built graph (end-to-end wiring)', () => {
		// star: hub 0 joined to leaves 1,2,3. Proposer = hub 0 (degree 3). Route [1, 0] (payee = 0).
		const backed = proposerBackedVoters(star(3))
		const route = [1, 0]
		const nomination: NominationBacking = { proposer: 0, backedPool: backed(0) } // {1,2,3}
		// 3-of-4 c7 t=2: shortfall = 4 − 3 = 1 ≤ 2 ⇒ acceptable; pool {1,2,3} + one route-party filler.
		const d = evaluateRoute(route, STUB, votingRule('3-of-4', 2), 'c7', WK, 4, undefined, nomination)
		expect(d.exists).toBe(true)
		expect(d.chosen).toEqual([0, 1, 2, 3])
	})
})

// ── No-stall-bond counterfactual (13.992): the stall test falls back to each party's own partner trust ────

describe('nomination-backed-no-stall-bond — only the stall test differs from nomination-backed', () => {
	const STUB: TrustFor = () => new Set<number>()
	const WK = new Set<number>()

	// The key case: a proposer with degree ≥ n (so nomination-backed/stall accepts, shortfall 0) but a middle
	// route party that partners NONE of the proposer's bonded panel (so no-stall-bond/stall rejects — the bond it
	// was leaning on is gone, and its own partnerships cover nothing of the panel).
	const route = [1, 2, 0] // proposer = payee = last party = 0
	const backedPool = new Set([10, 11, 12, 13]) // proposer 0 bonds for four voters (degree 4 ≥ n = 4)
	const partnersOf: TrustFor = (p) => {
		if (p === 0) {
			return new Set([0, 10, 11, 12, 13]) // the proposer genuinely partners every panel voter
		}
		if (p === 2) {
			return new Set([2]) // the middle party partners none of the panel — only itself
		}
		return new Set([1, 10, 11, 12, 13]) // party 1 happens to partner the panel; party 2 is the one that breaks it
	}
	const bonded: NominationBacking = { proposer: 0, backedPool } // stallBonded omitted ⇒ nomination-backed
	const noBond: NominationBacking = { proposer: 0, backedPool, stallBonded: false, partnersOf }
	const rule = votingRule('3-of-4', 3) // n = 4, Q = 3 ⇒ stall t = n − Q = 1

	it('stall: bonded accepts (shortfall 0 ≤ t) but no-stall-bond rejects (a middle party distrusts the whole panel)', () => {
		expect(evaluateRoute(route, STUB, rule, 'stall', WK, 20, undefined, bonded).exists).toBe(true)
		expect(evaluateRoute(route, STUB, rule, 'stall', WK, 20, undefined, noBond)).toEqual({ exists: false })
	})

	it('c7 and split are byte-identical between the two readings (the bond covers them either way)', () => {
		for (const test of ['c7', 'split'] as AcceptanceTest[]) {
			const bondedDecision = evaluateRoute(route, STUB, rule, test, WK, 20, undefined, bonded)
			const noBondDecision = evaluateRoute(route, STUB, rule, test, WK, 20, undefined, noBond)
			expect(noBondDecision).toEqual(bondedDecision)
		}
	})

	it('stall still accepts under no-stall-bond when every party genuinely partners the chosen panel (2-party route)', () => {
		// line 0—1: direct partners. Proposer = 1, single-referee n=1/t=0, panel = {0} (1's lone partner). Both
		// parties partner 0, so u = 0 for each ⇒ acceptable even with no stall bond — the bond was not load-bearing.
		const partners = trustedVotersForReading(line(2), 'partners')
		const backed = proposerBackedVoters(line(2))
		const nb: NominationBacking = { proposer: 1, backedPool: backed(1), stallBonded: false, partnersOf: partners }
		const d = evaluateRoute([0, 1], STUB, votingRule('single-referee', 2), 'stall', WK, 2, undefined, nb)
		expect(d.exists).toBe(true)
		expect(d.chosen).toEqual([0])
	})

	it('all-participants/stall: u = 0 both ways on a short route where every party partners the whole panel', () => {
		// line 0—1, all-participants n=2/Q=2 ⇒ stall t = 0. Voters = {0,1}; each party partners the other ⇒ u = 0.
		const partners = trustedVotersForReading(line(2), 'partners')
		const backed = proposerBackedVoters(line(2))
		const bondedAP: NominationBacking = { proposer: 1, backedPool: backed(1) }
		const noBondAP: NominationBacking = { proposer: 1, backedPool: backed(1), stallBonded: false, partnersOf: partners }
		expect(evaluateRoute([0, 1], STUB, votingRule('all-participants', 2), 'stall', WK, 2, undefined, bondedAP).exists).toBe(true)
		const nb = evaluateRoute([0, 1], STUB, votingRule('all-participants', 2), 'stall', WK, 2, undefined, noBondAP)
		expect(nb.exists).toBe(true)
		expect(nb.chosen).toEqual([0, 1])
	})

	it('all-participants/stall collapses to partners-judged on a longer route (no-stall-bond), while bonded stays u = 0', () => {
		// line 0—1—2—3—4: all-participants n=5/Q=4 ⇒ stall t = 1. Inner parties distrust the far route parties, so
		// without a stall bond the corner reads exactly like partners/all-participants/stall — NOT the degenerate u=0.
		const partners = trustedVotersForReading(line(5), 'partners')
		const backed = proposerBackedVoters(line(5))
		const route5 = [0, 1, 2, 3, 4]
		const ruleAP = votingRule('all-participants', 5)
		const bondedAP: NominationBacking = { proposer: 4, backedPool: backed(4) }
		const noBondAP: NominationBacking = { proposer: 4, backedPool: backed(4), stallBonded: false, partnersOf: partners }
		expect(evaluateRoute(route5, STUB, ruleAP, 'stall', WK, 5, undefined, bondedAP).exists).toBe(true) // u = 0, bonded
		const noBondDecision = evaluateRoute(route5, STUB, ruleAP, 'stall', WK, 5, undefined, noBondAP)
		const partnersDecision = evaluateRoute(route5, partners, ruleAP, 'stall', WK, 5) // per-party partners reading
		expect(noBondDecision).toEqual(partnersDecision) // same accept/reject AND same classified chosen set
		expect(noBondDecision).toEqual({ exists: false })
	})

	it('throws if the stall test is reached under no-stall-bond without a partnersOf accessor (wiring guard)', () => {
		const noPartners: NominationBacking = { proposer: 0, backedPool, stallBonded: false } // partnersOf omitted
		expect(() => evaluateRoute(route, STUB, rule, 'stall', WK, 20, undefined, noPartners)).toThrow(/partnersOf/)
		// But c7/split never consult partnersOf, so they do NOT throw even when it is absent.
		expect(() => evaluateRoute(route, STUB, rule, 'c7', WK, 20, undefined, noPartners)).not.toThrow()
	})
})
