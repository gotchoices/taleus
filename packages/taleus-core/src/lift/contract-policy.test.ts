import {
	cidOf,
	escalationLadderRuleSet,
	payeeDecidesRuleSet,
	repairableReleaseRuleSet,
} from 'tallynet'

import { defaultAcceptedRuleSetCids, defaultLiftRuleSetPolicy, LiftRuleSetPolicy } from './contract-policy.js'

/** A syntactically plausible but unlisted CID. */
const UNKNOWN_CID = 'baguqeeraunknownunknownunknownunknownunknownunknownunknown000'

const PAYEE_CID = cidOf(payeeDecidesRuleSet)
const LADDER_CID = cidOf(escalationLadderRuleSet)
const REPAIRABLE_CID = cidOf(repairableReleaseRuleSet)

/** Legal values per driver rule set (every originator-required param supplied, in range). */
const LEGAL_VALUES: Record<string, Record<string, number | string[]>> = {
	[PAYEE_CID]: {}, // payee-decides declares no params; the empty map is its one legal value map
	[LADDER_CID]: { abandonNeed: 2 },
	[REPAIRABLE_CID]: { expiry: 60000, step: 2000, deliveryBound: 1000 }, // step > deliveryBound constraint holds
}

describe('LiftRuleSetPolicy', () => {
	test('the default set is exactly the three driver-backed rule sets', () => {
		expect(defaultAcceptedRuleSetCids().sort()).toEqual([PAYEE_CID, LADDER_CID, REPAIRABLE_CID].sort())
	})

	test('the default policy accepts payee-decides and repairable-release with legal values', () => {
		const policy = defaultLiftRuleSetPolicy()
		for (const cid of [PAYEE_CID, REPAIRABLE_CID]) {
			const result = policy.accepts(cid, LEGAL_VALUES[cid])
			expect(result.accepted).toBe(true)
			expect(result.reason).toBeUndefined()
		}
	})

	test('the escalation ladder is listed but its values are refused today (size(participant) constraints)', () => {
		// Known gap pinned, not approved of: the ladder's value constraints use `size(participant)`,
		// which the acceptance validator cannot evaluate without a route, so even legal values refuse
		// cleanly (with a reason — never a throw). Deferring route-dependent constraints at acceptance
		// is the plan ticket `debt-acceptance-route-constraints`; when it lands, this flips to accepted.
		const policy = defaultLiftRuleSetPolicy()
		const result = policy.accepts(LADDER_CID, LEGAL_VALUES[LADDER_CID])
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('size')
	})

	test('the default policy refuses an unknown CID with a reason, and never throws doing so', () => {
		const policy = defaultLiftRuleSetPolicy()
		// The refusal path must be a clean verdict (caller signs NP / voids), never an exception.
		expect(() => policy.accepts(UNKNOWN_CID, {})).not.toThrow()
		const result = policy.accepts(UNKNOWN_CID, {})
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('unknown rule set')
	})

	test('the default policy refuses illegal values for an accepted rule set', () => {
		const policy = defaultLiftRuleSetPolicy()
		// payee-decides declares no params, so any entry is an unknown parameter → refuse, never throw.
		const unknownParam = policy.accepts(PAYEE_CID, { bogus: 1 })
		expect(unknownParam.accepted).toBe(false)
		expect(unknownParam.reason).toContain('not legal')
		// repairable-release requires `expiry` + `step` + `deliveryBound` from the originator; a missing
		// required value refuses.
		const missing = policy.accepts(REPAIRABLE_CID, {})
		expect(missing.accepted).toBe(false)
		expect(missing.reason).toContain('not legal')
	})

	test('never throws on garbage values (a hostile proposer cannot crash the gate)', () => {
		const policy = defaultLiftRuleSetPolicy()
		const garbage = { expiry: 'soon', step: null } as unknown as Record<string, never>
		expect(() => policy.accepts(REPAIRABLE_CID, garbage)).not.toThrow()
		expect(policy.accepts(REPAIRABLE_CID, garbage).accepted).toBe(false)
	})

	test('a node may accept a custom set, including CIDs outside the shortlist (unresolvable → refused resolvably)', () => {
		const policy = new LiftRuleSetPolicy({ accepted: [UNKNOWN_CID] })
		// Known but unresolvable: the catalog resolver cannot produce its document — a distinct refusal.
		const known = policy.accepts(UNKNOWN_CID, {})
		expect(known.accepted).toBe(false)
		expect(known.reason).toContain('cannot resolve')
		// And the shortlist defaults are NOT accepted once the node lists a different set.
		expect(policy.accepts(PAYEE_CID, {}).accepted).toBe(false)
	})

	test('a custom resolver lets a node accept a rule set outside the published catalog', () => {
		const customCid = cidOf({ ...payeeDecidesRuleSet, label: 'payee-decides-custom' })
		const policy = new LiftRuleSetPolicy({
			accepted: [customCid],
			resolver: { resolve: (cid) => (cid === customCid ? { ...payeeDecidesRuleSet, label: 'payee-decides-custom' } : undefined) },
		})
		expect(policy.accepts(customCid, {}).accepted).toBe(true)
	})

	test('acceptedCids reflects the configured set and is a fresh array', () => {
		const policy = defaultLiftRuleSetPolicy()
		expect(policy.acceptedCids().sort()).toEqual(defaultAcceptedRuleSetCids().sort())
		policy.acceptedCids().push('mutation')
		expect(policy.acceptedCids().sort()).toEqual(defaultAcceptedRuleSetCids().sort())
	})
})
