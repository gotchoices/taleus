/**
 * Tests for the **dispute file** (src/lift/dispute.ts): the per-lift signed evidence a user keeps to
 * prove, in a dispute, what happened (docs/design.md principle 5 — *Containment*). Three layers:
 *
 *   1. UNIT — hand-built {@link VoterEvidence} (`buildVoterEvidence`) + a stub {@link DisputeProofSource}:
 *      completeness/round-trip (store → read → re-verify), an equivocation-captured case (both faces
 *      retained + verifying over their preimages), a clean-lift case, and a void-outcome round-trip.
 *   2. WIRING — the recorder populates the store at the resolve path (`LiftParticipant.ingest`,
 *      `LiftCommit.commit`) without changing settlement, and a relayed-past record is not kept.
 *   3. INTEGRATION — a REAL tallynet {@link ConsensusNode} (over the `tallynet/testing` harness) drives a
 *      lift to commit; the node itself is the proof source, and the stored dispute file re-verifies.
 *
 * Crypto note (as in consensus-adapter.test.ts): the harness `Signer`/`Verifier` are built from
 * taleus-core's own ed25519 crypto (`../crypto`) — the same curve + default sha256 hasher tallynet signs
 * the record digest with — so `verifyVoterMajority` reproduces the exact signed bytes the node produced.
 */

import { makeNonce, MemberTypes, nobleHasher, recordDigest, type Signature, type Signer, type Verifier } from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign, verify } from '../crypto/index.js'
import { LiftJournalOriginatorState } from './agent.js'
import {
	LiftCommit,
	LiftParticipant,
	pledgeEdge,
	verifyVoterMajority,
	type LiftRecord,
	type OwnedEdge,
	type RecordEdge,
	type VoterEvidence,
} from './commit.js'
import { defaultLiftContractPolicy } from './contract-policy.js'
import { fromText, toText } from './digest.js'
import {
	buildDisputeEvidence,
	DisputeRecorder,
	InMemoryDisputeStore,
	recordDisputeSafely,
	type DisputeProofSource,
} from './dispute.js'
import { encodeQueryTerms, type WireTerms } from './lift-wire-terms.js'
import type { LiftPlan } from './terms.js'
import {
	buildVoterEvidence,
	identity,
	InMemoryLiftJournalStore,
	InMemoryTally,
	ScriptedConsensusEngine,
	voter,
	type EdgeInput,
	type Voter,
} from './test-harness.js'

const DATE = '2026-07-13'
const EXPIRY = '2026-07-20'
const SESSION = 's1'
const TX = 'tx-dispute'
const ANCHOR = 'anchor-key'
const noop = (): void => {}
const POLICY = defaultLiftContractPolicy()

/** One fixed owned edge, shared by the unit + wiring tests. */
const EDGE: EdgeInput = { liftId: 'L1', linkId: 'lk-1', issuer: 'F', units: 300n, date: DATE, expiry: EXPIRY }

/** A monotonic string clock for deterministic journal timestamps. */
function monoClock(): () => string {
	let t = 0
	return () => `t${t++}`
}

/** A clean proof source: no equivocator, no contradiction (what a normal lift's node reports). */
const CLEAN_SOURCE: DisputeProofSource = {
	equivocators: () => Promise.resolve([]),
	equivocationProof: () => Promise.resolve([]),
	contradicts: () => Promise.resolve(false),
}

/** A stub proof source scripted with a fixed equivocator→faces map + a contradiction flag. */
function stubSource(proofs: Map<string, Signature[]>, contradicted: boolean): DisputeProofSource {
	return {
		equivocators: () => Promise.resolve([...proofs.keys()]),
		equivocationProof: (_tx, signerKey) => Promise.resolve(proofs.get(signerKey) ?? []),
		contradicts: () => Promise.resolve(contradicted),
	}
}

/** Every signature in `ev.commits` a single voter cast (both faces when it equivocated). */
function facesOf(ev: VoterEvidence, key: string): Signature[] {
	return ev.commits.filter((c) => c.address === key)
}

/** Verify one retained face over the preimage its type binds (a `C` over the promise-bound digest, an `NC` over the core). */
function faceVerifies(ev: VoterEvidence, face: Signature): boolean {
	const preimage = face.type === 'C' ? recordDigest('C', ev, ev.promises, nobleHasher) : recordDigest('NC', ev, undefined, nobleHasher)
	return verify(fromText(face.address), preimage, fromText(face.value))
}

/** Whether every `C` vote in the record verifies over the record digest (the dispute-file re-verify the ticket asks for). */
function everyCommitVerifies(ev: VoterEvidence): boolean {
	const cPreimage = recordDigest('C', ev, ev.promises, nobleHasher)
	const ncPreimage = recordDigest('NC', ev, undefined, nobleHasher)
	return ev.commits.every((c) => verify(fromText(c.address), c.type === 'C' ? cPreimage : ncPreimage, fromText(c.value)))
}

/** Hand-build settled evidence over the single `EDGE` for `voters` casting `votes`. */
function evidence(voters: Voter[], votes: { voter: Voter; face: 'C' | 'NC' }[]): VoterEvidence {
	return buildVoterEvidence({ sessionCode: SESSION, transactionCode: TX, edges: [EDGE], voters, votes })
}

/**
 * A forged / `C`-relayed record: every vote is re-signed by a fresh WRONG key, so the signature is
 * well-formed but `verifyVoterMajority` rejects it (the voter address no longer matches the signer). A new
 * object — the source evidence is left intact.
 */
function forgeCommits(ev: VoterEvidence): VoterEvidence {
	const wrong = generateKeyPair()
	const cPre = recordDigest('C', ev, ev.promises, nobleHasher)
	const ncPre = recordDigest('NC', ev, undefined, nobleHasher)
	return {
		...ev,
		commits: ev.commits.map((c) => ({ ...c, value: toText(sign(wrong.secretKey, c.type === 'C' ? cPre : ncPre)) })),
	}
}

describe('dispute file — unit (hand-built evidence + stub proof source)', () => {
	it('completeness/round-trip: store → read → re-verify the commit majority and every vote', async () => {
		const voters = [voter(), voter()]
		const ev = evidence(voters, voters.map((v) => ({ voter: v, face: 'C' as const })))
		const store = new InMemoryDisputeStore()

		await new DisputeRecorder(store, CLEAN_SOURCE).record(ev)
		const read = await store.get(TX)

		expect(read).toBeDefined()
		expect(read!.transactionCode).toBe(TX)
		// The read-back record independently re-verifies the same decision…
		expect(verifyVoterMajority(read!.record, 'commit')).toBe(true)
		// …and every surfaced vote verifies over the record digest.
		expect(read!.commits).toHaveLength(2)
		expect(everyCommitVerifies(read!.record)).toBe(true)
		// promises/commits are surfaced from the record for readers.
		expect(read!.promises).toEqual(ev.promises)
		expect(read!.commits).toEqual(ev.commits)
	})

	it('equivocation captured: both faces retained, both verify over their preimages, flags reflect it', async () => {
		const [v0, v1, veq] = [voter(), voter(), voter()]
		// veq signs BOTH faces (an equivocator); the record also carries a clean C from v0 and v1.
		const ev = evidence([v0, v1, veq], [
			{ voter: v0, face: 'C' },
			{ voter: v1, face: 'C' },
			{ voter: veq, face: 'C' },
			{ voter: veq, face: 'NC' },
		])
		const proofs = new Map<string, Signature[]>([[veq.key, facesOf(ev, veq.key)]])
		const store = new InMemoryDisputeStore()

		await new DisputeRecorder(store, stubSource(proofs, true)).record(ev)
		const read = await store.get(TX)

		expect(read!.equivocationProofs.map((p) => p.signerKey)).toEqual([veq.key])
		const faces = read!.equivocationProofs[0].faces
		expect(faces).toHaveLength(2) // both faces kept
		expect(faces.map((f) => f.type).sort()).toEqual(['C', 'NC'])
		// Each face verifies over the preimage its type binds — the proof a voter spoke out of both sides.
		for (const face of faces) {
			expect(faceVerifies(read!.record, face)).toBe(true)
		}
		expect(read!.contradicted).toBe(true)
	})

	it('clean lift: empty equivocation proofs, no contradiction, still re-verifies the commit majority', async () => {
		const voters = [voter(), voter()]
		const ev = evidence(voters, voters.map((v) => ({ voter: v, face: 'C' as const })))

		const built = await buildDisputeEvidence(ev, CLEAN_SOURCE)

		expect(built.equivocationProofs).toEqual([])
		expect(built.contradicted).toBe(false)
		expect(verifyVoterMajority(built.record, 'commit')).toBe(true)
	})

	it('void outcome: the dispute file re-verifies the void majority', async () => {
		const voters = [voter(), voter()]
		const ev = evidence(voters, voters.map((v) => ({ voter: v, face: 'NC' as const })))
		const store = new InMemoryDisputeStore()

		await new DisputeRecorder(store, CLEAN_SOURCE).record(ev)
		const read = await store.get(TX)

		expect(verifyVoterMajority(read!.record, 'void')).toBe(true)
		expect(verifyVoterMajority(read!.record, 'commit')).toBe(false)
	})

	it('a snapshot copies the promise/commit arrays (a later record mutation cannot bleed in)', async () => {
		const voters = [voter()]
		const ev = evidence(voters, [{ voter: voters[0], face: 'C' }])

		const built = await buildDisputeEvidence(ev, CLEAN_SOURCE)
		expect(built.commits).not.toBe(ev.commits) // a distinct array…
		expect(built.commits).toEqual(ev.commits) // …with the same signed material
	})

	it('recordDisputeSafely swallows a throwing proof source — a settled lift is never failed by bookkeeping', async () => {
		const voters = [voter()]
		const ev = evidence(voters, [{ voter: voters[0], face: 'C' }])
		const store = new InMemoryDisputeStore()
		const throwing: DisputeProofSource = {
			equivocators: () => Promise.reject(new Error('proof store down')),
			equivocationProof: () => Promise.resolve([]),
			contradicts: () => Promise.resolve(false),
		}
		const logged: string[] = []

		await expect(
			recordDisputeSafely(new DisputeRecorder(store, throwing), ev, (m) => logged.push(m)),
		).resolves.toBeUndefined()
		expect(await store.get(TX)).toBeUndefined() // nothing stored…
		expect(logged.join(' ')).toContain('dispute file') // …but the failure was logged, not eaten
	})
})

describe('dispute file — wiring into the resolve path', () => {
	/** An owned edge on its own `InMemoryTally`, plus the record edge that names it. */
	function ownedEdge(): { owned: OwnedEdge; recordEdge: RecordEdge; tally: InMemoryTally } {
		const tally = new InMemoryTally('cid-1', EDGE.linkId)
		const owned: OwnedEdge = { liftId: EDGE.liftId, linkId: EDGE.linkId, strand: tally, issuer: EDGE.issuer, units: EDGE.units, date: DATE, expiry: EXPIRY }
		const recordEdge: RecordEdge = { liftId: EDGE.liftId, nonce: makeNonce(SESSION, EDGE.linkId), issuer: EDGE.issuer, units: EDGE.units.toString(), date: DATE, expiry: EXPIRY }
		return { owned, recordEdge, tally }
	}

	it('LiftParticipant.ingest keeps a dispute file for a lift it settles (and still finalizes the strand)', async () => {
		const v = voter()
		const ev = evidence([v], [{ voter: v, face: 'C' }])
		const { owned, recordEdge, tally } = ownedEdge()
		await pledgeEdge(owned, ANCHOR, identity().signer)
		const store = new InMemoryDisputeStore()
		const participant = new LiftParticipant(noop, POLICY, new DisputeRecorder(store, CLEAN_SOURCE))
		participant.register(owned)

		const resolved: LiftRecord = { sessionCode: SESSION, transactionCode: TX, edges: [recordEdge], decision: 'commit', evidence: ev }
		const result = await participant.ingest(resolved)

		expect(result.edges[0].applied).toBe('finalized') // settlement unchanged
		expect(tally.settledBalance()).toBe(300n)
		const kept = await store.get(TX)
		expect(kept).toBeDefined()
		expect(verifyVoterMajority(kept!.record, 'commit')).toBe(true)
	})

	it('LiftParticipant.ingest does NOT keep a dispute file for a record relayed past us (no owned edge)', async () => {
		const v = voter()
		const ev = evidence([v], [{ voter: v, face: 'C' }])
		const { recordEdge } = ownedEdge()
		const store = new InMemoryDisputeStore()
		const participant = new LiftParticipant(noop, POLICY, new DisputeRecorder(store, CLEAN_SOURCE)) // registers nothing

		await participant.ingest({ sessionCode: SESSION, transactionCode: TX, edges: [recordEdge], decision: 'commit', evidence: ev })

		expect(await store.get(TX)).toBeUndefined()
	})

	it('LiftCommit.commit keeps a dispute file for the lift it originates', async () => {
		const id = identity()
		const v = voter()
		const ev = evidence([v], [{ voter: v, face: 'C' }])
		const { owned, recordEdge } = ownedEdge()
		const record: LiftRecord = { sessionCode: SESSION, transactionCode: TX, edges: [recordEdge] }
		const store = new InMemoryDisputeStore()
		const state = new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), monoClock())
		const driver = new LiftCommit({
			engine: new ScriptedConsensusEngine('commit', ev),
			state,
			signer: id.signer,
			dispute: new DisputeRecorder(store, CLEAN_SOURCE),
		})
		const plan: LiftPlan = {
			liftId: 'WL1',
			sessionCode: SESSION,
			kind: 'circular',
			edges: [{ nonce: recordEdge.nonce, denom: 'CHIP', divisor: 1, units: EDGE.units }],
			referee: { key: ANCHOR },
			source: { denom: 'CHIP', divisor: 1, units: 0n, feeRatioPpm: 0 },
		}

		const outcome = await driver.commit(plan, record, [owned])

		expect(outcome.committed).toBe(true) // settlement unchanged
		const kept = await store.get(TX)
		expect(kept).toBeDefined()
		expect(verifyVoterMajority(kept!.record, 'commit')).toBe(true)
	})

	it('LiftParticipant.ingest does NOT keep a dispute file for a forged record whose voter majority fails to verify', async () => {
		const v = voter()
		const forged = forgeCommits(evidence([v], [{ voter: v, face: 'C' }]))
		const { owned, recordEdge, tally } = ownedEdge()
		await pledgeEdge(owned, ANCHOR, identity().signer)
		const store = new InMemoryDisputeStore()
		const participant = new LiftParticipant(noop, POLICY, new DisputeRecorder(store, CLEAN_SOURCE))
		participant.register(owned)

		const result = await participant.ingest({ sessionCode: SESSION, transactionCode: TX, edges: [recordEdge], decision: 'commit', evidence: forged })

		expect(result.edges[0].applied).toBe('skipped-unverified') // the forged majority never settled…
		expect(tally.settledBalance()).toBe(0n)
		expect(await store.get(TX)).toBeUndefined() // …and no dispute file was kept for it
	})

	it('a forged record cannot clobber a genuine dispute file already kept for the same transactionCode', async () => {
		const v = voter()
		const genuine = evidence([v], [{ voter: v, face: 'C' }])
		const forged = forgeCommits(genuine)
		const { owned, recordEdge } = ownedEdge()
		await pledgeEdge(owned, ANCHOR, identity().signer)
		const store = new InMemoryDisputeStore()
		const participant = new LiftParticipant(noop, POLICY, new DisputeRecorder(store, CLEAN_SOURCE))
		participant.register(owned)

		// The genuine record settles and is kept…
		await participant.ingest({ sessionCode: SESSION, transactionCode: TX, edges: [recordEdge], decision: 'commit', evidence: genuine })
		expect((await store.get(TX))!.record).toBe(genuine)

		// …then a forged record for the SAME transaction is ingested and must NOT overwrite it.
		await participant.ingest({ sessionCode: SESSION, transactionCode: TX, edges: [recordEdge], decision: 'commit', evidence: forged })
		const kept = await store.get(TX)
		expect(kept!.record).toBe(genuine) // still the genuine, verifiable record
		expect(verifyVoterMajority(kept!.record, 'commit')).toBe(true)
	})
})

describe('dispute file — integration (real ConsensusNode over tallynet/testing)', () => {
	const PART = MemberTypes.participant
	const VOTER = MemberTypes.voter
	const WIRE: WireTerms = encodeQueryTerms('CHIP', 1, 100n)

	/** A—B—C, two tally links; C the sole voter — the proven shape from consensus-adapter.test.ts. */
	const GRAPH: NetworkGraph<WireTerms> = {
		nodes: ['A', 'B', 'C'],
		links: [
			{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
			{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
		],
	}

	/** A real ed25519 verifier over taleus-core's crypto (a malformed input is `false`, never a throw). */
	const VERIFIER: Verifier = {
		verify: (publicKey, digest, signature) => {
			try {
				return verify(publicKey, digest, signature)
			} catch {
				return false
			}
		},
	}

	/** Per-name signer factory: one generated ed25519 identity per node name. */
	function signerFactory(): (name: string) => Signer {
		const signers = new Map<string, Signer>()
		return (name) => {
			let signer = signers.get(name)
			if (!signer) {
				const kp = generateKeyPair()
				signer = { publicKey: kp.publicKey, sign: (digest) => sign(kp.secretKey, digest) }
				signers.set(name, signer)
			}
			return signer
		}
	}

	it('drives a real node to commit; the node is the proof source; the stored dispute file re-verifies', async () => {
		const net = new InMemoryNetwork<WireTerms, { edges: RecordEdge[] }>({
			graph: GRAPH,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
		})
		const { record, transactionCode } = net.buildLift({
			members: [
				{ name: 'A', roles: [PART] },
				{ name: 'B', roles: [PART] },
				{ name: 'C', roles: [PART, VOTER] },
			],
			route: ['A', 'B', 'C'],
			payload: { edges: [] },
			random: new SeededRandom(7),
		})

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()
		expect(await net.consensusNode('A').outcome(transactionCode)).toBe('commit')

		const served = await net.consensusNode('A').serveRecord(transactionCode)
		expect(served).toBeDefined()
		// The node ITSELF is the DisputeProofSource (its equivocators/equivocationProof/contradicts).
		const built = await buildDisputeEvidence(served as unknown as VoterEvidence, net.consensusNode('A'))

		expect(built.equivocationProofs).toEqual([]) // a clean lift: no equivocation
		expect(built.contradicted).toBe(false)
		expect(verifyVoterMajority(built.record, 'commit')).toBe(true)
		expect(everyCommitVerifies(built.record)).toBe(true)

		// Round-trip through the store: the stored evidence independently re-verifies with no live node.
		const store = new InMemoryDisputeStore()
		await store.put(built)
		const read = await store.get(transactionCode)
		expect(verifyVoterMajority(read!.record, 'commit')).toBe(true)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})
