import type { RouteOutcome } from './metrics.js'
import { summarizeVoterSetRun } from './metrics.js'
import { summarizeVoterSetPolicyRun } from './policy-metrics.js'

/** An acceptable outcome with the given chosen set (composition counts are irrelevant to these metrics). */
function ok(chosen: number[], length = 3): RouteOutcome {
	return {
		length,
		decision: { exists: true, chosen, onRouteCount: 0, outsiderCount: chosen.length, wellKnownCount: 0 },
	}
}

/** An unacceptable outcome. */
function no(length = 3): RouteOutcome {
	return { length, decision: { exists: false } }
}

const SINGLE_REFEREE = { n: 1, Q: 1 } // s = max(1, 2·1 − 1) = 1
const THREE_OF_FOUR = { n: 4, Q: 3 } // s = 2·3 − 4 = 2
const FIVE_OF_SEVEN = { n: 7, Q: 5 } // s = 2·5 − 7 = 3

describe('collusion coalition size', () => {
	it('derives s = max(1, 2Q − n) for the three study rules', () => {
		expect(summarizeVoterSetPolicyRun([], 0, SINGLE_REFEREE).collusionCoalitionSize).toBe(1)
		expect(summarizeVoterSetPolicyRun([], 0, THREE_OF_FOUR).collusionCoalitionSize).toBe(2)
		expect(summarizeVoterSetPolicyRun([], 0, FIVE_OF_SEVEN).collusionCoalitionSize).toBe(3)
	})

	it('clamps a non-positive 2Q − n to 1 (a single liar is always a coalition)', () => {
		expect(summarizeVoterSetPolicyRun([], 0, { n: 4, Q: 2 }).collusionCoalitionSize).toBe(1)
	})
})

describe('collusion exposure', () => {
	it('equals topVoterShare exactly at s = 1 (the sanity anchor)', () => {
		const outcomes = [ok([1]), ok([1]), ok([2])]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, SINGLE_REFEREE)
		expect(metrics.collusionCoalitionSize).toBe(1)
		expect(metrics.concentration.topVoterShare).toBeCloseTo(2 / 3, 12)
		expect(metrics.collusionExposure).toBe(metrics.concentration.topVoterShare)
	})

	it('finds the max-support pair at s = 2, below topVoterShare when no pair rides every set', () => {
		// Voter 1 is in all three sets (topVoterShare = 1), but no PAIR appears more than twice.
		const outcomes = [ok([1, 2, 3, 4]), ok([1, 2, 5, 6]), ok([1, 3, 5, 7])]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, THREE_OF_FOUR)
		expect(metrics.concentration.topVoterShare).toBe(1)
		expect(metrics.collusionCoalitionSize).toBe(2)
		expect(metrics.collusionExposure).toBeCloseTo(2 / 3, 12)
	})

	it('reports 1 when one pair sits inside every acceptable set (two hubs can split every lift)', () => {
		const outcomes = [ok([1, 2, 3, 4]), ok([1, 2, 5, 6]), ok([1, 2, 7, 8])]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, THREE_OF_FOUR)
		expect(metrics.collusionExposure).toBe(1)
	})

	it('skips a chosen set smaller than s (it cannot host an s-coalition)', () => {
		// s = 3; the 2-element set contributes no triple but still counts as an acceptable route.
		const outcomes = [ok([1, 2]), ok([1, 2, 3]), ok([1, 2, 3])]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, FIVE_OF_SEVEN)
		expect(metrics.collusionCoalitionSize).toBe(3)
		expect(metrics.collusionExposure).toBeCloseTo(2 / 3, 12)
	})

	it('canonicalises unsorted hand-built chosen sets (subset keys do not depend on input order)', () => {
		const outcomes = [ok([4, 1, 3, 2]), ok([2, 1, 6, 5])] // pair {1,2} is in both, written in two orders
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, THREE_OF_FOUR)
		expect(metrics.collusionExposure).toBe(1)
	})
})

describe('per-voter load distribution', () => {
	it('samples one appearance count per distinct voter; its max anchors to topVoterShare · acceptableRoutes', () => {
		const outcomes = [ok([1, 2]), ok([1, 3]), ok([1, 4])]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 0, SINGLE_REFEREE)
		// Voters 1 (×3), 2, 3, 4 (×1 each) → 4 samples.
		expect(metrics.voterLoad.count).toBe(4)
		expect(metrics.voterLoad.min).toBe(1)
		expect(metrics.voterLoad.max).toBe(3)
		expect(metrics.voterLoad.mean).toBeCloseTo(6 / 4, 12)
		expect(metrics.voterLoad.max).toBe(metrics.concentration.topVoterShare * 3)
	})
})

describe('degenerate guards and baseline passthrough', () => {
	it('zero acceptable routes ⇒ exposure 0, an empty load distribution, never NaN', () => {
		const outcomes = [no(), no()]
		const metrics = summarizeVoterSetPolicyRun(outcomes, 1, THREE_OF_FOUR)
		expect(metrics.collusionExposure).toBe(0)
		expect(metrics.voterLoad).toEqual({ count: 0, mean: 0, min: 0, max: 0, p50: 0, p90: 0, p99: 0 })
		expect(metrics.collusionCoalitionSize).toBe(2)
		expect(metrics.shareAcceptable).toBe(0)
		expect(metrics.routedCount).toBe(2)
		expect(metrics.noRouteCount).toBe(1)
	})

	it('carries every baseline field through unchanged (delegates to summarizeVoterSetRun)', () => {
		const outcomes = [ok([1, 2, 3, 4], 4), ok([1, 2, 5, 6], 5), no(4)]
		const noRouteCount = 2
		const base = summarizeVoterSetRun(outcomes, noRouteCount)
		const metrics = summarizeVoterSetPolicyRun(outcomes, noRouteCount, THREE_OF_FOUR)
		expect(metrics).toMatchObject(base)
	})
})
