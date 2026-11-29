import { DEFAULT_LIFT_CONTRACT_CID, LiftContractPolicy, defaultLiftContractPolicy } from './contract-policy.js'

/** A syntactically plausible but unlisted CID. */
const UNKNOWN_CID = 'baguqeeraunknownunknownunknownunknownunknownunknownunknown000'

describe('LiftContractPolicy', () => {
	test('the default policy accepts the default lift contract CID', () => {
		expect(defaultLiftContractPolicy().accepts(DEFAULT_LIFT_CONTRACT_CID)).toBe(true)
	})

	test('the default policy accepts a lift that names no contract (absent CID)', () => {
		expect(defaultLiftContractPolicy().accepts(undefined)).toBe(true)
	})

	test('the default policy refuses an unknown CID, and never throws doing so', () => {
		const policy = defaultLiftContractPolicy()
		// The refusal path must be a clean `false` (caller signs NP / voids), never an exception.
		expect(() => policy.accepts(UNKNOWN_CID)).not.toThrow()
		expect(policy.accepts(UNKNOWN_CID)).toBe(false)
	})

	test('a node may refuse a lift that names no contract', () => {
		const policy = new LiftContractPolicy({ acceptAbsent: false })
		expect(policy.accepts(undefined)).toBe(false)
		// Refusing the absent case does not change which named contracts are accepted.
		expect(policy.accepts(DEFAULT_LIFT_CONTRACT_CID)).toBe(true)
	})

	test('a node may accept several contracts, including ones other than the default', () => {
		const policy = new LiftContractPolicy({ accepted: [DEFAULT_LIFT_CONTRACT_CID, UNKNOWN_CID] })
		expect(policy.accepts(DEFAULT_LIFT_CONTRACT_CID)).toBe(true)
		expect(policy.accepts(UNKNOWN_CID)).toBe(true)
	})

	test('a node may decline the default contract by listing a different accepted set', () => {
		const policy = new LiftContractPolicy({ accepted: [UNKNOWN_CID] })
		expect(policy.accepts(UNKNOWN_CID)).toBe(true)
		expect(policy.accepts(DEFAULT_LIFT_CONTRACT_CID)).toBe(false)
	})

	test('acceptedCids reflects the configured set and is a fresh array', () => {
		const policy = defaultLiftContractPolicy()
		expect(policy.acceptedCids()).toEqual([DEFAULT_LIFT_CONTRACT_CID])
		policy.acceptedCids().push('mutation')
		expect(policy.acceptedCids()).toEqual([DEFAULT_LIFT_CONTRACT_CID])
	})
})
