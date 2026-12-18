import { bytesToBase64url } from '../base64url.js'
import { chitFactDigest, recordDigest } from './digest.js'
import { consensusFace } from './types.js'
import { arcReversedFixture, chitDigestFixtures, consensusFaceFixtures } from './chit-digest-fixtures.js'

type ChitLiftRef = Parameters<typeof chitFactDigest>[0]
type ChitFact = Parameters<typeof chitFactDigest>[1]

const b64 = (bytes: Uint8Array): string => bytesToBase64url(bytes)

/** A shared base lift-ref + fact the field-binding tests vary one field at a time against. */
const baseRef: ChitLiftRef = { transactionCode: 'tx-A', sessionCode: 'sc-A', ruleSet: 'bafyRS1', ruleSetValues: {} }
const baseFact: ChitFact = { kind: 'release', key: 'routine', tally: 'e0' }
/** A person-signed statement a `confirm` fact names. */
const STATEMENT: NonNullable<ChitFact['confirms']> = { kind: 'abandon', signer: 'M', key: 'high', tally: 'e1' }
const digestOf = (ref: ChitLiftRef, fact: ChitFact): string => b64(chitFactDigest(ref, fact))

describe('chitFactDigest — golden-vector parity (the preimage pin)', () => {
	it.each(chitDigestFixtures)('$label matches its frozen digest', (fixture) => {
		expect(b64(chitFactDigest(fixture.liftRef, fixture.fact))).toBe(fixture.expectedDigest)
	})
})

describe('recordDigest reuse — the consensus-face family (the vote’s own signature)', () => {
	it.each(consensusFaceFixtures)('$label matches its frozen digest', (fixture) => {
		expect(b64(recordDigest(fixture.face, fixture.record))).toBe(fixture.expectedDigest)
	})

	it.each(consensusFaceFixtures)('$label — consensusFace(kind) selects the right face', (fixture) => {
		// The mapping drives the reuse, not chitFactDigest: a fact authenticates via recordDigest iff
		// consensusFace(kind) !== null.
		expect(consensusFace(fixture.kind)).toBe(fixture.face)
	})

	it('every chit/lift fixture kind has NO consensus face (so it uses chitFactDigest)', () => {
		for (const fixture of chitDigestFixtures) {
			expect(consensusFace(fixture.fact.kind)).toBeNull()
		}
	})
})

describe('chitFactDigest — every field is bound (each change flips the bytes)', () => {
	it('transactionCode', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf({ ...baseRef, transactionCode: 'tx-B' }, baseFact))
	})

	it('sessionCode', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf({ ...baseRef, sessionCode: 'sc-B' }, baseFact))
	})

	it('ruleSet (the rule-set CID)', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf({ ...baseRef, ruleSet: 'bafyRS2' }, baseFact))
	})

	it('ruleSetValues (valuesRoot)', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf({ ...baseRef, ruleSetValues: { expiry: 60_000 } }, baseFact))
	})

	it('kind (release vs reverse)', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, kind: 'reverse' }))
	})

	it('keyClass (routine ↔ high relabel)', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, key: 'high' }))
	})

	it('tally', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, tally: 'e1' }))
	})

	it('slot', () => {
		expect(digestOf(baseRef, { ...baseFact, slot: 2 })).not.toBe(digestOf(baseRef, { ...baseFact, slot: 3 }))
	})

	it('extends', () => {
		expect(digestOf(baseRef, { ...baseFact, extends: 'fid-prev' })).not.toBe(digestOf(baseRef, { ...baseFact, extends: 'fid-other' }))
	})

	it('arcRoot', () => {
		expect(digestOf(baseRef, { ...baseFact, arc: ['m0'] })).not.toBe(digestOf(baseRef, { ...baseFact, arc: ['m1'] }))
	})

	it('confirmsRoot (two different confirmed statements)', () => {
		expect(digestOf(baseRef, { ...baseFact, confirms: { ...STATEMENT, signer: 'M' } })).not.toBe(digestOf(baseRef, { ...baseFact, confirms: { ...STATEMENT, signer: 'N' } }))
	})

	it('a repeated identical call is deterministic', () => {
		expect(digestOf(baseRef, baseFact)).toBe(digestOf(baseRef, baseFact))
	})
})

describe('chitFactDigest — the absent-field sentinels differ from any set form', () => {
	it('tally: lift-scoped (absent) vs tally-bound', () => {
		const { tally: _tally, ...liftScoped } = baseFact
		expect(digestOf(baseRef, liftScoped)).not.toBe(digestOf(baseRef, baseFact))
	})

	it('slot: absent (-1 sentinel) vs set', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, slot: 2 }))
	})

	it('slot: 0 is a real slot, NOT the absent sentinel (guards `?? -1`, not `|| -1`)', () => {
		// slot 0 is a valid link index; nullish-coalescing keeps it 0, while `||` would fold it to -1 and
		// collide with the no-slot sentinel. Pin that slot:0, slot:absent and slot:-1 are three distinct bytes.
		const absent = digestOf(baseRef, baseFact)
		expect(digestOf(baseRef, { ...baseFact, slot: 0 })).not.toBe(absent)
		expect(digestOf(baseRef, { ...baseFact, slot: 0 })).not.toBe(digestOf(baseRef, { ...baseFact, slot: -1 }))
	})

	it('extends: absent ("" sentinel) vs set', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, extends: 'fid-prev' }))
	})

	it('arcRoot: no arc ("" sentinel) vs an arc', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, arc: ['m0'] }))
	})

	it('confirmsRoot: no statement ("" sentinel) vs a statement', () => {
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(baseRef, { ...baseFact, confirms: STATEMENT }))
	})
})

describe('chitFactDigest — arcRoot is order-preserving, not a sorting set commitment', () => {
	it('[m0,m1,m2] and [m2,m1,m0] yield different bytes', () => {
		const forward: ChitFact = { kind: 'secede', key: 'high', arc: ['m0', 'm1', 'm2'] }
		const reversed: ChitFact = { kind: 'secede', key: 'high', arc: ['m2', 'm1', 'm0'] }
		expect(digestOf(baseRef, forward)).not.toBe(digestOf(baseRef, reversed))
	})

	it('the reversed arc matches its own frozen golden vector (pins the order dependence)', () => {
		expect(digestOf(arcReversedFixture.liftRef, arcReversedFixture.fact)).toBe(arcReversedFixture.expectedDigest)
	})
})

describe('chitFactDigest — (tx, session) replay defence', () => {
	it('the same fact under a different (transactionCode, sessionCode) yields different bytes', () => {
		const other: ChitLiftRef = { ...baseRef, transactionCode: 'tx-Z', sessionCode: 'sc-Z' }
		expect(digestOf(baseRef, baseFact)).not.toBe(digestOf(other, baseFact))
	})
})
