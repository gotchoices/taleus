import type { VoterSetDecision } from './acceptance.js'
import { summarizeVoterSetRun, type RouteOutcome } from './metrics.js'

/** Build an accepted outcome with an explicit chosen set + composition counts. */
function accepted(length: number, chosen: number[], onRoute: number, wellKnown: number): RouteOutcome {
	const decision: VoterSetDecision = {
		exists: true,
		chosen,
		onRouteCount: onRoute,
		outsiderCount: chosen.length - onRoute,
		wellKnownCount: wellKnown,
	}
	return { length, decision }
}

/** Build a rejected (no acceptable set) outcome of a given length. */
function rejected(length: number): RouteOutcome {
	return { length, decision: { exists: false } }
}

describe('summarizeVoterSetRun — degenerate batches', () => {
	it('an empty batch is all zeros, never NaN', () => {
		const m = summarizeVoterSetRun([], 0)
		expect(m).toEqual({
			routedCount: 0,
			noRouteCount: 0,
			routeExistsShare: 0,
			shareAcceptable: 0,
			acceptableByLength: [],
			composition: {
				onRoute: { count: 0, mean: 0, min: 0, max: 0, p50: 0, p90: 0, p99: 0 },
				outsider: { count: 0, mean: 0, min: 0, max: 0, p50: 0, p90: 0, p99: 0 },
				wellKnown: { count: 0, mean: 0, min: 0, max: 0, p50: 0, p90: 0, p99: 0 },
			},
			concentration: { distinctVoters: 0, topVoterShare: 0, votersCovering50: 0, votersCovering90: 0 },
		})
		expect(Number.isNaN(m.routeExistsShare)).toBe(false)
		expect(Number.isNaN(m.shareAcceptable)).toBe(false)
	})

	it('all-no-route: no routed payments, route-exists share 0, headline 0 (not NaN)', () => {
		const m = summarizeVoterSetRun([], 5)
		expect(m.routedCount).toBe(0)
		expect(m.noRouteCount).toBe(5)
		expect(m.routeExistsShare).toBe(0)
		expect(m.shareAcceptable).toBe(0)
		expect(m.acceptableByLength).toEqual([])
		expect(m.concentration.distinctVoters).toBe(0)
	})

	it('all-acceptable: headline 1, every routed payment in a length bucket', () => {
		const outcomes = [accepted(2, [1, 2], 2, 0), accepted(3, [1, 3], 1, 1), accepted(3, [1, 4], 1, 1)]
		const m = summarizeVoterSetRun(outcomes, 0)
		expect(m.routedCount).toBe(3)
		expect(m.routeExistsShare).toBe(1)
		expect(m.shareAcceptable).toBe(1)
		expect(m.acceptableByLength).toEqual([
			{ length: 2, routed: 1, acceptable: 1, share: 1 },
			{ length: 3, routed: 2, acceptable: 2, share: 1 },
		])
	})
})

describe('summarizeVoterSetRun — mixed batch', () => {
	const outcomes: RouteOutcome[] = [
		accepted(2, [1, 2], 2, 0),
		rejected(2),
		accepted(3, [1, 3], 1, 1),
		accepted(3, [1, 4], 1, 0),
		rejected(4),
	]

	it('computes routed / no-route counts and the two shares', () => {
		const m = summarizeVoterSetRun(outcomes, 2)
		expect(m.routedCount).toBe(5)
		expect(m.noRouteCount).toBe(2)
		expect(m.routeExistsShare).toBe(5 / 7)
		expect(m.shareAcceptable).toBe(3 / 5)
	})

	it('groups acceptance by length, ascending, with per-length share', () => {
		const m = summarizeVoterSetRun(outcomes, 0)
		expect(m.acceptableByLength).toEqual([
			{ length: 2, routed: 2, acceptable: 1, share: 1 / 2 },
			{ length: 3, routed: 2, acceptable: 2, share: 1 },
			{ length: 4, routed: 1, acceptable: 0, share: 0 },
		])
	})

	it('composition distributions run over the acceptable routes only', () => {
		const m = summarizeVoterSetRun(outcomes, 0)
		// Three acceptable routes: onRoute [2,1,1], outsider [0,1,1], wellKnown [0,1,0].
		expect(m.composition.onRoute.count).toBe(3)
		expect(m.composition.onRoute.mean).toBe((2 + 1 + 1) / 3)
		expect(m.composition.outsider.count).toBe(3)
		expect(m.composition.outsider.mean).toBe((0 + 1 + 1) / 3)
		expect(m.composition.wellKnown.count).toBe(3)
		expect(m.composition.wellKnown.mean).toBe((0 + 1 + 0) / 3)
	})
})

describe('summarizeVoterSetRun — concentration', () => {
	// Four acceptable routes leaning hard on entity 1 (in three of four), plus singletons.
	const outcomes: RouteOutcome[] = [
		accepted(2, [1, 2], 1, 0),
		accepted(2, [1, 3], 1, 0),
		accepted(2, [1, 4], 1, 0),
		accepted(2, [5, 6], 0, 0),
	]

	it('counts distinct voters and the top-voter share', () => {
		const { concentration } = summarizeVoterSetRun(outcomes, 0)
		expect(concentration.distinctVoters).toBe(6) // {1,2,3,4,5,6}
		expect(concentration.topVoterShare).toBe(3 / 4) // entity 1 is in 3 of 4 acceptable routes
	})

	it('greedy cover: one voter reaches 50%, but the greedy pick needs five for 90%', () => {
		const { concentration } = summarizeVoterSetRun(outcomes, 0)
		// target50 = ceil(0.5*4) = 2: entity 1 alone covers routes {0,1,2} (3 ≥ 2) ⇒ 1 voter.
		expect(concentration.votersCovering50).toBe(1)
		// target90 = ceil(0.9*4) = 4: entity 1 covers 3; the ties (2,3,4) add nothing new; only entity 5
		// (route 3) completes the cover ⇒ 5 voters (the greedy heuristic's inefficiency, as documented).
		expect(concentration.votersCovering90).toBe(5)
	})

	it('a single acceptable route gives top-voter share 1 and both covers 1', () => {
		const { concentration } = summarizeVoterSetRun([accepted(2, [7, 8], 1, 0)], 3)
		expect(concentration.distinctVoters).toBe(2)
		expect(concentration.topVoterShare).toBe(1)
		expect(concentration.votersCovering50).toBe(1)
		expect(concentration.votersCovering90).toBe(1)
	})
})
