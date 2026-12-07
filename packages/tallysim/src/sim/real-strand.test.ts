/**
 * Unit tests for {@link RealStrand} — the real entity's schema-emulating shared tally record. The strand's
 * finalize/void gates verify REAL voter evidence, so each test drives a REAL tallynet consensus run over an
 * {@link InMemoryNetwork} + {@link VirtualClock} to produce the settled {@link VoterEvidence} the strand checks
 * (the same pattern `taleus-core`'s `deadbeat.test.ts` uses — the harness's own evidence builder lives in a
 * build-excluded, non-exported test module, so we mint evidence through the protocol instead of importing it).
 *
 * A linear A—B—C lift (A and C are the voters AND the contact points) settles two tally edges: `ab` (issuer
 * `F`, +units) and `bc` (issuer `S`, −units), covering both signed-delta directions. A fully-cooperative run
 * yields a 2/2 COMMIT record; a run where both voters refuse to commit (`shouldCommit: () => false`) yields a
 * 2/2 VOID record. Both records are minted once in `beforeAll` and reused (they are immutable); each test makes
 * its own fresh strands so pledge state never leaks between cases.
 */

import {
	buildPledgeRow,
	encodeQueryTerms,
	generateKeyPair,
	publicKeyText,
	sign,
	verify,
	type EdgeSigner,
	type OwnedEdge,
	type PledgeRow,
	type RecordEdge,
	type TrxPayload,
	type VoterEvidence,
	type WireTerms,
} from 'taleus-core'
import { generate, makeNonce, MemberTypes, type Signer, type TrxParticipantResource, type Verifier } from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type LiftMemberSpec, type NetworkGraph } from 'tallynet/testing'

import { RealStrand } from './real-strand.js'

const DATE = '2026-07-13'
const EXPIRY = '2026-07-20'
const PART = MemberTypes.participant
const VOTER = MemberTypes.voter

/** The L-intent wire terms every graph edge carries (consensus never reads them). */
const WIRE: WireTerms = encodeQueryTerms('CHIP', 1, 100n)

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

/** Per-name consensus signer factory: one generated ed25519 identity per node, cached so `memberKey` is stable. */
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

/**
 * A fresh independent pledge signer. A pledge's own issuer signature is NEVER re-verified by the strand's
 * finalize/void (only the voter commits are), so an unrelated key per pledge is fine (mirrors
 * `deadbeat.test.ts`'s `identity().signer`, which taleus-core does not export).
 */
function edgeSigner(): EdgeSigner {
	const kp = generateKeyPair()
	return { signerKey: publicKeyText(kp.publicKey), sign: (digest) => sign(kp.secretKey, digest) }
}

/** An issuer-signed pledge row for an owned edge on `strand`, built via taleus-core's `buildPledgeRow`. */
function pledgeRow(liftId: string, issuer: 'S' | 'F', units: bigint, strand: RealStrand): PledgeRow {
	const owned: OwnedEdge = { liftId, linkId: strand.linkId, strand, issuer, units, date: DATE, expiry: EXPIRY }
	return buildPledgeRow(owned, edgeSigner())
}

/** Build one record edge: its nonce is `makeNonce(sessionCode, linkId)` — the same nonce `edgeInRecord` recomputes. */
function recordEdgeFor(liftId: string, linkId: string, issuer: 'S' | 'F', units: bigint, sessionCode: string): RecordEdge {
	return {
		liftId,
		nonce: makeNonce(sessionCode, linkId),
		issuer,
		units: units.toString(),
		date: DATE,
		expiry: EXPIRY,
		salt: makeNonce(sessionCode, `salt:${linkId}`),
	}
}

/**
 * Drive a REAL linear A—B—C lift to a settled record. `votesCommit` → both voters sign `C` (a 2/2 commit);
 * otherwise both refuse (`shouldCommit: () => false`) for a 2/2 void. Returns the served record (the voter
 * evidence) and its session code. Throws if the run does not reach the expected terminal outcome.
 */
async function runLift(votesCommit: boolean, seed: number): Promise<{ served: VoterEvidence; sessionCode: string }> {
	const graph: NetworkGraph<WireTerms> = {
		nodes: ['A', 'B', 'C'],
		links: [
			{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
			{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
		],
	}
	const refuseCommit = (_name: string): TrxParticipantResource<WireTerms, TrxPayload> => ({
		promise: () => {},
		release: () => {},
		shouldCommit: () => false,
	})
	const net = new InMemoryNetwork<WireTerms, TrxPayload>({
		graph,
		clock: new VirtualClock(),
		baseSeed: 1,
		invertTerms: (t) => t,
		signerFor: signerFactory(),
		verifier: VERIFIER,
		...(votesCommit ? {} : { resourceFor: refuseCommit }),
	})

	const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(seed) })
	const recordEdges: RecordEdge[] = [
		recordEdgeFor('L_AB', 'ab', 'F', 300n, sessionCode),
		recordEdgeFor('L_BC', 'bc', 'S', 500n, sessionCode),
	]
	const members: LiftMemberSpec[] = [
		{ name: 'A', roles: [PART, VOTER], physical: true },
		{ name: 'B', roles: [PART] },
		{ name: 'C', roles: [PART, VOTER], physical: true },
	]
	const { record } = net.buildLift({ members, route: ['A', 'B', 'C'], payload: { edges: recordEdges }, sessionCode })
	const tx = record.transactionCode

	await net.consensusNode('A').start(record)
	await net.clock.runUntilIdle()

	const want = votesCommit ? 'commit' : 'void'
	const outcome = await net.consensusNode('A').outcome(tx)
	if (outcome !== want) {
		throw new Error(`runLift: expected ${want} but the lift settled ${outcome}`)
	}
	const served = await net.consensusNode('A').serveRecord(tx)
	if (!served) {
		throw new Error('runLift: node A served no record')
	}
	return { served, sessionCode }
}

describe('RealStrand', () => {
	let committed: VoterEvidence
	let voided: VoterEvidence

	beforeAll(async () => {
		committed = (await runLift(true, 7)).served
		voided = (await runLift(false, 11)).served
	})

	it('reserves an open pledge, then finalize moves the settled balance by the signed +delta (issuer F)', async () => {
		const strand = new RealStrand('cid-ab', 'ab', 0n, true) // retainLedger: this test inspects the rows
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		// Open pledge: reserved reflects it, settled does not move until finalize.
		expect(strand.reservedBalance()).toBe(300n)
		expect(strand.settledBalance()).toBe(0n)

		await strand.finalize('L_AB', committed)
		expect(strand.settledBalance()).toBe(300n)
		expect(strand.finalizedLedger).toEqual([{ liftId: 'L_AB', delta: 300n, balance: 300n }])
		expect(strand.ledgerLength()).toBe(1)
	})

	it('finalize moves the settled balance by the signed −delta (issuer S)', async () => {
		const strand = new RealStrand('cid-bc', 'bc', 0n, true)
		await strand.pledge(pledgeRow('L_BC', 'S', 500n, strand))
		await strand.finalize('L_BC', committed)
		expect(strand.settledBalance()).toBe(-500n)
		expect(strand.finalizedLedger).toHaveLength(1)
	})

	it('void after pledge sets voided and leaves the settled balance unchanged', async () => {
		const strand = new RealStrand('cid-ab', 'ab', 0n, true)
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.void('L_AB', voided)
		expect(await strand.status('L_AB')).toEqual({ pledged: true, finalized: false, voided: true })
		expect(strand.settledBalance()).toBe(0n)
		expect(strand.finalizedLedger).toHaveLength(0)
		expect(strand.ledgerLength()).toBe(0)
	})

	it('retains no ledger rows by default, yet ledgerLength still counts finalizes and chits', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.finalize('L_AB', committed)
		strand.chit('chit:0:1', -50n)
		// No per-row history (the long trading run's retention policy)…
		expect(strand.finalizedLedger).toBeUndefined()
		// …but the count — the chit-ref sequence — and the balance arithmetic are exactly as with retention.
		expect(strand.ledgerLength()).toBe(2)
		expect(strand.settledBalance()).toBe(250n)
	})

	it('pruneSettled drops a finalized pledge (settled balance kept, status reports un-pledged)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.finalize('L_AB', committed)
		strand.pruneSettled('L_AB')
		expect(await strand.status('L_AB')).toEqual({ pledged: false, finalized: false, voided: false })
		expect(strand.settledBalance()).toBe(300n) // the settled sum is independent of the pruned row
		expect(strand.reservedBalance()).toBe(300n)
	})

	it('pruneSettled drops a voided pledge and never an OPEN one (reservedBalance stays correct)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		// The voided pledge must match the voided record's edge (liftId L_AB, issuer F, 300n on link ab) —
		// `void` verifies edge-in-record; the open pledge is never gated, so any distinct liftId works.
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.void('L_AB', voided)
		await strand.pledge(pledgeRow('L_OPEN', 'F', 40n, strand))

		strand.pruneSettled('L_AB') // settled (voided) → dropped
		strand.pruneSettled('L_OPEN') // open → kept (it is what reservedBalance sums)
		strand.pruneSettled('L_UNKNOWN') // unknown → no-op

		expect(await strand.status('L_AB')).toEqual({ pledged: false, finalized: false, voided: false })
		expect(await strand.status('L_OPEN')).toEqual({ pledged: true, finalized: false, voided: false })
		expect(strand.reservedBalance()).toBe(40n)
	})

	it('status reports pledged → finalized through the lifecycle', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		expect(await strand.status('L_AB')).toEqual({ pledged: false, finalized: false, voided: false })
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		expect(await strand.status('L_AB')).toEqual({ pledged: true, finalized: false, voided: false })
		await strand.finalize('L_AB', committed)
		expect(await strand.status('L_AB')).toEqual({ pledged: true, finalized: true, voided: false })
	})

	it('rejects a second pledge of the same liftId (PendingLift PK collision)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await expect(strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))).rejects.toThrow(/PK collision/)
	})

	it('rejects a second finalize of the same liftId (single-finalize)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.finalize('L_AB', committed)
		await expect(strand.finalize('L_AB', committed)).rejects.toThrow(/already finalized/)
	})

	it('rejects finalize after void', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.void('L_AB', voided)
		await expect(strand.finalize('L_AB', committed)).rejects.toThrow(/already voided/)
	})

	it('rejects void after finalize', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await strand.finalize('L_AB', committed)
		await expect(strand.void('L_AB', committed)).rejects.toThrow(/already finalized/)
	})

	it('rejects finalize with no pledge on the strand', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await expect(strand.finalize('L_AB', committed)).rejects.toThrow(/no PendingLift/)
	})

	it('rejects finalize when the evidence carries no commit majority (a void-only record)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await expect(strand.finalize('L_AB', voided)).rejects.toThrow(/commit majority does not verify/)
	})

	it('rejects void when the evidence carries no void majority (a commit record)', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		await expect(strand.void('L_AB', committed)).rejects.toThrow(/void majority does not verify/)
	})

	it('rejects finalize when this edge is not a leg of the voter-signed record (check b)', async () => {
		// linkId 'zz' is in no record edge, so its recomputed nonce is absent from the voter-signed topology.
		const strand = new RealStrand('cid-zz', 'zz')
		await strand.pledge(pledgeRow('L_ZZ', 'F', 100n, strand))
		await expect(strand.finalize('L_ZZ', committed)).rejects.toThrow(/edge not in the voter-signed record/)
	})

	it('settles within microtasks only — awaiting a mutator never advances a macrotask', async () => {
		const strand = new RealStrand('cid-ab', 'ab')
		await strand.pledge(pledgeRow('L_AB', 'F', 300n, strand))
		let macrotaskRan = false
		const timer = setTimeout(() => {
			macrotaskRan = true
		}, 0)
		await strand.finalize('L_AB', committed)
		expect(macrotaskRan).toBe(false)
		clearTimeout(timer)
	})
})
