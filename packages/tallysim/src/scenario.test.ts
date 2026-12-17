/**
 * The consensus-spec validator ({@link validateConsensusSpec}): which settlement-path specs it refuses, by name,
 * and that the legacy default and the knobs' inert values pass. The settlement comparison relies on these
 * refusals to keep a meaningless cell out of a sweep.
 */

import { type ConsensusSpec, validateConsensusSpec } from './scenario.js'

const ladder: ConsensusSpec = { path: 'settlement', ruleSet: { name: 'escalation-ladder', values: { abandonNeed: 2 } } }

function repairable(values: { expiryAfterMs: number; step: number; deliveryBound: number }, ttlMs?: number): ConsensusSpec {
	return { path: 'settlement', ruleSet: { name: 'repairable-release', values }, ...(ttlMs !== undefined && { ttlMs }) }
}

describe('validateConsensusSpec', () => {
	it.each<[string, ConsensusSpec, RegExp]>([
		['a legacy-only knob on the settlement path', { ...ladder, refuserFraction: 0.1, consensusMethod: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 } }, /consensus\.consensusMethod is legacy-only[^]*consensus\.refuserFraction is legacy-only/],
		['a non-self voter nomination on the settlement path', { ...ladder, voterNomination: 'well-known' }, /consensus\.voterNomination is legacy-only/],
		['a circular route on the settlement path', { ...ladder, routeShape: 'circular' }, /routeShape "circular"/],
		['the settlement path without a rule set', { path: 'settlement' }, /needs consensus\.ruleSet/],
		['a rule set without the settlement path', { ruleSet: { name: 'payee-decides' } }, /consensus\.ruleSet is set but consensus\.path is not "settlement"/],
		['a ladder whose abandonNeed is not a positive integer', { path: 'settlement', ruleSet: { name: 'escalation-ladder', values: { abandonNeed: 0 } } }, /abandonNeed must be a positive integer/],
		['repairable release expiring at or after the default code lifetime', repairable({ expiryAfterMs: 600_000, step: 2000, deliveryBound: 1000 }), /expiryAfterMs \(600000\) must be below[^]*\(600000\)/],
		['repairable release expiring after an explicit code lifetime', repairable({ expiryAfterMs: 5000, step: 2000, deliveryBound: 1000 }, 4000), /expiryAfterMs \(5000\) must be below/],
		['a code lifetime at the settlement node\'s promise margin', { ...ladder, ttlMs: 30_000 }, /consensus\.ttlMs \(30000\) must exceed the settlement node's promise margin/],
		['repairable release whose step does not exceed deliveryBound', repairable({ expiryAfterMs: 1000, step: 1000, deliveryBound: 1000 }), /step \(1000\) must exceed deliveryBound \(1000\)/],
	])('refuses %s', (_label, consensus, message) => {
		expect(() => validateConsensusSpec(consensus)).toThrow(message)
	})

	it('accepts the legacy default and a settlement spec whose legacy knobs sit at their omitted values', () => {
		expect(() => validateConsensusSpec(undefined)).not.toThrow()
		expect(() => validateConsensusSpec({ refuserFraction: 0.2 })).not.toThrow()
		expect(() => validateConsensusSpec({ ...ladder, voterNomination: 'self', refuserFraction: 0, contactPoints: false, routeShape: 'linear' })).not.toThrow()
		expect(() => validateConsensusSpec(repairable({ expiryAfterMs: 30_000, step: 2000, deliveryBound: 1000 }))).not.toThrow()
	})
})
