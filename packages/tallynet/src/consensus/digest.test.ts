import { recordDigest } from './digest.js'
import { bytesToBase64url } from '../base64url.js'
import { DEFAULT_CONSENSUS_METHOD } from '../discovery/types.js'
import type { TrxRecord } from './types.js'

type TTerms = string
type TPayload = unknown

/**
 * Member keys must be REAL base64url: `votersRoot` sets each leaf's salt to the key, and the set-commit
 * primitive base64url-DECODES a string salt — so a non-base64url placeholder like `BOB` throws. These
 * are canonical 43-char base64url keys (the shape a 32-byte ed25519 public key takes in production).
 */
const key = (seed: number): string => bytesToBase64url(new Uint8Array(32).fill(seed))
const ALICE = key(1)
const BOB = key(2)
const MALLORY = key(3)
const CAROL = key(4)

function toHex(bytes: Uint8Array): string {
	let out = ''
	for (const b of bytes) {
		out += b.toString(16).padStart(2, '0')
	}
	return out
}

/**
 * A minimal record. Overrides let a test vary one field at a time. `BOB` is the one voter (`['P','V']`),
 * so `votersRoot` is non-trivial; `ALICE` is a non-voter participant (`['P']`). `linksRoot` is an opaque
 * disclosed string (the Taleus layer computes it); `''` is the "no links committed at this layer" value.
 */
function sampleRecord(overrides: Partial<TrxRecord<TTerms, TPayload>> = {}): TrxRecord<TTerms, TPayload> {
	return {
		transactionCode: 'tx-A',
		sessionCode: 'sc-A',
		payload: { amount: '100', memo: 'lunch' },
		topology: {
			members: [
				{ types: ['P'], address: { key: ALICE } },
				{ types: ['P', 'V'], address: { key: BOB } },
			],
			links: {
				nonce1: { source: ALICE, target: BOB, intents: { lift: 'termsAB' } },
			},
		},
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: 'bafyRuleSetCID',
		ruleSetValues: {},
		linksRoot: '',
		promises: [],
		commits: [],
		...overrides,
	}
}

describe('recordDigest — binds the signature kind (type-substitution fix)', () => {
	it('a different kind yields different bytes', () => {
		const record = sampleRecord()
		expect(toHex(recordDigest('P', record))).not.toBe(toHex(recordDigest('NP', record)))
		// C and NC bind the same core and differ only by `kind` — so a voter's `C` and `NC` are distinct bytes.
		expect(toHex(recordDigest('C', record))).not.toBe(toHex(recordDigest('NC', record)))
	})

	it('is deterministic for a fixed (kind, record)', () => {
		const record = sampleRecord()
		expect(toHex(recordDigest('P', record))).toBe(toHex(recordDigest('P', record)))
	})
})

describe('recordDigest — binds (transactionCode, sessionCode) (replay fix)', () => {
	it('a different transactionCode yields different bytes with the same topology', () => {
		const a = sampleRecord({ transactionCode: 'tx-A' })
		const b = sampleRecord({ transactionCode: 'tx-B' })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})

	it('a different sessionCode yields different bytes with the same topology', () => {
		const a = sampleRecord({ sessionCode: 'sc-A' })
		const b = sampleRecord({ sessionCode: 'sc-B' })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})
})

describe('recordDigest — binds the voter set (votersRoot) and linksRoot, not arbitrary topology or payload', () => {
	it('changing a VOTER member yields different bytes (votersRoot is signed)', () => {
		const a = sampleRecord()
		const b = sampleRecord({
			topology: {
				members: [
					{ types: ['P'], address: { key: ALICE } },
					{ types: ['P', 'V'], address: { key: MALLORY } }, // BOB (a voter) → MALLORY
				],
				links: a.topology.links,
			},
		})
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})

	it('changing a NON-voter member does NOT change the bytes (only the voter set is bound)', () => {
		const a = sampleRecord()
		const b = sampleRecord({
			topology: {
				members: [
					{ types: ['P'], address: { key: CAROL } }, // ALICE (a non-voter) → CAROL
					{ types: ['P', 'V'], address: { key: BOB } },
				],
				links: a.topology.links,
			},
		})
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})

	it('the member array order does NOT matter (votersRoot is a set commitment, set-sorted)', () => {
		const a = sampleRecord()
		const b = sampleRecord({
			topology: {
				members: [a.topology.members[1], a.topology.members[0]], // reversed
				links: a.topology.links,
			},
		})
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})

	it('a different linksRoot yields different bytes (the settlement commitment is bound)', () => {
		const a = sampleRecord({ linksRoot: '' })
		const b = sampleRecord({ linksRoot: 'some-other-root' })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})

	it('the same linksRoot is stable across records', () => {
		const a = sampleRecord({ linksRoot: 'root-X' })
		const b = sampleRecord({ linksRoot: 'root-X' })
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})

	it('a different payload does NOT change the bytes (settlement terms ride linksRoot, not the opaque payload)', () => {
		const a = sampleRecord({ payload: { amount: '100' } })
		const b = sampleRecord({ payload: { amount: '101' } })
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})

	it('a changed link intent does NOT change the bytes (discovery metadata is never signed)', () => {
		const a = sampleRecord()
		const b = sampleRecord({
			topology: {
				members: a.topology.members,
				links: { nonce1: { source: ALICE, target: BOB, intents: { lift: 'termsXY' } } },
			},
		})
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})

	it('a payload that could not canonically encode is irrelevant — the digest never touches it', () => {
		// Pre-cutover this threw (the digest DAG-CBOR-encoded `payload`); now the payload is opaque to the
		// digest (its encodability is guarded separately by the participant's CoreEncodable rule).
		const record = sampleRecord({ payload: { when: new Date(), f: (): number => 1 } })
		expect(() => recordDigest('P', record)).not.toThrow()
	})
})

describe('recordDigest — binds the consensus method and rule set (proposal params)', () => {
	it('a record differing only in method yields different bytes', () => {
		const a = sampleRecord({ method: { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 } })
		const b = sampleRecord({ method: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 } })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})

	it('a record differing only in rule set CID yields different bytes; the same CID is stable', () => {
		const a = sampleRecord({ ruleSet: 'bafyA' })
		const b = sampleRecord({ ruleSet: 'bafyB' })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', sampleRecord({ ruleSet: 'bafyA' }))))
	})

	it('a record differing only in ruleSetValues yields different bytes (valuesRoot is signed)', () => {
		const a = sampleRecord({ ruleSetValues: { expiry: 30_000 } })
		const b = sampleRecord({ ruleSetValues: { expiry: 31_000 } })
		expect(toHex(recordDigest('P', a))).not.toBe(toHex(recordDigest('P', b)))
	})

	it('adding a value to an empty map changes the bytes; the same map is stable', () => {
		const empty = sampleRecord({ ruleSetValues: {} })
		const populated = sampleRecord({ ruleSetValues: { voter: ['vic'], deliveryBound: [1_000, 2_000] } })
		expect(toHex(recordDigest('P', populated))).not.toBe(toHex(recordDigest('P', empty)))
		expect(toHex(recordDigest('P', populated))).toBe(
			toHex(recordDigest('P', sampleRecord({ ruleSetValues: { voter: ['vic'], deliveryBound: [1_000, 2_000] } }))),
		)
	})

	it('value-map insertion order does NOT matter (valuesRoot is a set commitment over named leaves)', () => {
		const a = sampleRecord({ ruleSetValues: { expiry: 30_000, step: 5 } })
		const b = sampleRecord({ ruleSetValues: { step: 5, expiry: 30_000 } })
		expect(toHex(recordDigest('P', a))).toBe(toHex(recordDigest('P', b)))
	})
})
