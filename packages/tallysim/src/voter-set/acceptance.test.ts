import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import {
	acceptanceThreshold,
	evaluateRoute,
	votingRule,
	type AcceptanceTest,
	type VotingRule,
} from './acceptance.js'
import { trustedVotersForReading } from './trust.js'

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
