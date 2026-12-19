import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { wellKnownEntities } from '../sim/well-known.js'
import { evaluateRoute, votingRule, type AcceptanceTest, type VoterSetDecision, type VotingRule } from './acceptance.js'
import { makePolicySelector, type PolicySelector, type SelectionPolicy } from './policy.js'
import { trustedVotersForReading } from './trust.js'

type TrustFor = (p: number) => Set<number>

const ALL_TESTS: AcceptanceTest[] = ['c7', 'split', 'stall']

// ── Hand-built graph helpers (as acceptance.test.ts) ─────────────────────────────────────────────────

function link(a: number, b: number): Tally {
	return { stock: a, foil: b, balance: 0, stockCreditLimit: 1, foilCreditLimit: 1 }
}

function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

function star(leafCount: number): Network {
	return net(leafCount + 1, Array.from({ length: leafCount }, (_unused, i) => link(0, i + 1)))
}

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

/** A fresh selector (per cell) with a deterministic PRNG. */
function selector(policy: SelectionPolicy, routedCount: number, seed = 1): PolicySelector {
	return makePolicySelector(policy, routedCount, new SeededRandom(seed))
}

// ── Eligibility predicate on the existence search ─────────────────────────────────────────────────────

describe('evaluateRoute — eligibility predicate', () => {
	it('an all-true predicate is identical to omitting it (the byte-identity unit anchor)', () => {
		const pick = new SeededRandom(2024)
		for (let trial = 0; trial < 60; trial++) {
			const entityCount = 7
			const route = [...new Set([pick.nextInt(entityCount), pick.nextInt(entityCount), pick.nextInt(entityCount)])]
			const trustedFor = randomTrust(entityCount, route, pick)
			for (const label of ['single-referee', '3-of-4'] as const) {
				const rule = votingRule(label, route.length)
				for (const test of ALL_TESTS) {
					const bare = evaluateRoute(route, trustedFor, rule, test, new Set([2]), entityCount)
					const allTrue = evaluateRoute(route, trustedFor, rule, test, new Set([2]), entityCount, () => true)
					expect(allTrue).toEqual(bare)
				}
			}
		}
	})

	it('an ineligible voter is never chosen; the next-preferred candidate takes its place', () => {
		// Parties 0,1,2 all trust outsiders 5 and 6 (full-mask signatures; lowest id 5 is the baseline pick).
		const trustedFor: TrustFor = (p) => new Set([p, 5, 6])
		const rule = votingRule('single-referee', 3)
		const baseline = evaluateRoute([0, 1, 2], trustedFor, rule, 'c7', new Set(), 7)
		expect(baseline.chosen).toEqual([5])
		const without5 = evaluateRoute([0, 1, 2], trustedFor, rule, 'c7', new Set(), 7, (id) => id !== 5)
		expect(without5.chosen).toEqual([6])
		const withoutBoth = evaluateRoute([0, 1, 2], trustedFor, rule, 'c7', new Set(), 7, (id) => id !== 5 && id !== 6)
		expect(withoutBoth).toEqual({ exists: false })
	})

	it('all-participants ignores the predicate (its voters are the route; nothing is chosen)', () => {
		const trustedFor: TrustFor = () => new Set([0, 1, 2])
		const rule = votingRule('all-participants', 3)
		const decision = evaluateRoute([0, 1, 2], trustedFor, rule, 'c7', new Set(), 3, () => false)
		expect(decision.exists).toBe(true)
		expect(decision.chosen).toEqual([0, 1, 2])
	})
})

// ── minimal ≡ baseline ────────────────────────────────────────────────────────────────────────────────

describe('minimal policy', () => {
	it('returns exactly the baseline evaluateRoute decision across random trust relations', () => {
		const pick = new SeededRandom(9911)
		for (let trial = 0; trial < 60; trial++) {
			const entityCount = 7
			const route = [...new Set([pick.nextInt(entityCount), pick.nextInt(entityCount), pick.nextInt(entityCount)])]
			const trustedFor = randomTrust(entityCount, route, pick)
			for (const label of ['single-referee', '3-of-4', '5-of-7'] as const) {
				const rule = votingRule(label, route.length)
				for (const test of ALL_TESTS) {
					const select = selector({ kind: 'minimal' }, 1)
					const wellKnown = new Set([3, 4])
					expect(select(route, trustedFor, rule, test, wellKnown, entityCount)).toEqual(
						evaluateRoute(route, trustedFor, rule, test, wellKnown, entityCount),
					)
				}
			}
		}
	})
})

// ── share-cap ─────────────────────────────────────────────────────────────────────────────────────────

describe('share-cap policy', () => {
	// Four 2-party routes; every party trusts hubs 8 and 9 (and itself). The baseline would pick hub 8 always.
	const routes = [
		[0, 1],
		[2, 3],
		[4, 5],
		[6, 7],
	]
	const trustedFor: TrustFor = (p) => new Set([p, 8, 9])
	const rule = votingRule('single-referee', 2)
	const wellKnown = new Set([8, 9])

	function runAll(select: PolicySelector, order: number[][] = routes): VoterSetDecision[] {
		return order.map((route) => select(route, trustedFor, rule, 'c7', wellKnown, 10))
	}

	it('rotates to the next hub once the top hub hits the cap (k = 0.5 over 4 routes ⇒ cap 2)', () => {
		const decisions = runAll(selector({ kind: 'share-cap', k: 0.5 }, routes.length))
		expect(decisions.map((d) => d.chosen)).toEqual([[8], [8], [9], [9]])
		expect(decisions.every((d) => d.exists)).toBe(true)
	})

	it('marks a route unacceptable when nothing feasible remains under the cap (the acceptance cost)', () => {
		// cap 1: hub 8 serves route 1, hub 9 route 2; routes 3–4 have no eligible common voter left.
		const decisions = runAll(selector({ kind: 'share-cap', k: 0.25 }, routes.length))
		expect(decisions.map((d) => d.chosen ?? null)).toEqual([[8], [9], null, null])
	})

	it('clamps a cap that floors to 0 up to 1 (a tiny k never excludes every voter up front)', () => {
		// floor(0.01 · 4) = 0 → clamped to 1: identical behaviour to the explicit cap-1 case above.
		const decisions = runAll(selector({ kind: 'share-cap', k: 0.01 }, routes.length))
		expect(decisions.map((d) => d.chosen ?? null)).toEqual([[8], [9], null, null])
	})

	it('never binds at k = 1 (cap = routedCount) — identical to minimal on every route', () => {
		const capped = runAll(selector({ kind: 'share-cap', k: 1 }, routes.length))
		const minimal = runAll(selector({ kind: 'minimal' }, routes.length))
		expect(capped).toEqual(minimal)
		expect(capped.map((d) => d.chosen)).toEqual([[8], [8], [8], [8]])
	})

	it('is deterministic: the same ordered input reproduces the same chosen sets', () => {
		const first = runAll(selector({ kind: 'share-cap', k: 0.5 }, routes.length))
		const second = runAll(selector({ kind: 'share-cap', k: 0.5 }, routes.length))
		expect(second).toEqual(first)
	})

	it('is order-sensitive: reversing the route order can change which routes are acceptable', () => {
		// Parties 0,1 trust only hub 8; parties 2,3 trust hubs 8 and 9. cap = 1 (k = 0.5 over 2 routes).
		const asymmetric: TrustFor = (p) => (p <= 1 ? new Set([p, 8]) : new Set([p, 8, 9]))
		const selectForward = selector({ kind: 'share-cap', k: 0.5 }, 2)
		const forwardDecisions = [
			selectForward([0, 1], asymmetric, rule, 'c7', wellKnown, 10),
			selectForward([2, 3], asymmetric, rule, 'c7', wellKnown, 10),
		]
		expect(forwardDecisions.map((d) => d.chosen)).toEqual([[8], [9]]) // both acceptable

		const selectReversed = selector({ kind: 'share-cap', k: 0.5 }, 2)
		const reversedDecisions = [
			selectReversed([2, 3], asymmetric, rule, 'c7', wellKnown, 10),
			selectReversed([0, 1], asymmetric, rule, 'c7', wellKnown, 10),
		]
		// [2,3] grabs hub 8 (the preferred pick), capping it — [0,1] has no other common voter.
		expect(reversedDecisions[0].chosen).toEqual([8])
		expect(reversedDecisions[1]).toEqual({ exists: false })
	})

	it('rejects k outside (0, 1]', () => {
		expect(() => selector({ kind: 'share-cap', k: 0 }, 4)).toThrow(/k must be in \(0, 1\]/)
		expect(() => selector({ kind: 'share-cap', k: 1.5 }, 4)).toThrow(/k must be in \(0, 1\]/)
	})
})

// ── rotating-panel ────────────────────────────────────────────────────────────────────────────────────

describe('rotating-panel policy', () => {
	const hubs = [5, 6, 7, 8, 9]
	const wellKnown = new Set(hubs)
	const everyoneTrustsHubs: TrustFor = (p) => new Set([p, ...hubs])

	it('uniform: draws n distinct pool hubs, sorted, acceptable under every test', () => {
		for (const test of ALL_TESTS) {
			const select = selector({ kind: 'rotating-panel', mode: 'uniform' }, 1, 7)
			const decision = select([0, 1, 2], everyoneTrustsHubs, votingRule('3-of-4', 3), test, wellKnown, 10)
			expect(decision.exists).toBe(true)
			const chosen = decision.chosen as number[]
			expect(chosen.length).toBe(4)
			expect(new Set(chosen).size).toBe(4)
			expect(chosen.every((id) => wellKnown.has(id))).toBe(true)
			expect([...chosen]).toEqual([...chosen].sort((a, b) => a - b))
			expect(decision).toMatchObject({ onRouteCount: 0, outsiderCount: 4, wellKnownCount: 4 })
		}
	})

	it('uniform: same seed reproduces the same draws; many draws spread over more than one set', () => {
		const run = (seed: number): (number[] | undefined)[] => {
			const select = selector({ kind: 'rotating-panel', mode: 'uniform' }, 30, seed)
			return Array.from({ length: 30 }, () =>
				select([0, 1], everyoneTrustsHubs, votingRule('3-of-4', 2), 'split', wellKnown, 10).chosen,
			)
		}
		const first = run(42)
		expect(run(42)).toEqual(first)
		const distinct = new Set(first.map((chosen) => (chosen as number[]).join(',')))
		expect(distinct.size).toBeGreaterThan(1) // the draw actually rotates, unlike the baseline's fixed pick
	})

	it('pool smaller than n ⇒ the route is unacceptable (the "fewer than n hubs" edge)', () => {
		const threeHubs = new Set([5, 6, 7])
		const trustedFor: TrustFor = (p) => new Set([p, 5, 6, 7])
		for (const mode of ['uniform', 'least-used'] as const) {
			const select = selector({ kind: 'rotating-panel', mode }, 1)
			expect(select([0, 1], trustedFor, votingRule('3-of-4', 2), 'split', threeHubs, 10)).toEqual({ exists: false })
		}
	})

	it('builds the pool as the real per-party intersection ∩ hub set (a distrusted hub is never drawn)', () => {
		// Party 0 trusts hubs 5,6 only; party 1 trusts hubs 5,6,7. Hub 7 must never appear.
		const trustedFor: TrustFor = (p) => (p === 0 ? new Set([0, 5, 6]) : new Set([1, 5, 6, 7]))
		const poolHubs = new Set([5, 6, 7])
		const select = selector({ kind: 'rotating-panel', mode: 'uniform' }, 40, 3)
		for (let i = 0; i < 40; i++) {
			const decision = select([0, 1], trustedFor, votingRule('single-referee', 2), 'c7', poolHubs, 8)
			expect(decision.exists).toBe(true)
			expect([5, 6]).toContain((decision.chosen as number[])[0])
		}
	})

	it('least-used rotates a single-referee panel perfectly: 8 routes over 4 hubs ⇒ each used twice', () => {
		const fourHubs = [5, 6, 7, 8]
		const trustedFor: TrustFor = (p) => new Set([p, ...fourHubs])
		const select = selector({ kind: 'rotating-panel', mode: 'least-used' }, 8, 11)
		const usage = new Map<number, number>()
		for (let i = 0; i < 8; i++) {
			const decision = select([0, 1], trustedFor, votingRule('single-referee', 2), 'c7', new Set(fourHubs), 9)
			expect(decision.exists).toBe(true)
			const id = (decision.chosen as number[])[0]
			usage.set(id, (usage.get(id) ?? 0) + 1)
		}
		expect([...usage.keys()].sort((a, b) => a - b)).toEqual(fourHubs)
		expect([...usage.values()]).toEqual([2, 2, 2, 2])
	})

	it('least-used with n = 2 over a 4-hub pool: two routes partition the pool', () => {
		const fourHubs = [5, 6, 7, 8]
		const trustedFor: TrustFor = (p) => new Set([p, ...fourHubs])
		const rule: VotingRule = { n: 2, Q: 2, label: '3-of-4' } // synthetic 2-of-2 (label is provenance only)
		const select = selector({ kind: 'rotating-panel', mode: 'least-used' }, 2, 5)
		const first = select([0, 1], trustedFor, rule, 'c7', new Set(fourHubs), 9).chosen as number[]
		const second = select([0, 1], trustedFor, rule, 'c7', new Set(fourHubs), 9).chosen as number[]
		expect([...first, ...second].sort((a, b) => a - b)).toEqual(fourHubs)
	})

	it('a degenerate rule/test (t < 0) is unacceptable even with a large pool', () => {
		const rule: VotingRule = { n: 4, Q: 2, label: '3-of-4' } // split t = 2·2 − 4 − 1 = −1
		const select = selector({ kind: 'rotating-panel', mode: 'uniform' }, 1)
		expect(select([0, 1], everyoneTrustsHubs, rule, 'split', wellKnown, 10)).toEqual({ exists: false })
	})

	it('a hub that is itself on the route is a valid voter and counts in onRouteCount', () => {
		const trustedFor: TrustFor = (p) => new Set([p, 5])
		const select = selector({ kind: 'rotating-panel', mode: 'least-used' }, 1)
		const decision = select([5, 0], trustedFor, votingRule('single-referee', 2), 'c7', new Set([5]), 6)
		expect(decision.exists).toBe(true)
		expect(decision.chosen).toEqual([5])
		expect(decision).toMatchObject({ onRouteCount: 1, outsiderCount: 0, wellKnownCount: 1 })
	})
})

// ── mixed ─────────────────────────────────────────────────────────────────────────────────────────────

describe('mixed policy', () => {
	const hubs = [5, 6, 7, 8]
	const wellKnown = new Set(hubs)
	const hubOnlyTrust: TrustFor = (p) => new Set([p, ...hubs])

	it('chooses one on-route party plus n − 1 pool hubs, acceptable under the 3-of-4 split budget', () => {
		const select = selector({ kind: 'mixed' }, 10, 13)
		for (let i = 0; i < 10; i++) {
			const decision = select([0, 1, 2], hubOnlyTrust, votingRule('3-of-4', 3), 'split', wellKnown, 10)
			expect(decision.exists).toBe(true)
			const chosen = decision.chosen as number[]
			expect(chosen.length).toBe(4)
			expect(chosen.filter((id) => [0, 1, 2].includes(id)).length).toBe(1)
			expect(chosen.filter((id) => wellKnown.has(id)).length).toBe(3)
			expect(decision).toMatchObject({ onRouteCount: 1, outsiderCount: 3, wellKnownCount: 3 })
		}
	})

	it('fails verification under single-referee when the parties distrust each other (t = 0, group = the party alone)', () => {
		const select = selector({ kind: 'mixed' }, 1)
		expect(select([0, 1], hubOnlyTrust, votingRule('single-referee', 2), 'c7', wellKnown, 10)).toEqual({
			exists: false,
		})
	})

	it('passes under single-referee when every party trusts every party', () => {
		const mutualTrust: TrustFor = () => new Set([0, 1])
		const select = selector({ kind: 'mixed' }, 1)
		const decision = select([0, 1], mutualTrust, votingRule('single-referee', 2), 'c7', new Set(), 2)
		expect(decision.exists).toBe(true)
		expect((decision.chosen as number[]).length).toBe(1)
		expect([0, 1]).toContain((decision.chosen as number[])[0])
		expect(decision.onRouteCount).toBe(1)
	})

	it('is unacceptable when the pool cannot fill the n − 1 hub slots', () => {
		const twoHubs = new Set([5, 6])
		const trustedFor: TrustFor = (p) => new Set([p, 5, 6])
		const select = selector({ kind: 'mixed' }, 1)
		expect(select([0, 1], trustedFor, votingRule('3-of-4', 2), 'split', twoHubs, 8)).toEqual({ exists: false })
	})
})

// ── Small-network extremes (N = 100, f = 0.01 ⇒ exactly 1 hub) ───────────────────────────────────────

describe('small-network extremes', () => {
	const network = star(99) // 100 entities; entity 0 is the only high-degree hub
	const hubSet = wellKnownEntities(network, 0.01)
	const trustedFor = trustedVotersForReading(network, 'well-known', 0.01)
	const routes = [
		[1, 0, 2],
		[3, 0, 4],
		[5, 0, 6],
	]

	it('f = 0.01 over N = 100 yields exactly one hub', () => {
		expect(hubSet).toEqual(new Set([0]))
	})

	it('rotating-panel with a 1-hub pool is unacceptable for 3-of-4 (no throw)', () => {
		const select = selector({ kind: 'rotating-panel', mode: 'uniform' }, routes.length)
		for (const route of routes) {
			expect(select(route, trustedFor, votingRule('3-of-4', route.length), 'split', hubSet, 100)).toEqual({
				exists: false,
			})
		}
	})

	it('share-cap can place the single hub in only cap routes; the rest are unacceptable (no throw)', () => {
		// k = 0.4 over 3 routes ⇒ cap = max(1, floor(1.2)) = 1: the lone hub serves exactly one route.
		const select = selector({ kind: 'share-cap', k: 0.4 }, routes.length)
		const decisions = routes.map((route) =>
			select(route, trustedFor, votingRule('single-referee', route.length), 'c7', hubSet, 100),
		)
		expect(decisions[0].chosen).toEqual([0])
		expect(decisions[1]).toEqual({ exists: false })
		expect(decisions[2]).toEqual({ exists: false })
	})
})

// ── Guards ────────────────────────────────────────────────────────────────────────────────────────────

describe('policy selector guards', () => {
	it('every policy rejects the all-participants rule with a clear error', () => {
		const trustedFor: TrustFor = () => new Set([0, 1, 2])
		const policies: SelectionPolicy[] = [
			{ kind: 'minimal' },
			{ kind: 'share-cap', k: 0.5 },
			{ kind: 'rotating-panel', mode: 'uniform' },
			{ kind: 'rotating-panel', mode: 'least-used' },
			{ kind: 'mixed' },
		]
		for (const policy of policies) {
			const select = selector(policy, 1)
			expect(() => select([0, 1, 2], trustedFor, votingRule('all-participants', 3), 'c7', new Set(), 3)).toThrow(
				/all-participants has no selection freedom/,
			)
		}
	})

	it('rejects a negative or non-integer routedCount', () => {
		expect(() => selector({ kind: 'minimal' }, -1)).toThrow(/routedCount/)
		expect(() => selector({ kind: 'minimal' }, 1.5)).toThrow(/routedCount/)
	})
})
