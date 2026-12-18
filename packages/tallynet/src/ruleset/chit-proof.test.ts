import { ed25519 } from '@noble/curves/ed25519.js'
import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, type DigestValue } from '../digest.js'
import { base64urlToBytes, bytesToBase64url } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { DEFAULT_CONSENSUS_METHOD, type DependentMember } from '../discovery/types.js'
import { consensusFace } from '../consensus/types.js'
import { chitFactDigest, recordDigest } from '../consensus/digest.js'
import type { FactSet, KeyClass, SignedFact } from './facts.js'
import { confirmationOf } from './confirmation.js'
import { escalationLadderRuleSet, payeeDecidesRuleSet, repairableReleaseRuleSet, secessionRuleSet } from './catalog.js'
import {
	chitProofAuthentic,
	chitProofSufficient,
	chitVerdict,
	type ChitLiftContext,
	type ChitProof,
	type LiftRef,
	type ProofFact,
} from './chit-proof.js'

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

/* ─────────────────────────────────────────────────────────────────────────────────────────
 * The read-out matrix: real ed25519 keys, real signatures over the real framed preimages, so a
 * signature either genuinely verifies or genuinely fails. @noble/curves is a devDependency.
 * ───────────────────────────────────────────────────────────────────────────────────────── */

/** A real ed25519 verifier honouring the Verifier contract (a malformed input is `false`, not a throw). */
const verifier: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return ed25519.verify(signature, digest, publicKey)
		} catch {
			return false
		}
	},
}

function makeSigner(): Signer {
	const { secretKey, publicKey } = ed25519.keygen()
	return { publicKey, sign: (digest) => ed25519.sign(digest, secretKey) }
}

/**
 * A member registry minting real routine (and optionally high) ed25519 key pairs, exposing the
 * `resolveKey` seam the authentic read-out takes: member + key class → that member's base64url public
 * key. A member in the fixture is an abstract identifier the evaluator uses (`giver(e)`, `payee`, …),
 * NOT a key; `resolveKey` is the map from identifier to key, exactly as the engine will build it.
 */
interface Keyring {
	resolveKey: (member: string, keyClass: KeyClass) => string | undefined
	routineKey: (member: string) => string
	highKey: (member: string) => string
	signerFor: (member: string, keyClass: KeyClass) => Signer
}

function keyring(members: { id: string; high?: boolean }[]): Keyring {
	const reg = new Map<string, { routine: Signer; high?: Signer }>()
	for (const m of members) {
		reg.set(m.id, { routine: makeSigner(), high: m.high ? makeSigner() : undefined })
	}
	const resolveKey = (member: string, keyClass: KeyClass): string | undefined => {
		const entry = reg.get(member)
		if (!entry) {
			return undefined
		}
		const signer = keyClass === 'high' ? entry.high : entry.routine
		return signer ? bytesToBase64url(signer.publicKey) : undefined
	}
	const signerFor = (member: string, keyClass: KeyClass): Signer => {
		const entry = reg.get(member)
		const signer = entry ? (keyClass === 'high' ? entry.high : entry.routine) : undefined
		if (!signer) {
			throw new Error(`fixture: no ${keyClass} key for ${member}`)
		}
		return signer
	}
	return {
		resolveKey,
		routineKey: (m) => resolveKey(m, 'routine') as string,
		highKey: (m) => resolveKey(m, 'high') as string,
		signerFor,
	}
}

/** Build a self-consistent LiftRef: topology members from the routine keys, voters marked `['P','V']`. */
function liftRefFor(ring: Keyring, members: string[], voters: string[], overrides: Partial<LiftRef> = {}): LiftRef {
	const mkMember = (id: string): DependentMember => ({
		types: voters.includes(id) ? ['P', 'V'] : ['P'],
		address: { key: ring.routineKey(id) },
	})
	return {
		transactionCode: 'tx-A',
		sessionCode: 'sc-A',
		topology: { members: members.map(mkMember), links: {} },
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: 'bafyRuleSetCID',
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

/**
 * Sign one fact into a ProofFact over its real preimage (the authentic layer's selection rule): a
 * consensus-face fact over `recordDigest(face, liftRef)`, every other kind over `chitFactDigest`.
 * A routine fact omits `signerKey` (the common case, = `fact.signer` by convention); a high fact
 * carries the explicit high key. `claimKey` forces a (possibly wrong) `signerKey` for the mismatch test.
 */
async function signFact(
	ring: Keyring,
	liftRef: LiftRef,
	fact: SignedFact,
	claimKey?: string,
): Promise<ProofFact> {
	const face = consensusFace(fact.kind)
	const preimage = face !== null ? recordDigest(face, liftRef) : chitFactDigest(liftRef, fact)
	const sig = bytesToBase64url(await ring.signerFor(fact.signer, fact.key).sign(preimage))
	const pf: ProofFact = { fact, sig }
	if (claimKey !== undefined) {
		pf.signerKey = claimKey
	} else if (fact.key === 'high') {
		pf.signerKey = ring.highKey(fact.signer)
	}
	return pf
}

/** Flip the low bit of the first signature byte, keeping length so verify fails (does not throw). */
function forge(pf: ProofFact): ProofFact {
	const bytes = base64urlToBytes(pf.sig)
	bytes[0] ^= 0x01
	return { ...pf, sig: bytesToBase64url(bytes) }
}

/* ── A: payee-decides — reverse(e) justified by the payee's double vote ────────────────── */

const pdRing = keyring([{ id: 'payee' }, { id: 'giver' }])
const pdLiftRef = liftRefFor(pdRing, ['payee', 'giver'], ['payee'])
const pdLiftRefOther = liftRefFor(pdRing, ['payee', 'giver'], ['payee'], { transactionCode: 'tx-B', sessionCode: 'sc-B' })
const pdCtx: ChitLiftContext = {
	ruleSet: payeeDecidesRuleSet,
	tallies: [{ id: 't0', giver: 'giver', receiver: 'payee', position: 0 }],
	payer: 'giver',
	payee: 'payee',
	participants: ['payee', 'giver'],
	params: { cid: 'test', values: {} },
}

/** reverse(e) by the giver, proof = the payee's two vote faces (both = double(payee, vote) holds). */
async function pdReverseBundle(bothFaces = true): Promise<ChitProof> {
	const chit = await signFact(pdRing, pdLiftRef, { kind: 'reverse', signer: 'giver', key: 'routine', tally: 't0' })
	const proof: ProofFact[] = [await signFact(pdRing, pdLiftRef, { kind: 'vote.commit', signer: 'payee', key: 'routine' })]
	if (bothFaces) {
		proof.push(await signFact(pdRing, pdLiftRef, { kind: 'vote.void', signer: 'payee', key: 'routine' }))
	}
	return { chit, proof }
}

describe('payee-decides: reverse(e) with a double-vote proof', () => {
	it('a valid chit is authentic AND sufficient → ok', async () => {
		const verdict = await chitVerdict(verifier, pdLiftRef, pdCtx, await pdReverseBundle(), pdRing.resolveKey)
		expect(verdict).toEqual({
			ok: true,
			authentic: true,
			sufficient: true,
			reason: { code: 'valid' },
			signer: 'giver',
		})
	})

	it('a forged signature is not authentic, blames that fact, and does not evaluate sufficiency', async () => {
		const bundle = await pdReverseBundle()
		const forged: ChitProof = { ...bundle, chit: forge(bundle.chit) }
		const verdict = await chitVerdict(verifier, pdLiftRef, pdCtx, forged, pdRing.resolveKey)
		expect(verdict.ok).toBe(false)
		expect(verdict.authentic).toBe(false)
		expect(verdict.sufficient).toBeNull()
		expect(verdict.reason).toEqual({ code: 'not-authentic', detail: 'forged:reverse by giver', signer: 'giver' })
		expect(verdict.signer).toBe('giver')
	})

	it('a forged PROOF fact is attributed to the proof signer, not the chit signer', async () => {
		const bundle = await pdReverseBundle()
		const forged: ChitProof = { ...bundle, proof: [forge(bundle.proof[0]), bundle.proof[1]] }
		const result = await chitProofAuthentic(verifier, pdLiftRef, forged, pdRing.resolveKey)
		expect(result).toEqual({ authentic: false, reason: 'forged:vote.commit by payee', signer: 'payee' })
	})

	it('a proof signed under another lift fails against this one (the replay defence, end to end)', async () => {
		const bundle = await pdReverseBundle() // signed under pdLiftRef (tx-A)
		const verdict = await chitVerdict(verifier, pdLiftRefOther, pdCtx, bundle, pdRing.resolveKey)
		expect(verdict.ok).toBe(false)
		expect(verdict.authentic).toBe(false)
		expect(verdict.reason.code).toBe('not-authentic')
		expect(verdict.signer).toBe('giver')
	})

	it('authentic facts that do not meet requires are insufficient, blamed on the chit signer', async () => {
		// Only the payee's vote.commit present → double(payee, vote) is false.
		const verdict = await chitVerdict(verifier, pdLiftRef, pdCtx, await pdReverseBundle(false), pdRing.resolveKey)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(false)
		expect(verdict.reason).toEqual({ code: 'insufficient', detail: 'requires not met', signer: 'giver' })
		expect(verdict.ok).toBe(false)
	})

	it('a non-canonical base64url key is a failed check, never a throw', async () => {
		const bundle = await pdReverseBundle()
		const result = await chitProofAuthentic(verifier, pdLiftRef, bundle, () => 'not canonical!!')
		expect(result.authentic).toBe(false)
		expect(result.reason).toBe('forged:reverse by giver')
	})

	it('a non-canonical base64url signature is a failed check, never a throw', async () => {
		const bundle = await pdReverseBundle()
		const bad: ChitProof = { ...bundle, chit: { ...bundle.chit, sig: 'not base64url!!' } }
		const result = await chitProofAuthentic(verifier, pdLiftRef, bad, pdRing.resolveKey)
		expect(result.authentic).toBe(false)
		expect(result.reason).toBe('forged:reverse by giver')
	})
})

/* ── B: escalation-ladder — abandon(e) under a high-key licence ────────────────────────── */

const elRing = keyring([{ id: 'payee', high: true }, { id: 'p1', high: true }])
const elLiftRef = liftRefFor(elRing, ['payee', 'p1'], ['payee'])
const elCtx: ChitLiftContext = {
	ruleSet: escalationLadderRuleSet,
	tallies: [{ id: 't0', giver: 'p1', receiver: 'payee', position: 0 }],
	payer: 'p1',
	payee: 'payee',
	participants: ['payee', 'p1'],
	params: { cid: 'test', values: {} },
}

const elConvene: SignedFact = { kind: 'convene', signer: 'payee', key: 'high' }

/** abandon(e) by a partner, under its high key, proof = p1's confirmation of the payee's convene on t0. */
async function elAbandonBundle(chitKey: KeyClass = 'high'): Promise<ChitProof> {
	const chit = await signFact(elRing, elLiftRef, { kind: 'abandon', signer: 'p1', key: chitKey, tally: 't0' })
	const confirmed = await signFact(elRing, elLiftRef, confirmationOf('p1', 't0', elConvene))
	return { chit, proof: [confirmed] }
}

describe('escalation-ladder: abandon(e) under a key: high licence', () => {
	it('a high-signed abandon(e) with a convene proof is ok', async () => {
		const verdict = await chitVerdict(verifier, elLiftRef, elCtx, await elAbandonBundle('high'), elRing.resolveKey)
		expect(verdict).toEqual({
			ok: true,
			authentic: true,
			sufficient: true,
			reason: { code: 'valid' },
			signer: 'p1',
		})
	})

	it('a raw high convene in the proof never counts — only a partner’s confirmation of it does', async () => {
		const { chit } = await elAbandonBundle('high')
		const raw = await signFact(elRing, elLiftRef, elConvene)
		const verdict = await chitVerdict(verifier, elLiftRef, elCtx, { chit, proof: [raw] }, elRing.resolveKey)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(false)
	})

	it('a ROUTINE-signed abandon(e) is authentic but insufficient — the key-class gate is sufficiency', async () => {
		// The routine signature verifies (authentic), but the licence demands a high key, so the
		// evaluator rejects it (singleLicenceValid): authentic and sufficient are independent gates.
		const verdict = await chitVerdict(verifier, elLiftRef, elCtx, await elAbandonBundle('routine'), elRing.resolveKey)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(false)
		expect(verdict.reason).toEqual({ code: 'insufficient', detail: 'requires not met', signer: 'p1' })
	})

	it('a high fact whose signer has no resolvable high key is high-key-unresolved, never a throw', async () => {
		const noHigh = (member: string, keyClass: KeyClass) =>
			keyClass === 'high' ? undefined : elRing.resolveKey(member, keyClass)
		const result = await chitProofAuthentic(verifier, elLiftRef, await elAbandonBundle('high'), noHigh)
		expect(result).toEqual({ authentic: false, reason: 'high-key-unresolved:p1', signer: 'p1' })
	})

	it('a claimed signerKey that is not the member’s resolved key is key-mismatch', async () => {
		const bundle = await elAbandonBundle('high')
		const mismatched: ChitProof = { ...bundle, chit: { ...bundle.chit, signerKey: elRing.highKey('payee') } }
		const result = await chitProofAuthentic(verifier, elLiftRef, mismatched, elRing.resolveKey)
		expect(result).toEqual({ authentic: false, reason: 'key-mismatch:p1', signer: 'p1' })
	})
})

/* ── C: repairable-release — release(e), reassert(e), and the proof/tallyFacts union ────── */

const rrRing = keyring([{ id: 'payee' }, { id: 'mid' }, { id: 'payer' }])
const rrLiftRef = liftRefFor(rrRing, ['payee', 'mid', 'payer'], ['payee'])
const rrCtx: ChitLiftContext = {
	ruleSet: repairableReleaseRuleSet,
	tallies: [
		{ id: 't0', giver: 'mid', receiver: 'payee', position: 0 },
		{ id: 't1', giver: 'payer', receiver: 'mid', position: 1 },
	],
	payer: 'payer',
	payee: 'payee',
	participants: ['payee', 'mid', 'payer'],
	params: { cid: 'test', values: {} },
}

describe('repairable-release: release(e) on position > 0', () => {
	it('a receiver’s release of a non-payee tally is ok with an empty proof', async () => {
		const chit = await signFact(rrRing, rrLiftRef, { kind: 'release', signer: 'mid', key: 'routine', tally: 't1' })
		const verdict = await chitVerdict(verifier, rrLiftRef, rrCtx, { chit, proof: [] }, rrRing.resolveKey)
		expect(verdict.ok).toBe(true)
		expect(verdict.sufficient).toBe(true)
		expect(verdict.signer).toBe('mid')
	})

	it('the payee may not self-release its own position-0 tally → insufficient', async () => {
		// release(e) requires position(e) > 0; the payee's own tally is position 0.
		const chit = await signFact(rrRing, rrLiftRef, { kind: 'release', signer: 'payee', key: 'routine', tally: 't0' })
		const verdict = await chitVerdict(verifier, rrLiftRef, rrCtx, { chit, proof: [] }, rrRing.resolveKey)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(false)
		expect(verdict.reason.code).toBe('insufficient')
	})
})

describe('repairable-release: reassert(e) and the proof/tallyFacts union', () => {
	const reassertChit: SignedFact = { kind: 'reassert', signer: 'mid', key: 'routine', tally: 't1' }
	const releaseFact: SignedFact = { kind: 'release', signer: 'mid', key: 'routine', tally: 't1' }
	const promiseFacts: SignedFact[] = ['payee', 'mid', 'payer'].map((m) => ({ kind: 'promise', signer: m, key: 'routine' }))
	const payeeCommit: SignedFact = { kind: 'vote.commit', signer: 'payee', key: 'routine' }

	it('is sufficient when all proof arrives in `proof`', () => {
		const proof: FactSet = [releaseFact, ...promiseFacts, payeeCommit]
		expect(chitProofSufficient(rrCtx, reassertChit, proof)).toBe(true)
	})

	it('is sufficient when the vote/promise faces arrive in `tallyFacts` instead of `proof`', () => {
		// The requires reads a union of the carried proof and the tally's own facts; placement is immaterial.
		expect(chitProofSufficient(rrCtx, reassertChit, [releaseFact], [...promiseFacts, payeeCommit])).toBe(true)
	})

	it('is insufficient when the release it repairs is absent', () => {
		expect(chitProofSufficient(rrCtx, reassertChit, [...promiseFacts, payeeCommit])).toBe(false)
	})

	it('a full reassert bundle verifies end to end (mixing both preimage families)', async () => {
		const chit = await signFact(rrRing, rrLiftRef, reassertChit)
		const proof = await Promise.all(
			[releaseFact, ...promiseFacts, payeeCommit].map((f) => signFact(rrRing, rrLiftRef, f)),
		)
		const verdict = await chitVerdict(verifier, rrLiftRef, rrCtx, { chit, proof }, rrRing.resolveKey)
		expect(verdict.ok).toBe(true)
	})
})

/* ── D: secession — secede(arc) exercises the order-preserving arcRoot preimage family ───── */

const secRing = keyring([{ id: 'payee' }, { id: 'giver' }])
const secLiftRef = liftRefFor(secRing, ['payee', 'giver'], ['payee'])
const secCtx: ChitLiftContext = {
	ruleSet: secessionRuleSet,
	tallies: [{ id: 't0', giver: 'giver', receiver: 'payee', position: 0 }],
	payer: 'giver',
	payee: 'payee',
	participants: ['payee', 'giver'],
	params: { cid: 'test', values: {} },
}

/**
 * The arc preimage family is the one of the two `chitFactDigest` shapes no A/B/C fixture reaches: an
 * arc-bound fact's preimage binds the arc members order-preservingly (`consensus/digest.ts` § arcRoot).
 * `secede(arc)` is the only arc-bound kind in the catalog; its licence is `by: arc(a, b)` ("the fact's own
 * arc"), so the signer must be a member of the arc it names — authentic (signature) and sufficient (licence)
 * stay independent here too.
 */
describe('secession: secede(arc) exercises the arcRoot preimage and an arc-scoped licence', () => {
	it('a secede(arc) signed by an arc member is authentic (arcRoot preimage) AND sufficient (by: arc) → ok', async () => {
		const chit = await signFact(secRing, secLiftRef, { kind: 'secede', signer: 'payee', key: 'routine', arc: ['payee', 'giver'] })
		const verdict = await chitVerdict(verifier, secLiftRef, secCtx, { chit, proof: [] }, secRing.resolveKey)
		expect(verdict.ok).toBe(true)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(true)
		expect(verdict.signer).toBe('payee')
	})

	it('a forged secede(arc) is not authentic — the order-preserving arcRoot preimage really binds', async () => {
		const chit = await signFact(secRing, secLiftRef, { kind: 'secede', signer: 'payee', key: 'routine', arc: ['payee', 'giver'] })
		const result = await chitProofAuthentic(verifier, secLiftRef, { chit: forge(chit), proof: [] }, secRing.resolveKey)
		expect(result).toEqual({ authentic: false, reason: 'forged:secede by payee', signer: 'payee' })
	})

	it('a secede(arc) signed by a non-member of its arc is authentic but insufficient (by: arc admits only arc members)', async () => {
		// The giver's signature over the fact genuinely verifies (authentic), but `by: arc(a, b)` admits
		// only the arc's own members, and the giver named an arc of just the payee — the gates stay independent.
		const chit = await signFact(secRing, secLiftRef, { kind: 'secede', signer: 'giver', key: 'routine', arc: ['payee'] })
		const verdict = await chitVerdict(verifier, secLiftRef, secCtx, { chit, proof: [] }, secRing.resolveKey)
		expect(verdict.authentic).toBe(true)
		expect(verdict.sufficient).toBe(false)
		expect(verdict.reason.code).toBe('insufficient')
		expect(verdict.signer).toBe('giver')
	})
})

/* ── sufficiency degrades malformed input to false, never a throw ──────────────────────── */

describe('chitProofSufficient — malformed input degrades to false, never a throw', () => {
	it('a chit of an undeclared kind is insufficient', () => {
		const chit: SignedFact = { kind: 'bogus', signer: 'giver', key: 'routine', tally: 't0' }
		expect(chitProofSufficient(pdCtx, chit, [])).toBe(false)
	})

	it('a proof fact bound to an unknown tally does not throw', () => {
		const chit: SignedFact = { kind: 'reverse', signer: 'giver', key: 'routine', tally: 't0' }
		const stray: SignedFact = { kind: 'vote.commit', signer: 'payee', key: 'routine', tally: 'does-not-exist' }
		expect(() => chitProofSufficient(pdCtx, chit, [stray])).not.toThrow()
		expect(chitProofSufficient(pdCtx, chit, [stray])).toBe(false)
	})
})
