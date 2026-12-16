import { mergeFacts, type SignedFact } from '../ruleset/facts.js'
import type { LiftRef, ProofFact } from '../ruleset/chit-proof.js'
import { MemorySettlementStore, mergeProofFacts, sameProofFactSets } from './store.js'

/**
 * The merge algebra the settlement node's convergence rests on: `mergeProofFacts` must be
 * commutative, associative and idempotent (two nodes exchanging deliveries in any interleaving end
 * with byte-identical arrays), and must agree with `mergeFacts` on the `SignedFact` projection (the
 * evaluator reads the projection, so the two merges may never disagree about which fact survives a
 * collision). Byte identity is asserted via `JSON.stringify` — the strongest form of "same array".
 */

const pf = (fact: SignedFact, sig: string, signerKey?: string): ProofFact =>
	signerKey === undefined ? { fact, sig } : { fact, sig, signerKey }

const promiseA = pf({ kind: 'promise', signer: 'alice', key: 'routine' }, 'sigA')
const promiseB = pf({ kind: 'promise', signer: 'bob', key: 'routine' }, 'sigB')
const voteB = pf({ kind: 'vote.commit', signer: 'bob', key: 'routine' }, 'sigBVote')
const releaseHighB = pf({ kind: 'release', signer: 'bob', key: 'high', tally: 'n0' }, 'sigBRel', 'bobHigh')
/** Same identity + key class as releaseHighB under a routine key: a DISTINCT set member (key in the dedupe key). */
const releaseRoutineB = pf({ kind: 'release', signer: 'bob', key: 'routine', tally: 'n0' }, 'sigBRelR')

const all = [promiseA, promiseB, voteB, releaseHighB, releaseRoutineB]
const json = (facts: readonly ProofFact[]): string => JSON.stringify(facts)

describe('mergeProofFacts — the convergence algebra', () => {
	it('is commutative: a∪b and b∪a are byte-identical', () => {
		const ab = mergeProofFacts([promiseA, voteB], [promiseB, releaseHighB])
		const ba = mergeProofFacts([promiseB, releaseHighB], [promiseA, voteB])
		expect(json(ab)).toBe(json(ba))
		expect(ab).toHaveLength(4)
	})

	it('is associative and order-insensitive across permuted interleavings', () => {
		const left = mergeProofFacts(mergeProofFacts([promiseA], [voteB, releaseRoutineB]), [promiseB, releaseHighB])
		const right = mergeProofFacts([releaseHighB, promiseB], mergeProofFacts([releaseRoutineB], [voteB, promiseA]))
		expect(json(left)).toBe(json(right))
		expect(left).toHaveLength(all.length)
	})

	it('is idempotent: re-merging a merged set changes nothing', () => {
		const merged = mergeProofFacts(all, [])
		expect(json(mergeProofFacts(merged, merged))).toBe(json(merged))
		expect(json(mergeProofFacts(merged, [promiseA]))).toBe(json(merged))
	})

	it('keeps both key-class signings of one statement (key is part of the dedupe key)', () => {
		const merged = mergeProofFacts([releaseHighB], [releaseRoutineB])
		expect(merged).toHaveLength(2)
	})

	it('keeps both high-key carriers when one signer names two DIFFERENT high keys (equivocation stays visible)', () => {
		// `highKey` is part of factId: a member naming two different high keys is two identities, so
		// neither can silently shadow the other — a resolver must still be able to see the conflict.
		const carrierOne = pf({ kind: 'high-key', signer: 'bob', key: 'routine', highKey: 'hk-one' }, 'sigOne')
		const carrierTwo = pf({ kind: 'high-key', signer: 'bob', key: 'routine', highKey: 'hk-two' }, 'sigTwo')
		expect(mergeProofFacts([carrierOne], [carrierTwo])).toHaveLength(2)
	})

	it('de-dupes two high-key carriers naming the SAME high key (one identity)', () => {
		const once = pf({ kind: 'high-key', signer: 'bob', key: 'routine', highKey: 'hk-one' }, 'sigA')
		const again = pf({ kind: 'high-key', signer: 'bob', key: 'routine', highKey: 'hk-one' }, 'sigA')
		expect(mergeProofFacts([once], [again])).toHaveLength(1)
	})

	it('agrees with mergeFacts on the SignedFact projection', () => {
		const a = [promiseA, releaseHighB, voteB]
		const b = [promiseB, releaseRoutineB, promiseA]
		const projected = mergeProofFacts(a, b).map((entry) => entry.fact)
		const direct = mergeFacts(a.map((entry) => entry.fact), b.map((entry) => entry.fact))
		expect(JSON.stringify(projected)).toBe(JSON.stringify(direct))
	})

	it('resolves a residual collision deterministically: least tuple wins in both orders', () => {
		// Same factId + key class, different information-only `names` and different sig bytes: one
		// identity, two encodings. Whichever side arrives first, the SAME entry must survive.
		const plain = pf({ kind: 'link', signer: 'carol', key: 'routine', tally: 'n0', slot: 2 }, 'zzzSig')
		const named = pf({ kind: 'link', signer: 'carol', key: 'routine', tally: 'n0', slot: 2, names: 'Carol Co.' }, 'aaaSig')
		const oneWay = mergeProofFacts([plain], [named])
		const otherWay = mergeProofFacts([named], [plain])
		expect(oneWay).toHaveLength(1)
		expect(json(oneWay)).toBe(json(otherWay))
		// canonicalFactJson(plain) has `null` where named has `"Carol Co."`; JSON `"C` < `n` of null,
		// so the NAMED encoding is the lexicographically least tuple and must win deterministically.
		expect(oneWay[0].fact.names).toBe('Carol Co.')
	})

	it('resolves a same-encoding different-signature collision deterministically', () => {
		const sigX = pf({ kind: 'promise', signer: 'dave', key: 'routine' }, 'xxx')
		const sigY = pf({ kind: 'promise', signer: 'dave', key: 'routine' }, 'yyy')
		const oneWay = mergeProofFacts([sigX], [sigY])
		const otherWay = mergeProofFacts([sigY], [sigX])
		expect(oneWay).toHaveLength(1)
		expect(json(oneWay)).toBe(json(otherWay))
		expect(oneWay[0].sig).toBe('xxx') // the least (canonicalJson, sig, signerKey) tuple
	})
})

describe('sameProofFactSets — the push skip test', () => {
	it('is true exactly for equal normalized arrays', () => {
		const merged = mergeProofFacts([promiseA, voteB], [])
		expect(sameProofFactSets(merged, mergeProofFacts([voteB, promiseA], []))).toBe(true)
		expect(sameProofFactSets(merged, mergeProofFacts([promiseA], []))).toBe(false)
		expect(sameProofFactSets([], [])).toBe(true)
	})
})

describe('MemorySettlementStore — per-(transaction, tally) release flags', () => {
	it('setReleased is first-writer-wins and isReleased reflects it', async () => {
		const store = new MemorySettlementStore()
		expect(await store.isReleased('tx', 'n0')).toBe(false)
		await store.setReleased('tx', 'n0', 'moves')
		expect(await store.isReleased('tx', 'n0')).toBe(true)
		expect(await store.getReleaseDecision('tx', 'n0')).toBe('moves')
		// A later (contradicting) write must never flip what the node already acted on.
		await store.setReleased('tx', 'n0', 'void')
		expect(await store.getReleaseDecision('tx', 'n0')).toBe('moves')
	})

	it('tallies on one transaction release independently', async () => {
		const store = new MemorySettlementStore()
		await store.setReleased('tx', 'n0', 'moves')
		await store.setReleased('tx', 'n1', 'void')
		expect(await store.getReleaseDecision('tx', 'n0')).toBe('moves')
		expect(await store.getReleaseDecision('tx', 'n1')).toBe('void')
		expect(await store.isReleased('tx', 'n2')).toBe(false)
		expect(await store.getReleaseDecision('tx', 'n2')).toBeUndefined()
		// And a different transaction's same-named tally is untouched.
		expect(await store.isReleased('tx2', 'n0')).toBe(false)
	})

	it('facts and peer deliveries round-trip per transaction', async () => {
		const store = new MemorySettlementStore()
		expect(await store.getFacts('tx')).toEqual([])
		const merged = mergeProofFacts([promiseA], [])
		await store.saveFacts('tx', merged)
		expect(await store.getFacts('tx')).toBe(merged)
		expect(await store.getPeerDelivery('tx', 'peer')).toBeUndefined()
	})
})

describe('MemorySettlementStore — listLifts (the resume enumeration)', () => {
	const liftRefFor = (transactionCode: string): LiftRef => ({
		transactionCode,
		sessionCode: `sc-${transactionCode}`,
		topology: { members: [], links: {} },
		method: { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 },
		ruleSet: 'bafyRuleSet',
		ruleSetValues: {},
		linksRoot: '',
	})

	it('returns [] when no lift core is saved', async () => {
		const store = new MemorySettlementStore()
		expect(await store.listLifts()).toEqual([])
	})

	it('returns every saved lift code — presence of a core, never its state, is the key', async () => {
		const store = new MemorySettlementStore()
		await store.saveLiftRef(liftRefFor('tx-a'))
		await store.saveLiftRef(liftRefFor('tx-b'))
		expect([...(await store.listLifts())].sort()).toEqual(['tx-a', 'tx-b'])
	})

	it('still lists a lift the node has fully settled (the store does NOT filter finished)', async () => {
		const store = new MemorySettlementStore()
		await store.saveLiftRef(liftRefFor('tx-done'))
		// Mark its one tally released — "settled" from the node's view; the store lists it regardless.
		await store.setReleased('tx-done', 'n0', 'moves')
		expect(await store.listLifts()).toEqual(['tx-done'])
	})
})
