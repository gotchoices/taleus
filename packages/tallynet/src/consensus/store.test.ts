import { canonicalEncode, digest, type DigestValue } from '../digest.js'
import { DEFAULT_CONSENSUS_METHOD } from '../discovery/types.js'
import { MemoryTrxStore } from './store.js'
import type { Signature, TrxRecord } from './types.js'

type TTerms = string
type TPayload = unknown

/**
 * A fully-populated record exercising every field, including a commit carrying an opaque (but
 * encodable) `attachment` — the per-edge voter signatures ride there in production. Everything here
 * must be JSON- and DAG-CBOR-round-trippable, like the discovery store's `StoredContext`.
 */
function sampleRecord(): TrxRecord<TTerms, TPayload> {
	return {
		transactionCode: 'tx-1',
		sessionCode: 'sc-1',
		payload: { amount: '100', memo: 'lunch' },
		topology: {
			members: [
				{ types: ['P'], address: { key: 'alice' } },
				{ types: ['P', 'V'], address: { key: 'bob' }, dependsOn: [{ key: 'carol' }] },
			],
			links: {
				nA: { source: 'alice', target: 'bob', intents: { lift: 'termsAB' } },
			},
		},
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: 'bafyRuleSetCID',
		ruleSetValues: { expiry: 30_000 },
		linksRoot: '',
		promises: [
			{ type: 'P', address: 'alice', value: 'sigAliceP' },
			{ type: 'P', address: 'bob', value: 'sigBobP' },
		],
		commits: [
			{ type: 'C', address: 'bob', value: 'sigBobC', attachment: { edgeSignatures: { lift1: 'edgeSigBob' } } },
		],
	}
}

describe('TrxRecord serialisability', () => {
	it('round-trips through JSON.stringify / parse unchanged', () => {
		const record = sampleRecord()
		const roundTripped = JSON.parse(JSON.stringify(record)) as TrxRecord<TTerms, TPayload>
		expect(roundTripped).toEqual(record)
	})

	it('round-trips through DAG-CBOR canonicalEncode (no function, promise, or class instance)', () => {
		const record = sampleRecord()
		expect(() => canonicalEncode(record as unknown as DigestValue)).not.toThrow()
		expect(digest(record as unknown as DigestValue).length).toBe(32)
	})

	it('is stable under DAG-CBOR regardless of property insertion order', () => {
		const a = sampleRecord()
		const b = sampleRecord()
		b.payload = { memo: 'lunch', amount: '100' }
		expect(digest(a as unknown as DigestValue)).toEqual(digest(b as unknown as DigestValue))
	})
})

describe('MemoryTrxStore', () => {
	it('round-trips the current record', async () => {
		const store = new MemoryTrxStore<TTerms, TPayload>()
		const record = sampleRecord()
		expect(await store.getRecord('tx-1')).toBeUndefined()
		await store.saveRecord(record)
		expect(await store.getRecord('tx-1')).toBe(record)
	})

	it('keeps a separate last-pushed copy per peer address, keyed by transaction', async () => {
		const store = new MemoryTrxStore<TTerms, TPayload>()
		const toAlice = sampleRecord()
		const toBob = { ...sampleRecord(), sessionCode: 'sc-other' }
		await store.savePeerRecord('tx-1', 'alice', toAlice)
		await store.savePeerRecord('tx-1', 'bob', toBob)

		expect(await store.getPeerRecord('tx-1', 'alice')).toBe(toAlice)
		expect(await store.getPeerRecord('tx-1', 'bob')).toBe(toBob)
		// A peer copy for a different transaction is independent.
		expect(await store.getPeerRecord('tx-2', 'alice')).toBeUndefined()
	})

	it('is the release-once flag, records the decision, idempotent and per transaction', async () => {
		const store = new MemoryTrxStore<TTerms, TPayload>()
		expect(await store.isReleased('tx-1')).toBe(false)
		expect(await store.getReleaseDecision('tx-1')).toBeUndefined()
		await store.setReleased('tx-1', true)
		expect(await store.isReleased('tx-1')).toBe(true)
		expect(await store.getReleaseDecision('tx-1')).toBe('commit') // the decision is recorded
		// Idempotent + first-writer-wins: a later opposite release never overwrites the recorded decision.
		await store.setReleased('tx-1', false)
		expect(await store.getReleaseDecision('tx-1')).toBe('commit')
		// A void release on a different transaction records 'void'.
		await store.setReleased('tx-2', false)
		expect(await store.getReleaseDecision('tx-2')).toBe('void')
		// A never-released transaction is unaffected.
		expect(await store.isReleased('tx-3')).toBe(false)
	})
})

describe('MemoryTrxStore — equivocation proof faces (per-signer cap)', () => {
	/** A signed face kept as equivocation proof: same signer (`address`), distinct `(type, value)` ⇒ a distinct face. */
	function face(address: string, type: Signature['type'], value: string): Signature {
		return { type, address, value }
	}

	it('a lowered maxProofFacesPerSigner caps retained faces earlier: the overflow face is dropped', async () => {
		// Two distinct faces from one signer, but the store is built with a cap of 1 — so the second is dropped,
		// proving saveProof reads this.maxProofFacesPerSigner, not the MAX_PROOF_FACES_PER_SIGNER constant.
		const store = new MemoryTrxStore<TTerms, TPayload>({ maxProofFacesPerSigner: 1 })
		await store.saveProof('tx-1', face('bob', 'C', 'sigBobC'))
		await store.saveProof('tx-1', face('bob', 'NC', 'sigBobNC')) // a distinct face, but over the lowered cap
		expect(await store.getProof('tx-1', 'bob')).toHaveLength(1) // only the first retained
	})

	it('the default store retains both distinct faces (default cap unchanged)', async () => {
		// The same two faces against a default-cap store: both kept — the honest two-face-per-phase maximum.
		const store = new MemoryTrxStore<TTerms, TPayload>()
		await store.saveProof('tx-1', face('bob', 'C', 'sigBobC'))
		await store.saveProof('tx-1', face('bob', 'NC', 'sigBobNC'))
		expect(await store.getProof('tx-1', 'bob')).toHaveLength(2)
	})
})
