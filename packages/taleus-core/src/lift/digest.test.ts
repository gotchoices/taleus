import { digest as stackDigest } from '@optimystic/quereus-plugin-crypto'
import { generateKeyPair, sign } from '../crypto/index.js'
import {
	bytesToHex,
	fromText,
	toText,
	digest,
	hexToBytes,
	liftTermsDigest,
	publicKeyText,
	signLiftTerms,
	verifyLiftTerms,
	type LiftEdgeTerms,
} from './digest.js'

const terms: LiftEdgeTerms = {
	cid: 'tally-cid-1',
	liftId: 'L1',
	issuer: 'F',
	units: 1500n,
	date: '2026-07-13',
	expiry: '2026-07-20',
}



describe('lift-terms (pledge) digest byte-parity with the schema constraint form', () => {
	// The make-or-break: the pledge digest the issuer signs here must be byte-identical to what the
	// schema's digest(Cid, LiftId, Issuer, Units, Date, Expiry) recomputes in PendingLift.SignatureValid.
	// (The retired single-referee commit/void digests are gone — settlement is now a voter majority over
	// tallynet's record digest, pinned separately by digest-parity.test.ts.)
	it('equals an explicit schema-order field digest', () => {
		const schemaForm = digest([terms.cid, terms.liftId, terms.issuer, terms.units, terms.date, terms.expiry])
		expect(bytesToHex(liftTermsDigest(terms))).toBe(bytesToHex(schemaForm))
	})

	it('an issuer pledge signature verifies against the schema constraint form (PendingLift.SignatureValid)', () => {
		const { publicKey, secretKey } = generateKeyPair()
		const issuerKey = publicKeyText(publicKey)
		// The issuer signs the pledge digest; the schema's PendingLift.SignatureValid recomputes it and verifies.
		const issuerSig = signLiftTerms(secretKey, terms)
		expect(verifyLiftTerms(issuerKey, terms, issuerSig)).toBe(true)
	})

	it('a signature over a permuted field order does NOT verify (drift is caught)', () => {
		const { publicKey, secretKey } = generateKeyPair()
		const issuerKey = publicKeyText(publicKey)
		// Sign a wrong-order digest (Issuer/Units swapped) and confirm the schema form rejects it.
		const wrong = digest([terms.cid, terms.liftId, terms.units, terms.issuer, terms.date, terms.expiry])
		const badSig = toText(sign(secretKey, wrong))
		expect(verifyLiftTerms(issuerKey, terms, badSig)).toBe(false)
	})
})

