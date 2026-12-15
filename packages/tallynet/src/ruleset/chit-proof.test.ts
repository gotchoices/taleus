import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, type DigestValue } from '../digest.js'
import type { ChitProof, ProofFact } from './chit-proof.js'

/**
 * The chit-proof bundle is a transport shape, not a hashed preimage, so the only invariant to pin is
 * that it survives TallyNet's one canonical encoding: it must round-trip through DAG-CBOR
 * `canonicalEncode` byte-for-byte (so an observer and the signer agree on the bytes), and no optional
 * field may leak as an explicit `undefined` (the package-wide "omit, don't undefine" rule — DAG-CBOR
 * rejects `undefined`). An `interface` is not structurally assignable to the recursive `DigestValue`,
 * so each bundle is cast exactly as `consensus/store.test.ts` casts a record.
 */

const enc = (bundle: ChitProof): Uint8Array => canonicalEncode(bundle as unknown as DigestValue)
const roundTrip = (bundle: ChitProof): unknown => decode(enc(bundle))

/** A routine consensus-face proof fact: signer IS the signing key, so `signerKey` is omitted. */
const promiseFact: ProofFact = {
	fact: { kind: 'promise', signer: 'alice', key: 'routine' },
	sig: 'sigAlicePromise',
}

/** A chit-fact proof fact (no consensus face), high key, with an explicit `signerKey`. */
const releaseHighFact: ProofFact = {
	fact: { kind: 'release', signer: 'bob', key: 'high', tally: 'e0' },
	sig: 'sigBobReleaseHigh',
	signerKey: 'bobHighKey',
}

/** A chit-fact proof fact carrying an information-only `names` field and a slot/extends binding. */
const linkFactWithNames: ProofFact = {
	fact: { kind: 'link', signer: 'carol', key: 'routine', tally: 'e0', slot: 2, extends: 'fid-prev', names: 'Carol Co.' },
	sig: 'sigCarolLink',
}

describe('ChitProof — canonical encoding round-trip', () => {
	it('an empty-proof bundle round-trips through canonicalEncode', () => {
		const bundle: ChitProof = { chit: releaseHighFact, proof: [] }
		expect(() => enc(bundle)).not.toThrow()
		expect(roundTrip(bundle)).toEqual(bundle)
	})

	it('a bundle mixing a consensus-face and a chit-fact proof fact round-trips', () => {
		const bundle: ChitProof = {
			chit: { fact: { kind: 'reverse', signer: 'alice', key: 'routine', tally: 'e0' }, sig: 'sigAliceReverse' },
			proof: [promiseFact, releaseHighFact],
		}
		expect(() => enc(bundle)).not.toThrow()
		expect(roundTrip(bundle)).toEqual(bundle)
	})

	it('a bundle with a `names` field and a `signerKey`-bearing fact round-trips', () => {
		const bundle: ChitProof = { chit: linkFactWithNames, proof: [releaseHighFact] }
		expect(() => enc(bundle)).not.toThrow()
		expect(roundTrip(bundle)).toEqual(bundle)
	})
})

describe('ChitProof — no `undefined` leaks (omit, don’t undefine)', () => {
	it('a routine fact omits `signerKey` entirely rather than carrying undefined', () => {
		// Setting it to undefined would throw in canonicalEncode; proving the absence of the key is what
		// keeps the common routine case encodable.
		expect('signerKey' in promiseFact).toBe(false)
		const bundle: ChitProof = { chit: promiseFact, proof: [] }
		expect(() => enc(bundle)).not.toThrow()
	})

	it('a bundle with an explicit undefined optional field is rejected by canonicalEncode', () => {
		// Guards the discipline: if a producer ever set signerKey: undefined, the encoder must catch it
		// (DAG-CBOR cannot represent undefined) rather than silently drop it.
		const leaky = { chit: { ...promiseFact, signerKey: undefined }, proof: [] } as ChitProof
		expect(() => enc(leaky)).toThrow()
	})
})
