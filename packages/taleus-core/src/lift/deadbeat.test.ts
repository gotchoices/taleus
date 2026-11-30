/**
 * The deadbeat-finalise acceptance test (docs/design.md § Record availability, principle 3 — "promised
 * means resolvable"). Where `commit.test.ts` drives the carried-pledge path through scripted evidence, this
 * file runs a REAL tallynet {@link ConsensusNode} graph over an {@link InMemoryNetwork} + {@link VirtualClock}
 * with one member **silent after it has promised** (a deadbeat), and proves the headline invariant:
 *
 *   A participant that goes silent AFTER promising never blocks anyone. Each of its tallies has a cooperating
 *   partner that holds the settled record; that partner writes the silent debtor's issuer-signed pledge — which
 *   rode the debtor's phase-1 promise `attachment` and survived the merge — onto their SHARED strand, then
 *   finalises it. The deadbeat finds its tallies already settled when it returns (idempotent).
 *
 * Two cooperating-partner capabilities are exercised end to end:
 *   - **(a)** the partner writes the *silent debtor's* carried pledge (the debtor issued the edge);
 *   - **(b)** the partner writes *its own* carried pledge via the uniform ensure-pledged fold (it issued the
 *     edge but had not necessarily written its own `PendingLift` locally yet).
 *
 * Crypto note (as in `consensus-adapter.test.ts`): the tallynet `Signer`/`Verifier` are built from
 * taleus-core's own ed25519 crypto, the curve + default sha256 hasher tallynet signs the record digest with,
 * so the Taleus voter-majority check reproduces the exact signed bytes. The per-node PLEDGE signers are
 * separate `identity()` keys — a pledge's own issuer signature is never re-verified by the voter check (only
 * the voter commits are), so the pledge need only round-trip its fields.
 */

import {
	generate,
	makeNonce,
	MemberTypes,
	type Signer,
	type TrxParticipantResource,
	type Verifier,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type LiftMemberSpec, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign, verify } from '../crypto/index.js'
import { applyResolution, buildPledgeRow, encodeWirePledge, type OwnedEdge, type RecordEdge, type WirePledge } from './commit.js'
import { defaultLiftContractPolicy } from './contract-policy.js'
import { type TrxPayload } from './consensus-adapter.js'
import { encodeQueryTerms, type WireTerms } from './lift-wire-terms.js'
import { identity, InMemoryTally } from './test-harness.js'

const DATE = '2026-07-13'
const EXPIRY = '2026-07-20'
const PART = MemberTypes.participant
const VOTER = MemberTypes.voter
/** The settlement-anchor key a pledge binds (no longer a voting referee). The strand never checks it. */
const ANCHOR = 'anchor-key'
const noop = (): void => {}
const POLICY = defaultLiftContractPolicy()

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

/** Every named node's settled tallynet outcome, in order. */
function outcomes(net: InMemoryNetwork<WireTerms, TrxPayload>, names: string[], tx: string): Promise<Array<'commit' | 'void' | 'pending'>> {
	return Promise.all(names.map((name) => net.consensusNode(name).outcome(tx)))
}

/**
 * A per-node resource that carries that node's issued-edge pledges on its phase-1 promise (and nothing at
 * commit). `pledgesByNode[name]` empty / absent → no attachment (a node that issues nothing, e.g. a pure payee).
 */
function resourceCarrying(pledgesByNode: Record<string, WirePledge[]>): (name: string) => TrxParticipantResource<WireTerms, TrxPayload> {
	return (name) => ({
		promise: () => {},
		release: () => {},
		resolveAttachment: (decision) =>
			decision === 'P' && (pledgesByNode[name]?.length ?? 0) > 0 ? { kind: 'taleus-pledge', pledges: pledgesByNode[name] } : undefined,
	})
}

/** An owned edge on a given shared strand (both partners of a tally share one `InMemoryTally`). */
function ownedEdge(liftId: string, strand: InMemoryTally, units: bigint): OwnedEdge {
	return { liftId, linkId: strand.linkId, strand, issuer: 'F', units, date: DATE, expiry: EXPIRY }
}

/** Build one record edge from the shared strand + minted session (its nonce is `makeNonce(session, linkId)`). */
function recordEdgeFor(liftId: string, strand: InMemoryTally, units: bigint, sessionCode: string): RecordEdge {
	return { liftId, nonce: makeNonce(sessionCode, strand.linkId), issuer: 'F', units: units.toString(), date: DATE, expiry: EXPIRY, salt: makeNonce(sessionCode, `salt:${strand.linkId}`) }
}

describe('deadbeat finalise — real consensus, a member silent after promising', () => {
	it('linear A—B—C, B silent after promising: both shared tallies finalise via the cooperating partners A and C', async () => {
		// A—B—C, two tally links (ab, bc). A and C are the voters AND the contact points, so their commits
		// exchange directly around silent B and reach 2 of 2; B, receiving no commit, stays pending. A issues
		// L_AB (capability b: A finalises from its OWN carried pledge via the ensure-pledged fold, having not
		// pre-pledged); B issues L_BC (capability a: C writes silent B's carried pledge, which rode B's promise
		// to C in the promise phase). Neither shared strand is pre-pledged.
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['A', 'B', 'C'],
			links: [
				{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
				{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
			],
		}
		const strandAB = new InMemoryTally('cid-ab', 'ab')
		const strandBC = new InMemoryTally('cid-bc', 'bc')
		const ownedAB = ownedEdge('L_AB', strandAB, 300n)
		const ownedBC = ownedEdge('L_BC', strandBC, 500n)
		// Pledge signers are independent of the consensus voting keys (a pledge signature is never re-verified).
		const signerA = identity().signer
		const signerB = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			A: [encodeWirePledge(buildPledgeRow(ownedAB, ANCHOR, signerA))], // A issues L_AB → rides A's promise
			B: [encodeWirePledge(buildPledgeRow(ownedBC, ANCHOR, signerB))], // B issues L_BC → rides B's promise
			C: [], // C issues nothing (pure payee)
		}
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
			silentAfterPromise: (n) => n === 'B',
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(7) })
		const recordEdges: RecordEdge[] = [recordEdgeFor('L_AB', strandAB, 300n, sessionCode), recordEdgeFor('L_BC', strandBC, 500n, sessionCode)]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER], physical: true },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART, VOTER], physical: true },
		]
		const { record } = net.buildLift({ members, route: ['A', 'B', 'C'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		// The lift commits at the voter level (A + C = 2/2) around silent B; B, with no commit, stays pending.
		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'pending', 'commit'])

		const servedA = await net.consensusNode('A').serveRecord(tx)
		const servedC = await net.consensusNode('C').serveRecord(tx)
		expect(servedA).toBeDefined()
		expect(servedC).toBeDefined()

		// A finalises its own (A,B) tally; C finalises the (B,C) tally from silent B's carried pledge.
		const rAB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		const rBC = await applyResolution({ sessionCode, transactionCode: tx, edges: servedC!.payload.edges, decision: 'commit', evidence: servedC! }, [ownedBC], new Map(), POLICY, noop)
		expect(rAB.edges[0].applied).toBe('finalized')
		expect(rBC.edges[0].applied).toBe('finalized')
		expect(strandAB.settledBalance()).toBe(300n)
		expect(strandBC.settledBalance()).toBe(500n)

		// B comes back: it finalises its two shared tallies from a cooperating partner's served record (which
		// carries BOTH edges + the 2/2 majority) — both already settled → idempotent, no double movement.
		const ownedAB_B = ownedEdge('L_AB', strandAB, 300n)
		const ownedBC_B = ownedEdge('L_BC', strandBC, 500n)
		const back = await applyResolution(
			{ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! },
			[ownedAB_B, ownedBC_B],
			new Map(),
			POLICY,
			noop,
		)
		expect(back.edges.map((e) => e.applied)).toEqual(['skipped-idempotent', 'skipped-idempotent'])
		expect(strandAB.finalizedLedger).toHaveLength(1)
		expect(strandBC.finalizedLedger).toHaveLength(1)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('circular ring A—B—C—A (A sole voter, no contact points), B silent: all three shared tallies finalise', async () => {
		// The ring routes A's commit to C over the direct ca edge, around silent B — mirroring tallynet's proven
		// "a circular lift routes around one refuser". A is the sole voter (a majority of one). A issues L_AB and
		// L_CA; B issues L_BC. A finalises (A,B) and (C,A) from its own carried pledges; C finalises (B,C) from B's.
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['A', 'B', 'C'],
			links: [
				{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
				{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
				{ id: 'ca', node1: 'C', node2: 'A', intents: { L: WIRE } },
			],
		}
		const strandAB = new InMemoryTally('cid-ab', 'ab')
		const strandBC = new InMemoryTally('cid-bc', 'bc')
		const strandCA = new InMemoryTally('cid-ca', 'ca')
		const ownedAB = ownedEdge('L_AB', strandAB, 300n)
		const ownedBC = ownedEdge('L_BC', strandBC, 500n)
		const ownedCA = ownedEdge('L_CA', strandCA, 200n)
		const signerA = identity().signer
		const signerB = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			A: [encodeWirePledge(buildPledgeRow(ownedAB, ANCHOR, signerA)), encodeWirePledge(buildPledgeRow(ownedCA, ANCHOR, signerA))],
			B: [encodeWirePledge(buildPledgeRow(ownedBC, ANCHOR, signerB))],
			C: [],
		}
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
			silentAfterPromise: (n) => n === 'B',
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(11) })
		const recordEdges: RecordEdge[] = [
			recordEdgeFor('L_AB', strandAB, 300n, sessionCode),
			recordEdgeFor('L_BC', strandBC, 500n, sessionCode),
			recordEdgeFor('L_CA', strandCA, 200n, sessionCode),
		]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER] },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
		]
		const { record } = net.buildLift({ members, route: ['A', 'B', 'C', 'A'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'pending', 'commit'])

		const servedA = await net.consensusNode('A').serveRecord(tx)
		const servedC = await net.consensusNode('C').serveRecord(tx)
		expect(servedA).toBeDefined()
		expect(servedC).toBeDefined()

		const rAB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		const rCA = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedCA], new Map(), POLICY, noop)
		const rBC = await applyResolution({ sessionCode, transactionCode: tx, edges: servedC!.payload.edges, decision: 'commit', evidence: servedC! }, [ownedBC], new Map(), POLICY, noop)
		expect([rAB, rCA, rBC].map((r) => r.edges[0].applied)).toEqual(['finalized', 'finalized', 'finalized'])
		expect(strandAB.settledBalance()).toBe(300n)
		expect(strandBC.settledBalance()).toBe(500n)
		expect(strandCA.settledBalance()).toBe(200n)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})
