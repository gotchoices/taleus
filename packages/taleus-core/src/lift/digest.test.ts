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

describe('canonical digest', () => {
	it('is deterministic for the same field list', () => {
		expect(bytesToHex(digest(['a', 1n, 'b']))).toBe(bytesToHex(digest(['a', 1n, 'b'])))
	})

	it('is field-order sensitive (order is the schema Digest() argument order)', () => {
		expect(bytesToHex(digest(['a', 'b']))).not.toBe(bytesToHex(digest(['b', 'a'])))
	})

	it('cannot collide across field boundaries (length prefix)', () => {
		// A bare delimiter would let ("12","3") collide with ("1","23"); the u32be length prefix forbids it.
		expect(bytesToHex(digest(['12', '3']))).not.toBe(bytesToHex(digest(['1', '23'])))
	})

	it('cannot collide across types (integer 123 vs text "123")', () => {
		expect(bytesToHex(digest([123n]))).not.toBe(bytesToHex(digest(['123'])))
	})

	it('treats bigint and equal number integers identically', () => {
		expect(bytesToHex(digest([123]))).toBe(bytesToHex(digest([123n])))
	})

	it('rejects a non-integer number field', () => {
		expect(() => digest([1.5])).toThrow(/not an integer/)
	})
})

describe('hex codec', () => {
	it('round-trips arbitrary bytes', () => {
		const bytes = new Uint8Array([0x00, 0x0f, 0xa5, 0xff, 0x10])
		expect(hexToBytes(bytesToHex(bytes))).toEqual(bytes)
	})

	it('rejects odd-length and non-hex input', () => {
		expect(() => hexToBytes('abc')).toThrow(/odd-length/)
		expect(() => hexToBytes('zz')).toThrow(/non-hex/)
	})

	it('rejects a valid leading nibble followed by junk (parseInt prefix-parse laxness)', () => {
		// Number.parseInt('0g',16) === 0 and parseInt(' a',16) === 10 — a naive decoder would
		// silently accept these. Per-nibble validation must reject them.
		expect(() => hexToBytes('0g')).toThrow(/non-hex/)
		expect(() => hexToBytes('a!')).toThrow(/non-hex/)
		expect(() => hexToBytes(' a')).toThrow(/non-hex/)
	})
})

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

describe('the schema\u2019s text form', () => {
	it('round-trips raw bytes through base64url', () => {
		const bytes = new Uint8Array([0, 1, 62, 63, 250, 251, 254, 255])
		expect(fromText(toText(bytes))).toEqual(bytes)
		expect(toText(bytes)).toMatch(/^[A-Za-z0-9_-]+$/)
	})

	it('is the form the stack\u2019s digest emits, byte for byte', () => {
		// The schema compares these as text; a padding or alphabet difference would be a
		// mismatch that looks like a bad signature.
		const fields = ['tally:1', 'F', 18000n, null]
		expect(toText(digest(fields))).toBe(stackDigest(fields, 'sha256', 'base64url'))
	})

	it('refuses text that is not base64url', () => {
		expect(() => fromText('not base64url!')).toThrow()
	})

	it('refuses a non-canonical twin, as the schema’s verify does', () => {
		// 'f' and 'e' differ only in bits a 64-byte signature's final character does not use,
		// so both decode to the same bytes. The stack's verify refuses the twin; if this
		// accepted it, Taleus would trust a signature every replica rejects.
		const bytes = new Uint8Array(64).fill(7)
		const text = toText(bytes)
		const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
		const twin = text.slice(0, -1) + alphabet[alphabet.indexOf(text.at(-1)!) ^ 1]
		expect(twin).not.toBe(text)
		expect(() => fromText(twin)).toThrow(/non-canonical/)
	})
})
