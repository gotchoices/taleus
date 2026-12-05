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
	type TraceEvent,
	type TrxParticipantResource,
	type Verifier,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type LinkCondition, type LiftMemberSpec, type NetworkGraph } from 'tallynet/testing'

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
			A: [encodeWirePledge(buildPledgeRow(ownedAB, signerA))], // A issues L_AB → rides A's promise
			B: [encodeWirePledge(buildPledgeRow(ownedBC, signerB))], // B issues L_BC → rides B's promise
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
			A: [encodeWirePledge(buildPledgeRow(ownedAB, signerA)), encodeWirePledge(buildPledgeRow(ownedCA, signerA))],
			B: [encodeWirePledge(buildPledgeRow(ownedBC, signerB))],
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

	it('linear A—B—C—D, both interior nodes B and C silent: the outer tallies finalise but the tally shared between the two silent nodes stays pending (containment)', async () => {
		// The two-silent extension of the linear acceptance test above (maps to consensus.test.ts record-availability).
		// A and D are the voters AND the contact points, so their commits exchange directly around silent B,C and
		// reach 2 of 2; B, C receive no commit → pending. A issues L_AB (capability b: A finalises its OWN carried
		// pledge via the ensure-pledged fold). C issues L_CD — its pledge rode C's promise to D before C fell silent,
		// so D writes silent C's carried pledge (capability a). B issues L_BC, but BOTH partners of that one tally are
		// silent — so while they stay silent nobody cooperates to write it, and the harm is pinned to exactly that one
		// tally. It stays recoverable: the instant either partner returns it finalises from the pledge carried in the
		// record (proven below). Containment here is deferral of the both-silent tally, not loss.
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['A', 'B', 'C', 'D'],
			links: [
				{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
				{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
				{ id: 'cd', node1: 'C', node2: 'D', intents: { L: WIRE } },
			],
		}
		const strandAB = new InMemoryTally('cid-ab', 'ab')
		const strandBC = new InMemoryTally('cid-bc', 'bc')
		const strandCD = new InMemoryTally('cid-cd', 'cd')
		const ownedAB = ownedEdge('L_AB', strandAB, 300n)
		const ownedBC = ownedEdge('L_BC', strandBC, 500n)
		const ownedCD = ownedEdge('L_CD', strandCD, 700n)
		const signerA = identity().signer
		const signerB = identity().signer
		const signerC = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			A: [encodeWirePledge(buildPledgeRow(ownedAB, signerA))], // A issues L_AB → rides A's promise; A finalises its OWN (capability b)
			B: [encodeWirePledge(buildPledgeRow(ownedBC, signerB))], // B issues L_BC → present in the record, but both (B,C) partners are silent
			C: [encodeWirePledge(buildPledgeRow(ownedCD, signerC))], // C issues L_CD → rode C's promise to D before C fell silent; D finalises it (capability a)
			D: [],
		}
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
			silentAfterPromise: (n) => n === 'B' || n === 'C',
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(13) })
		const recordEdges: RecordEdge[] = [
			recordEdgeFor('L_AB', strandAB, 300n, sessionCode),
			recordEdgeFor('L_BC', strandBC, 500n, sessionCode),
			recordEdgeFor('L_CD', strandCD, 700n, sessionCode),
		]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER], physical: true },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
			{ name: 'D', roles: [PART, VOTER], physical: true },
		]
		const { record } = net.buildLift({ members, route: ['A', 'B', 'C', 'D'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		// A + D (physical voters) exchange commits directly around silent B,C → 2/2; B,C receive no commit → pending.
		expect(await outcomes(net, ['A', 'B', 'C', 'D'], tx)).toEqual(['commit', 'pending', 'pending', 'commit'])

		const servedA = await net.consensusNode('A').serveRecord(tx)
		const servedD = await net.consensusNode('D').serveRecord(tx)
		expect(servedA).toBeDefined()
		expect(servedD).toBeDefined()

		// A finalises its own (A,B) tally (capability b); D finalises (C,D) from silent C's carried pledge (capability a).
		const rAB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		const rCD = await applyResolution({ sessionCode, transactionCode: tx, edges: servedD!.payload.edges, decision: 'commit', evidence: servedD! }, [ownedCD], new Map(), POLICY, noop)
		expect(rAB.edges[0].applied).toBe('finalized')
		expect(rCD.edges[0].applied).toBe('finalized')
		expect(strandAB.settledBalance()).toBe(300n)
		expect(strandCD.settledBalance()).toBe(700n)

		// Containment: while BOTH its partners are silent, (B,C) has no cooperating holder → never applied, stays 0.
		expect(strandBC.settledBalance()).toBe(0n)
		// ...yet its evidence is present: the L_BC edge still rides the served record, and B's L_BC pledge rode B's
		// phase-1 promise into that record's evidence. So (B,C) pends purely for want of a cooperating WRITER — a
		// missing holder, not missing evidence (the distinction containment turns on).
		expect(servedA!.payload.edges.map((e) => e.liftId)).toContain('L_BC')

		// Containment is DEFERRAL, not loss: the moment either silent partner returns it finalises (B,C) from the
		// pledge carried in that same served evidence (capability b — identical code path as capability a, differing
		// only in who issued the pledge). B comes back and settles its own tally, so the harm to (B,C) was recoverable
		// all along — never stranded. Without this the 0n above is vacuous (nothing ever touched strandBC).
		const backB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedEdge('L_BC', strandBC, 500n)], new Map(), POLICY, noop)
		expect(backB.edges[0].applied).toBe('finalized')
		expect(strandBC.settledBalance()).toBe(500n)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('linear O—V—R—F with no contact points, R refuses to relay: F is cut off from the outcome and stays pending, yet every tally — including R and F\'s — is still settleable by a reachable partner', async () => {
		// The NEGATIVE contrast to the acceptance test's physical voters (mirror of consensus.test.ts:1486 "the same
		// chain without contact points … stays pending even after a pull"). V is the sole voter; it votes commit and
		// pushes to O and R directly over the links. R RECEIVES that commit (refuseRelay blocks only what R would
		// SEND), so R settles commit — but R forwards nothing onward, and with no contact point anywhere, F (whose
		// only peer is the refuser R, which serves no pull) has no path to a voter and its OUTCOME stays pending. That
		// is the whole harm: F's liveness, not any tally's settleability. Every shared strand still finalises via a
		// reachable, committed partner — (O,V) and (V,R) via cooperating V, and crucially (R,F) via R ITSELF, which is
		// not silent and holds its own carried pledge. The refuser blocks F's knowledge of the lift, not the lift.
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['O', 'V', 'R', 'F'],
			links: [
				{ id: 'ov', node1: 'O', node2: 'V', intents: { L: WIRE } },
				{ id: 'vr', node1: 'V', node2: 'R', intents: { L: WIRE } },
				{ id: 'rf', node1: 'R', node2: 'F', intents: { L: WIRE } },
			],
		}
		const strandOV = new InMemoryTally('cid-ov', 'ov')
		const strandVR = new InMemoryTally('cid-vr', 'vr')
		const strandRF = new InMemoryTally('cid-rf', 'rf')
		const ownedOV = ownedEdge('L_OV', strandOV, 300n)
		const ownedVR = ownedEdge('L_VR', strandVR, 500n)
		const ownedRF = ownedEdge('L_RF', strandRF, 700n)
		const signerO = identity().signer
		const signerV = identity().signer
		const signerR = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			O: [encodeWirePledge(buildPledgeRow(ownedOV, signerO))], // O issues L_OV → V finalises it from O's carried pledge (capability a)
			V: [encodeWirePledge(buildPledgeRow(ownedVR, signerV))], // V issues L_VR → V finalises its OWN (capability b)
			R: [encodeWirePledge(buildPledgeRow(ownedRF, signerR))], // R issues L_RF → R finalises its OWN (R,F) (capability b); R is reachable, only its relay to F is refused
			F: [],
		}
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
			refuseRelay: (n) => n === 'R',
			recoveryGiveupMs: 60_000, // F's recovery loop abandons quickly so the virtual clock drains (no non-terminating heap)
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(17) })
		const recordEdges: RecordEdge[] = [
			recordEdgeFor('L_OV', strandOV, 300n, sessionCode),
			recordEdgeFor('L_VR', strandVR, 500n, sessionCode),
			recordEdgeFor('L_RF', strandRF, 700n, sessionCode),
		]
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART] },
			{ name: 'V', roles: [PART, VOTER] },
			{ name: 'R', roles: [PART] },
			{ name: 'F', roles: [PART] },
		]
		const { record } = net.buildLift({ members, route: ['O', 'V', 'R', 'F'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		// V (sole voter) commits; O and R receive its commit directly over the links; F, behind the refuser with no
		// contact point, never gets it and cannot pull around R → pending.
		expect(await outcomes(net, ['O', 'V', 'R', 'F'], tx)).toEqual(['commit', 'commit', 'commit', 'pending'])

		// F cannot finalise (R,F): even after a pull its only reachable peer is the refuser R (which serves nothing),
		// so it reaches no verified majority and stays pending (mirrors consensus.test.ts:1509).
		expect(await net.consensusNode('F').fetchOutcome(tx)).toBe('pending')

		const servedV = await net.consensusNode('V').serveRecord(tx)
		expect(servedV).toBeDefined()

		// The reachable tallies finalise via cooperating V: (O,V) from O's carried pledge (capability a), (V,R) from
		// V's own carried pledge (capability b).
		const rOV = await applyResolution({ sessionCode, transactionCode: tx, edges: servedV!.payload.edges, decision: 'commit', evidence: servedV! }, [ownedOV], new Map(), POLICY, noop)
		const rVR = await applyResolution({ sessionCode, transactionCode: tx, edges: servedV!.payload.edges, decision: 'commit', evidence: servedV! }, [ownedVR], new Map(), POLICY, noop)
		expect(rOV.edges[0].applied).toBe('finalized')
		expect(rVR.edges[0].applied).toBe('finalized')
		expect(strandOV.settledBalance()).toBe(300n)
		expect(strandVR.settledBalance()).toBe(500n)

		// The refuser cut off F's KNOWLEDGE of the outcome — not the settleability of the shared (R,F) tally. R is
		// reachable, it committed, and it holds its OWN L_RF pledge: so R finalises (R,F) from its served record
		// (capability b), exactly as any non-silent partner settles its own tally. The harm is contained to F's
		// liveness (it pends until it learns the outcome), never to the credit relationship, which R settles.
		expect(strandRF.settledBalance()).toBe(0n) // not yet — nobody has applied it
		const servedR = await net.consensusNode('R').serveRecord(tx)
		expect(servedR).toBeDefined()
		const rRF = await applyResolution({ sessionCode, transactionCode: tx, edges: servedR!.payload.edges, decision: 'commit', evidence: servedR! }, [ownedRF], new Map(), POLICY, noop)
		expect(rRF.edges[0].applied).toBe('finalized')
		expect(strandRF.settledBalance()).toBe(700n)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('voter-only referee reached only by its contact point: it delivers its majority vote and the cooperating partners finalise', async () => {
		// One tally A—B plus a voter-only referee Ref that rides NO tally link and is reached purely by its physical
		// dial (the proven referee shape, network.ts reachablePeers: every physical member is reachable regardless of
		// links). Built through a plain buildLift spec (no discovery) so it stays in this file's idiom. Ref is the sole
		// voter → a majority of one. A seeds the lift; the promise phase reaches Ref over its dial; Ref votes commit and
		// pushes it to physical A; A commits and relays the commit to B over the ab link; a cooperating partner then
		// finalises (A,B) from the served record, whose evidence carries Ref's lone commit. A is physical so Ref's vote
		// can return to it. (Design decision: Ref rides no link — if the promise phase failed to reach it through
		// buildLift, the documented fallback was one extraLink to A; it was NOT needed, see the review handoff.)
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['A', 'B', 'Ref'],
			links: [{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } }],
		}
		const strandAB = new InMemoryTally('cid-ab', 'ab')
		const ownedAB = ownedEdge('L_AB', strandAB, 300n)
		const signerA = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			A: [encodeWirePledge(buildPledgeRow(ownedAB, signerA))], // A issues L_AB → A finalises its OWN carried pledge (capability b)
			B: [],
			Ref: [], // voter-only referee: issues no edge, rides no link
		}
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(19) })
		const recordEdges: RecordEdge[] = [recordEdgeFor('L_AB', strandAB, 300n, sessionCode)]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART] },
			{ name: 'Ref', roles: [VOTER], physical: true }, // reached ONLY by its dial: not on the route, in no extraLinks
		]
		const { record } = net.buildLift({ members, route: ['A', 'B'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		// The referee's lone commit (a majority of one) carries the whole route: A, B, Ref all commit.
		expect(await outcomes(net, ['A', 'B', 'Ref'], tx)).toEqual(['commit', 'commit', 'commit'])

		const servedA = await net.consensusNode('A').serveRecord(tx)
		expect(servedA).toBeDefined()

		// A finalises (A,B) from the served record, whose evidence carries Ref's lone commit (verifyVoterMajority ok).
		const rAB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		expect(rAB.edges[0].applied).toBe('finalized')
		expect(strandAB.settledBalance()).toBe(300n)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a dead (unreachable) voter leaves the whole payment pending and settles nothing, whereas a silent participant commits and settles — the two outcomes genuinely differ', async () => {
		// Two configurations run back to back, asserting their outcomes differ in KIND (not merely value). An
		// UNREACHABLE voter majority is the OPPOSITE of a silent participant: the payment stays pending and
		// nothing settles (Config A), versus the participant going silent after promising, which commits and
		// settles (Config B — the whole point of deadbeat-finalise). A regression that blurred the two (a
		// cut-off voter silently "finalising" as if it had committed) would collapse this difference — this
		// test pins the KIND of difference so that regression is caught, not merely a `!==`.

		// ── Config A — dead voter: a chain O—A—V with the A—V link DROPPED and no contact points. V is the sole
		// voter but unreachable (every delivery over `av` drops), so V never receives the record, never
		// promises, and never votes — no majority can EVER form. O and A are PURE participants (never
		// self-void); with no voter NC ever cast they abandon PENDING at the small, finite recoveryGiveupMs.
		// The correct dead-voter outcome is pending EVERYWHERE, not void: void needs a REACHABLE voter casting
		// NC on an incomplete/expired set (consensus.test.ts "a voter whose downstream participant never
		// promises votes NC at its deadline"), a different scenario — do not conflate the two.
		const graphA: NetworkGraph<WireTerms> = {
			nodes: ['O', 'A', 'V'],
			links: [
				{ id: 'oa', node1: 'O', node2: 'A', intents: { L: WIRE } },
				{ id: 'av', node1: 'A', node2: 'V', intents: { L: WIRE } },
			],
		}
		const strandOA = new InMemoryTally('cid-oa', 'oa')
		const strandAV = new InMemoryTally('cid-av', 'av')
		const ownedOA = ownedEdge('L_OA', strandOA, 300n)
		const ownedAV = ownedEdge('L_AV', strandAV, 500n)
		const signerOA = identity().signer
		const signerAV = identity().signer
		const pledgesA: Record<string, WirePledge[]> = {
			O: [encodeWirePledge(buildPledgeRow(ownedOA, signerOA))],
			A: [encodeWirePledge(buildPledgeRow(ownedAV, signerAV))],
			V: [],
		}
		// Every delivery over `av` drops, so the promise never reaches the voter V (nor would any commit).
		const conditionsA: Record<string, LinkCondition> = { av: { drop: true } }
		const netA = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph: graphA,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesA),
			conditions: conditionsA,
			recoveryGiveupMs: 60_000, // small + finite so the two pending recovery loops abandon and the clock drains
		})

		const sessionCodeA = generate(600_000, { now: netA.clock.now(), random: new SeededRandom(23) })
		const recordEdgesA: RecordEdge[] = [recordEdgeFor('L_OA', strandOA, 300n, sessionCodeA), recordEdgeFor('L_AV', strandAV, 500n, sessionCodeA)]
		const membersA: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART] },
			{ name: 'A', roles: [PART] },
			{ name: 'V', roles: [PART, VOTER] },
		]
		const { record: recordA } = netA.buildLift({ members: membersA, route: ['O', 'A', 'V'], payload: { edges: recordEdgesA }, sessionCode: sessionCodeA })
		const txA = recordA.transactionCode

		await netA.consensusNode('O').start(recordA)
		await netA.clock.runUntilIdle()

		// The voter is unreachable → no majority ever forms → O and A abandon pending; V holds no record.
		const deadVoterOutcomes = await outcomes(netA, ['O', 'A', 'V'], txA)
		expect(deadVoterOutcomes).toEqual(['pending', 'pending', 'pending'])

		// Nothing settles: no commit majority ever existed to apply, so neither strand finalises (stays 0n).
		expect(strandOA.settledBalance()).toBe(0n)
		expect(strandAV.settledBalance()).toBe(0n)
		// V never held the record (its only link dropped), so it has nothing to serve — the cooperating-
		// partner `serveRecord` is `undefined`, the second signal that no tally settled.
		expect(await netA.consensusNode('V').serveRecord(txA)).toBeUndefined()

		expect(netA.clock.pendingTimers).toBe(0) // the O and A recovery loops abandoned at the give-up ceiling
		expect(netA.deliveryErrors).toEqual([])

		// ── Config B — silent participant: the already-proven linear A—B—C shape (A, C physical [P,V] voters, B
		// silent after promising). A and C exchange their commits directly around silent B, reach 2/2, and
		// commit; B, receiving no commit, stays pending. Both reachable tallies finalise via the cooperating
		// partners A and C — exactly the headline deadbeat-finalise behaviour the dead-voter run is NOT.
		const graphB: NetworkGraph<WireTerms> = {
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
		const signerAB = identity().signer
		const signerBC = identity().signer
		const pledgesB: Record<string, WirePledge[]> = {
			A: [encodeWirePledge(buildPledgeRow(ownedAB, signerAB))],
			B: [encodeWirePledge(buildPledgeRow(ownedBC, signerBC))],
			C: [],
		}
		const netB = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph: graphB,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesB),
			silentAfterPromise: (n) => n === 'B',
		})

		const sessionCodeB = generate(600_000, { now: netB.clock.now(), random: new SeededRandom(29) })
		const recordEdgesB: RecordEdge[] = [recordEdgeFor('L_AB', strandAB, 300n, sessionCodeB), recordEdgeFor('L_BC', strandBC, 500n, sessionCodeB)]
		const membersB: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER], physical: true },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART, VOTER], physical: true },
		]
		const { record: recordB } = netB.buildLift({ members: membersB, route: ['A', 'B', 'C'], payload: { edges: recordEdgesB }, sessionCode: sessionCodeB })
		const txB = recordB.transactionCode

		await netB.consensusNode('A').start(recordB)
		await netB.clock.runUntilIdle()

		// Commits at the voters (A + C = 2/2) around silent B; B, with no commit, stays pending.
		const silentOutcomes = await outcomes(netB, ['A', 'B', 'C'], txB)
		expect(silentOutcomes).toEqual(['commit', 'pending', 'commit'])

		const servedA = await netB.consensusNode('A').serveRecord(txB)
		const servedC = await netB.consensusNode('C').serveRecord(txB)
		expect(servedA).toBeDefined()
		expect(servedC).toBeDefined()
		const rAB = await applyResolution({ sessionCode: sessionCodeB, transactionCode: txB, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		const rBC = await applyResolution({ sessionCode: sessionCodeB, transactionCode: txB, edges: servedC!.payload.edges, decision: 'commit', evidence: servedC! }, [ownedBC], new Map(), POLICY, noop)
		expect(rAB.edges[0].applied).toBe('finalized')
		expect(rBC.edges[0].applied).toBe('finalized')
		expect(strandAB.settledBalance()).toBe(300n)
		expect(strandBC.settledBalance()).toBe(500n)

		expect(netB.clock.pendingTimers).toBe(0)
		expect(netB.deliveryErrors).toEqual([])

		// ── The distinction (the headline): the two runs differ in KIND, not merely value. Pin BOTH halves of
		// the contrast — pending-everywhere-and-nothing-settles vs commits-and-settles — so a regression that
		// let a cut-off voter "finalise" is caught, which a bare `.not.toEqual` alone would miss.
		expect(deadVoterOutcomes).not.toContain('commit') // the dead-voter run committed nowhere
		expect(silentOutcomes).toContain('commit') //         the silent-participant run did commit
		expect(deadVoterOutcomes).not.toEqual(silentOutcomes)
		// Dead-voter: every strand settled nothing. Silent-participant: both strands moved their balance.
		expect([strandOA.settledBalance(), strandAV.settledBalance()]).toEqual([0n, 0n])
		expect(strandAB.settledBalance()).toBeGreaterThan(0n)
		expect(strandBC.settledBalance()).toBeGreaterThan(0n)
	})

	it('a cut-off cooperating partner reaches the evidence via the periodic recovery PULL (not a lucky push) and then finalises its own tally', async () => {
		// Linear O—V—R—F with O and V as contact points and R refusing to relay the commit phase — the proven
		// "pull routes around a refuser" shape (consensus.test.ts:1438). R RECEIVES V's commit (refuseRelay
		// blocks only what R would SEND), so O, V and R all commit; but R forwards nothing onward, so F is cut
		// off from the PUSH. F's periodic recovery timer then fires inside runUntilIdle and PULLS O's/V's
		// settled record over their contact points (no interior refuser in the way), settling F automatically —
		// with NO hand-fed serveRecord. F then finalises its OWN (R,F) tally (capability b) from its now-settled
		// record. The tallynet recovery loop itself is proven at consensus.test.ts:1438–1484; this is the
		// Taleus-layer end-to-end tie-in (the loop settles F → F settles its shared strand).
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['O', 'V', 'R', 'F'],
			links: [
				{ id: 'ov', node1: 'O', node2: 'V', intents: { L: WIRE } },
				{ id: 'vr', node1: 'V', node2: 'R', intents: { L: WIRE } },
				{ id: 'rf', node1: 'R', node2: 'F', intents: { L: WIRE } },
			],
		}
		const strandOV = new InMemoryTally('cid-ov', 'ov')
		const strandVR = new InMemoryTally('cid-vr', 'vr')
		const strandRF = new InMemoryTally('cid-rf', 'rf')
		const ownedOV = ownedEdge('L_OV', strandOV, 300n)
		const ownedVR = ownedEdge('L_VR', strandVR, 500n)
		const ownedRF = ownedEdge('L_RF', strandRF, 700n)
		const signerO = identity().signer
		const signerV = identity().signer
		const signerF = identity().signer
		const pledgesByNode: Record<string, WirePledge[]> = {
			O: [encodeWirePledge(buildPledgeRow(ownedOV, signerO))], // O issues L_OV
			V: [encodeWirePledge(buildPledgeRow(ownedVR, signerV))], // V issues L_VR
			R: [], // R issues nothing here — F owns the (R,F) pledge
			F: [encodeWirePledge(buildPledgeRow(ownedRF, signerF))], // F issues L_RF → F finalises its OWN tally (capability b)
		}
		// The recovery loop emits a per-peer `record-pulled` event we read to PROVE F settled via the loop, not
		// a direct push. Collect every event; filter narrowly (by type + F's nodeId) before asserting.
		const traces: TraceEvent[] = []
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: resourceCarrying(pledgesByNode),
			refuseRelay: (n) => n === 'R',
			trace: (event) => {
				traces.push(event)
			},
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(31) })
		const recordEdges: RecordEdge[] = [
			recordEdgeFor('L_OV', strandOV, 300n, sessionCode),
			recordEdgeFor('L_VR', strandVR, 500n, sessionCode),
			recordEdgeFor('L_RF', strandRF, 700n, sessionCode),
		]
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART], physical: true },
			{ name: 'V', roles: [PART, VOTER], physical: true },
			{ name: 'R', roles: [PART] },
			{ name: 'F', roles: [PART] },
		]
		const { record } = net.buildLift({ members, route: ['O', 'V', 'R', 'F'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		// F reaches commit PURELY via its recovery loop (no hand-fed record): O and V commit (direct, both
		// physical), R commits (it received V's push), F commits (pulled O/V around the refuser R).
		expect(await outcomes(net, ['O', 'V', 'R', 'F'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])

		// Prove the LOOP ran (not a direct push): F recorded a per-peer `record-pulled` — ok:true from O and V
		// (both committed and willing to serve over their contact points), ok:false from R (the refuser serves
		// no pull). Exactly consensus.test.ts:1471–1480. The Map de-dupes repeated ticks to one entry per peer.
		const pulledByF = traces
			.filter((event): event is Extract<TraceEvent, { type: 'record-pulled' }> => event.type === 'record-pulled' && event.nodeId === net.memberKey('F'))
			.map((event): [string, boolean] => [event.from, event.ok])
		expect(new Map(pulledByF)).toEqual(
			new Map([
				[net.memberKey('O'), true],
				[net.memberKey('V'), true],
				[net.memberKey('R'), false],
			]),
		)

		// F now finalises its (R,F) tally from its OWN now-settled record (capability b). The loop ALREADY
		// settled F, so this serveRecord is NOT how F learns the outcome — it reads F's own committed record (it
		// carries F's L_RF pledge, which rode F's promise through the promise phase; R relays promises,
		// withholding only commits). Fed into applyResolution → the strand materialises F's carried pledge and
		// finalises. The `finalized` outcome (not a `skipped-*`) proves the balance actually moved.
		const servedF = await net.consensusNode('F').serveRecord(tx)
		expect(servedF).toBeDefined()
		const rRF = await applyResolution({ sessionCode, transactionCode: tx, edges: servedF!.payload.edges, decision: 'commit', evidence: servedF! }, [ownedRF], new Map(), POLICY, noop)
		expect(rRF.edges[0].applied).toBe('finalized')
		expect(strandRF.settledBalance()).toBe(700n)

		expect(net.clock.pendingTimers).toBe(0) // F settled → its loop cleared; no node left polling
		expect(net.deliveryErrors).toEqual([])
	})
})
