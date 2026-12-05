/**
 * Three end-to-end lift scenarios layered on top of the happy-path harness (`e2e.test.ts`,
 * `test-harness.ts`). Each proves one acceptance case of the bound discovery → consensus → settlement
 * stack over tallynet's in-memory network + virtual clock, with real ed25519 crypto and no scripted
 * consensus:
 *
 *   1. A **circular clearing lift** (a payment whose originator is also its payee — the loop closes on
 *      the payer). Driven over a hand-built `net.buildLift` RING. Real circular *discovery* through the
 *      adapter now routes a real loop (see `discovery-adapter.test.ts` "circular / clearing loop"); this
 *      scenario still hand-builds the ring to isolate the consensus + settlement half, since binding a
 *      discovered loop into `proceed` end to end is the `tallynet-bind-engines` hand-off.
 *   2. A **phase-2 refuser** → a genuine void. A sole payee-voter that signs no-commit (`NC`) is a strict
 *      `NC` majority, so the whole route voids: every promiser releases its reservation and no strand
 *      finalises. Driven end to end over real discovery (`agent.discover` → `LiftCommit.commit`).
 *   3. **Voter-set sizes.** One voter commits (the payee self-votes); three voters commit (originator +
 *      two downstream self-voters, all cooperative, 3/3); a two-voter set split 1 commit / 1 no-commit
 *      reaches NEITHER a commit nor a void majority (strict-majority floor `count·2 > W=2 ⇒ count ≥ 2`) and
 *      so settles NOWHERE — a clean `pending`, not a released void. The tie is a consensus-layer property,
 *      so it is driven over `net.buildLift` (god-view + clock control), mirroring the passing tallysim proof
 *      `tallysim/src/sim/voter-harness.test.ts` "a 2-voter set split … ⇒ pending".
 *
 * Vocabulary: an approver (a voter) is a lift `[P,V]` (or `[V]`) member; settlement is by voter majority,
 * there is no global referee. A **refuser** is a voter whose resource says `shouldCommit: () => false`, so
 * it signs `NC`. A **deadbeat** (a different thing, not exercised here) goes silent AFTER promising and
 * still settles via its cooperating partner — see `deadbeat.test.ts`.
 *
 * Crypto + names==keys notes are as in `e2e.test.ts`: the tallynet `Signer`/`Verifier` are built from
 * taleus-core's own ed25519 crypto so the voter-majority check reproduces the exact signed bytes, and the
 * real-discovery cases name each graph node by its own base64url public key so the discovery plan is
 * already in consensus-key space and feeds `node.proceed` unchanged.
 */

import {
	generate,
	makeNonce,
	MemberTypes,
	MemoryParticipantStore,
	nobleHasher,
	type FindAddressFunc,
	type FindResult,
	type MemberType,
	type Signer,
	type TrxParticipantResource,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type LiftMemberSpec, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign } from '../crypto/index.js'
import { LiftAgent, LiftJournalOriginatorState } from './agent.js'
import {
	applyResolution,
	buildPledgeRow,
	encodeWirePledge,
	LiftCommit,
	LiftParticipant,
	pledgeEdge,
	type CommitOutcome,
	type LiftRecord,
	type OwnedEdge,
	type RecordEdge,
	type WirePledge,
} from './commit.js'
import { TallynetConsensusAdapter, type TrxPayload } from './consensus-adapter.js'
import { defaultLiftContractPolicy } from './contract-policy.js'
import type { LiftQuery } from './discovery.js'
import { TallynetDiscoveryAdapter } from './discovery-adapter.js'
import { encodeQueryTerms, type WireTerms } from './lift-wire-terms.js'
import type { LiftPlan } from './terms.js'
import {
	ANCHOR,
	buildRecordEdges,
	captureTxSettle,
	clockFn,
	DATE,
	EXPIRY,
	identity,
	InMemoryLiftJournalStore,
	InMemoryTally,
	makeKeyedNode,
	noop,
	POLICY,
	signerForNodes,
	VERIFIER,
	wireLift,
} from './test-harness.js'

const PART: MemberType = MemberTypes.participant
const VOTER: MemberType = MemberTypes.voter

/** A cooperative consensus resource (promises + releases, holds nothing, signs `C`). */
function cooperative(): TrxParticipantResource<WireTerms, TrxPayload> {
	return { promise: () => {}, release: () => {} }
}

/** A refusing consensus resource: cooperative except it signs `NC` (`shouldCommit: () => false`). */
function refuser(): TrxParticipantResource<WireTerms, TrxPayload> {
	return { promise: () => {}, release: () => {}, shouldCommit: () => false }
}

/* ──────────────────────────────────────────────────────────────────────────────
 * Shared helpers — the hand-built-ring half (scenario 1 and scenario 3's tie)
 * ────────────────────────────────────────────────────────────────────────────── */

/** The L-intent wire terms every hand-built graph edge carries (consensus never reads them). */
const WIRE: WireTerms = encodeQueryTerms('CHIP', 1, 100n)

// NOTE: `signerFactory` + `resourceCarrying` are copied from `deadbeat.test.ts` /
// `consensus-adapter.test.ts` (they are not exported from `test-harness.ts`). Fine at three copies; if a
// fourth test needs them, lift the pair into `test-harness.ts` rather than copying again.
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
 * A per-node resource that carries that node's issued-edge pledges on its phase-1 promise (and nothing at
 * commit) — exactly `deadbeat.test.ts`'s `resourceCarrying`. A node with no entry carries no attachment.
 */
function resourceCarrying(pledgesByNode: Record<string, WirePledge[]>): (name: string) => TrxParticipantResource<WireTerms, TrxPayload> {
	return (name) => ({
		promise: () => {},
		release: () => {},
		resolveAttachment: (decision) =>
			decision === 'P' && (pledgesByNode[name]?.length ?? 0) > 0 ? { kind: 'taleus-pledge', pledges: pledgesByNode[name] } : undefined,
	})
}

/** An owned edge on a given shared strand (both partners of a tally share one `InMemoryTally`), issuer `F`. */
function ownedEdge(liftId: string, strand: InMemoryTally, units: bigint): OwnedEdge {
	return { liftId, linkId: strand.linkId, strand, issuer: 'F', units, date: DATE, expiry: EXPIRY }
}

/** Build one record edge from the shared strand + minted session (its nonce is `makeNonce(session, linkId)`). */
function recordEdgeFor(liftId: string, strand: InMemoryTally, units: bigint, sessionCode: string): RecordEdge {
	return { liftId, nonce: makeNonce(sessionCode, strand.linkId), issuer: 'F', units: units.toString(), date: DATE, expiry: EXPIRY, salt: makeNonce(sessionCode, `salt:${strand.linkId}`) }
}

/** Every named node's settled tallynet outcome, in order. */
function outcomes(net: InMemoryNetwork<WireTerms, TrxPayload>, names: string[], tx: string): Promise<Array<'commit' | 'void' | 'pending'>> {
	return Promise.all(names.map((name) => net.consensusNode(name).outcome(tx)))
}

/* ──────────────────────────────────────────────────────────────────────────────
 * Shared helpers — the real-discovery half (scenario 2 and scenario 3's commit cases)
 * ────────────────────────────────────────────────────────────────────────────── */

const AMOUNT = 1500n
const FREE = 10_000n // well above the payment amount, so real discovery finds a viable route

/** The whole real-discovery O → B → C setup (names==keys): the network, the three keys, the adapter + agent. */
interface KeyedTriangle {
	net: InMemoryNetwork<WireTerms, TrxPayload>
	keyO: string
	keyB: string
	keyC: string
	discoveryAdapter: TallynetDiscoveryAdapter<TrxPayload>
	agent: LiftAgent
}

/** The three node keys, exposed to `selfVotes` / `resourceFor` factories that must close over them. */
interface TriangleKeys {
	keyO: string
	keyB: string
	keyC: string
}

/**
 * Build the happy-path O → B → C real-discovery stack (`e2e.test.ts` exactly), with three knobs this
 * suite varies. The `selfVotes`/`resourceFor` knobs are passed as FACTORIES of the node keys, because the
 * keys are only known once the nodes are generated here.
 *   - `originSelfVotes`: make the ORIGINATOR a voter by handing its own `[P,V]` member out of the
 *     adapter's hand-written `findAddress.self` (its only self-vote seam — O never rides a neighbour's
 *     `peerMatch`).
 *   - `selfVotes`: the network predicate that makes B and/or C self-vote. A terminus (C) conveys its vote
 *     through its neighbour's `peerMatch`, which this predicate drives (see `network.ts` `makeFindAddress`).
 *   - `resourceFor`: inject a refuser (`shouldCommit: () => false`) at consensus time.
 */
function keyedTriangle(opts: {
	originSelfVotes?: boolean
	selfVotes?: (keys: TriangleKeys) => (nodeId: string) => boolean
	resourceFor?: (keys: TriangleKeys) => (nodeId: string) => TrxParticipantResource<WireTerms, TrxPayload>
}): KeyedTriangle {
	const O = makeKeyedNode()
	const B = makeKeyedNode()
	const C = makeKeyedNode()
	const keys: TriangleKeys = { keyO: O.name, keyB: B.name, keyC: C.name }
	const { keyO, keyB, keyC } = keys

	const graph: NetworkGraph<WireTerms> = {
		nodes: [keyO, keyB, keyC],
		links: [
			{ id: 'ob', node1: keyO, node2: keyB, intents: { L: wireLift(FREE) } },
			{ id: 'bc', node1: keyB, node2: keyC, intents: { L: wireLift(FREE) } },
		],
	}
	const net = new InMemoryNetwork<WireTerms, TrxPayload>({
		graph,
		clock: new VirtualClock(),
		baseSeed: 1,
		invertTerms: (t) => t, // consensus never reads adjacency terms; inversion is a discovery concern
		signerFor: signerForNodes([O, B, C]),
		verifier: VERIFIER,
		...(opts.selfVotes ? { selfVotes: opts.selfVotes(keys) } : {}),
		...(opts.resourceFor ? { resourceFor: opts.resourceFor(keys) } : {}),
	})

	// The hand-off rests on the node name equalling tallynet's computed member key.
	expect(net.memberKey(keyO)).toBe(keyO)
	expect(net.memberKey(keyB)).toBe(keyB)
	expect(net.memberKey(keyC)).toBe(keyC)

	const originTypes: MemberType[] = opts.originSelfVotes ? [PART, VOTER] : [PART]
	const findAddress: FindAddressFunc<WireTerms, TrxPayload> = (query) =>
		Promise.resolve<FindResult<WireTerms, TrxPayload>>({
			self: { member: { types: originTypes, address: { key: keyO } } },
			selfIsMatch: query.target.address.key === keyO,
			candidates: [{ id: 'ob', intents: { L: wireLift(FREE) } }], // O advertises only its own `ob` link; B's net node finds C
		})
	const discoveryAdapter = new TallynetDiscoveryAdapter<TrxPayload>({
		nodeId: keyO,
		store: new MemoryParticipantStore<WireTerms, TrxPayload>(),
		clock: net.clock,
		random: new SeededRandom(2),
		hasher: nobleHasher,
		findAddress,
		queryPeer: (request, linkId) => net.deliver(keyO, request, linkId),
		selfKey: keyO,
	})
	const agent = new LiftAgent({
		engine: discoveryAdapter,
		state: new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn()),
		referee: { key: ANCHOR },
	})
	return { net, keyO, keyB, keyC, discoveryAdapter, agent }
}

/** Run one `payment` discovery O → payee to quiescence and return the agent's outcome. */
async function discoverPayment(t: KeyedTriangle, liftId: string, payeeKey: string) {
	const query: LiftQuery = {
		liftId,
		sessionCode: 'corr', // a pure correlation id; TallyNet mints its own session code
		kind: 'payment',
		amount: AMOUNT,
		payeeDenom: 'CHIP',
		payeeDivisor: 1,
		date: DATE,
		payeeKey,
	}
	const discoverP = t.agent.discover(query)
	await t.net.clock.runUntilIdle()
	return discoverP
}

/** The number of `[*,V]` voters the stashed discovery plan folded (the voter-set size under test). */
function voterCount(t: KeyedTriangle, liftId: string): number {
	const stash = t.discoveryAdapter.tallynetPlanFor(liftId)
	expect(stash).toBeDefined()
	return stash!.candidates[0].plan.members.filter((m) => m.types.includes(VOTER)).length
}

/** Drive `LiftCommit.commit` over the real consensus adapter against O's node, capturing the minted tx. */
async function runCommit(t: KeyedTriangle, plan: LiftPlan, record: LiftRecord, owned: OwnedEdge[]): Promise<{ result: CommitOutcome; tx: string }> {
	const { settle, getTx } = captureTxSettle(t.net)
	const consensusAdapter = new TallynetConsensusAdapter({
		node: t.net.consensusNode(t.keyO),
		planLookup: (id) => t.discoveryAdapter.tallynetPlanFor(id),
		settle,
	})
	const commit = new LiftCommit({
		engine: consensusAdapter,
		state: new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn()),
		signer: identity().signer, // signs the ORIGINATOR's pledge; independent of the consensus voting keys
		policy: defaultLiftContractPolicy(),
	})
	const result = await commit.commit(plan, record, owned)
	return { result, tx: getTx() }
}

/** The originator's O → B → C LiftRecord (`ob` F 300, `bc` S 1500) + its two owned strands. */
function triangleRecord(mintedSession: string): { record: LiftRecord; strandOB: InMemoryTally; strandBC: InMemoryTally; ownedOB: OwnedEdge; ownedBC: OwnedEdge } {
	const edges = buildRecordEdges(mintedSession, [
		{ liftId: 'edge-ob', linkId: 'ob', issuer: 'F', units: 300n },
		{ liftId: 'edge-bc', linkId: 'bc', issuer: 'S', units: 1500n },
	])
	const record: LiftRecord = { sessionCode: mintedSession, transactionCode: 'placeholder', edges }
	const strandOB = new InMemoryTally('cid-ob', 'ob')
	const strandBC = new InMemoryTally('cid-bc', 'bc')
	const ownedOB: OwnedEdge = { liftId: 'edge-ob', linkId: 'ob', strand: strandOB, issuer: 'F', units: 300n, date: DATE, expiry: EXPIRY }
	const ownedBC: OwnedEdge = { liftId: 'edge-bc', linkId: 'bc', strand: strandBC, issuer: 'S', units: 1500n, date: DATE, expiry: EXPIRY }
	return { record, strandOB, strandBC, ownedOB, ownedBC }
}

/* ──────────────────────────────────────────────────────────────────────────────
 * Scenario 1 — a circular clearing lift (consensus + settlement; discovery deferred)
 * ────────────────────────────────────────────────────────────────────────────── */

describe('lift e2e scenario 1 — a circular clearing lift settles by voter majority', () => {
	it('A—B—C—A, all cooperative, A the sole voter: the loop closes on A and every ring strand finalises', async () => {
		// This drives consensus + settlement over a hand-built `net.buildLift` RING, not through
		// `agent.discover`: real circular discovery through the adapter now routes a real loop (see
		// `discovery-adapter.test.ts`), but binding a discovered loop into `proceed` end to end is the
		// `tallynet-bind-engines` hand-off, so this scenario isolates the consensus + settlement half. It is the
		// `deadbeat.test.ts` "circular ring A—B—C—A" test made fully cooperative (its `silentAfterPromise`
		// dropped), so the commit reaches every node instead of leaving silent B pending.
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
		// Pledge signers are independent of the consensus voting keys (a pledge signature is never re-verified).
		const signerA = identity().signer
		const signerB = identity().signer
		// A issues L_AB and L_CA (its two ring strands); B issues L_BC; C issues nothing. Each rides its
		// issuer's phase-1 promise, so a cooperating partner can finalise an un-pre-pledged shared strand.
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
			// NO silentAfterPromise — every node cooperates.
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(11) })
		const recordEdges: RecordEdge[] = [
			recordEdgeFor('L_AB', strandAB, 300n, sessionCode),
			recordEdgeFor('L_BC', strandBC, 500n, sessionCode),
			recordEdgeFor('L_CA', strandCA, 200n, sessionCode),
		]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER] }, // A is the sole voter — a majority of one
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
		]
		const route = ['A', 'B', 'C', 'A'] // the loop closes on A: originator == payee
		expect(route[0]).toBe(route[route.length - 1])

		const { record } = net.buildLift({ members, route, payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		// All cooperative ⇒ A commits and the commit propagates to BOTH ring neighbours (over `ab` and `ca`),
		// so every node commits — unlike the deadbeat template, where silent B stayed `pending`.
		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'commit', 'commit'])

		const servedA = await net.consensusNode('A').serveRecord(tx)
		const servedC = await net.consensusNode('C').serveRecord(tx)
		expect(servedA).toBeDefined()
		expect(servedC).toBeDefined()

		// A finalises its own (A,B) and (C,A) strands from its own carried pledges; C finalises (B,C) from B's.
		const rAB = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedAB], new Map(), POLICY, noop)
		const rCA = await applyResolution({ sessionCode, transactionCode: tx, edges: servedA!.payload.edges, decision: 'commit', evidence: servedA! }, [ownedCA], new Map(), POLICY, noop)
		const rBC = await applyResolution({ sessionCode, transactionCode: tx, edges: servedC!.payload.edges, decision: 'commit', evidence: servedC! }, [ownedBC], new Map(), POLICY, noop)
		expect([rAB, rCA, rBC].map((r) => r.edges[0].applied)).toEqual(['finalized', 'finalized', 'finalized'])

		// Settled balances move (stock-perspective: issuer `F` → +units).
		expect(strandAB.settledBalance()).toBe(300n)
		expect(strandBC.settledBalance()).toBe(500n)
		expect(strandCA.settledBalance()).toBe(200n)

		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

/* ──────────────────────────────────────────────────────────────────────────────
 * Scenario 2 — a phase-2 refuser ⇒ a genuine void: every promiser releases
 * ────────────────────────────────────────────────────────────────────────────── */

describe('lift e2e scenario 2 — a refusing voter voids the whole route and every promiser releases', () => {
	it('O → B → C over real discovery, C the sole voter signing NC: O voids, both strands release, nothing settles', async () => {
		const liftId = 'e2e-void-1'
		// C self-votes (sole voter) AND refuses to commit (`shouldCommit: () => false` ⇒ it signs NC). A sole
		// payee-voter voting NC is a strict NC majority (1 of 1), so the route genuinely VOIDS. Every other
		// node cooperates. Discovery is unaffected by the refusal — it still finds O → B → C.
		const t = keyedTriangle({
			selfVotes: ({ keyC }) => (n) => n === keyC,
			resourceFor: ({ keyC }) => (n) => (n === keyC ? refuser() : cooperative()),
		})

		const outcome = await discoverPayment(t, liftId, t.keyC)
		expect(outcome.found).toBe(true)
		if (!outcome.found) {
			throw new Error('scenario 2: discovery found no viable route')
		}
		expect(voterCount(t, liftId)).toBe(1) // C is the sole voter

		const mintedSession = t.discoveryAdapter.tallynetPlanFor(liftId)!.sessionCode
		const { record, strandOB, strandBC, ownedOB, ownedBC } = triangleRecord(mintedSession)

		// ── Originator O: pledge `ob`, run consensus → VOID, release. ────────────────────────────────────
		const { result, tx } = await runCommit(t, outcome.plan, record, [ownedOB])
		expect(result.committed).toBe(false)
		expect(result.committed === false && result.reason).toBe('voided')
		expect(await t.net.consensusNode(t.keyO).outcome(tx)).toBe('void') // a GENUINE NC majority, not a pending-mapped-to-void
		expect(strandOB.settledBalance()).toBe(0n)
		expect(strandOB.reservedBalance()).toBe(0n) // reservation released, back to its pre-pledge value (0)

		// ── Participant B: its edge releases too (every promiser releases). ──────────────────────────────
		await pledgeEdge(ownedBC, identity().signer)
		expect(strandBC.reservedBalance()).toBe(-1500n) // issuer `S` reserves −1500 while pledged
		const servedB = await t.net.consensusNode(t.keyB).serveRecord(tx)
		expect(servedB).toBeDefined()
		const liftRecordB: LiftRecord = { sessionCode: mintedSession, transactionCode: tx, edges: servedB!.payload.edges, decision: 'void', evidence: servedB! }
		const pB = new LiftParticipant(noop, POLICY)
		pB.register(ownedBC)
		const rB = await pB.ingest(liftRecordB)
		expect(rB.edges.map((e) => e.applied)).toEqual(['voided'])
		expect(strandBC.settledBalance()).toBe(0n)
		expect(strandBC.reservedBalance()).toBe(0n) // reservation released

		expect(t.net.clock.pendingTimers).toBe(0)
		expect(t.net.deliveryErrors).toEqual([])
	})
})

/* ──────────────────────────────────────────────────────────────────────────────
 * Scenario 3 — voter-set sizes (1 / 3 commit; a 2-voter split stays pending)
 * ────────────────────────────────────────────────────────────────────────────── */

describe('lift e2e scenario 3 — voter-set sizes', () => {
	it('ONE voter commits: O → B → C over real discovery, C the sole self-voter ⇒ commit, the source strand moves', async () => {
		const liftId = 'e2e-voters-1'
		const t = keyedTriangle({ selfVotes: ({ keyC }) => (n) => n === keyC })

		const outcome = await discoverPayment(t, liftId, t.keyC)
		expect(outcome.found).toBe(true)
		if (!outcome.found) {
			throw new Error('scenario 3 (1 voter): discovery found no viable route')
		}
		expect(voterCount(t, liftId)).toBe(1)

		const mintedSession = t.discoveryAdapter.tallynetPlanFor(liftId)!.sessionCode
		const { record, strandOB, ownedOB } = triangleRecord(mintedSession)
		const { result, tx } = await runCommit(t, outcome.plan, record, [ownedOB])

		expect(result.committed).toBe(true)
		expect(await t.net.consensusNode(t.keyO).outcome(tx)).toBe('commit')
		expect(strandOB.settledBalance()).toBe(300n) // the originator's source edge finalised (+300)
		expect(t.net.clock.pendingTimers).toBe(0)
		expect(t.net.deliveryErrors).toEqual([])
	})

	it('THREE voters commit: O (self-voting originator), B and C all self-vote, all cooperative ⇒ 3/3 commit', async () => {
		const liftId = 'e2e-voters-3'
		// O self-votes via the adapter's own `findAddress.self` ([P,V]); B and C self-vote via the network
		// predicate. C (the terminus) conveys its self-vote through B's `peerMatch` — the predicate handles that.
		const t = keyedTriangle({ originSelfVotes: true, selfVotes: ({ keyB, keyC }) => (n) => n === keyB || n === keyC })

		const outcome = await discoverPayment(t, liftId, t.keyC)
		expect(outcome.found).toBe(true)
		if (!outcome.found) {
			throw new Error('scenario 3 (3 voters): discovery found no viable route')
		}
		expect(voterCount(t, liftId)).toBe(3) // O, B, C

		const mintedSession = t.discoveryAdapter.tallynetPlanFor(liftId)!.sessionCode
		const { record, strandOB, ownedOB } = triangleRecord(mintedSession)
		const { result, tx } = await runCommit(t, outcome.plan, record, [ownedOB])

		expect(result.committed).toBe(true)
		expect(await t.net.consensusNode(t.keyO).outcome(tx)).toBe('commit')
		expect(strandOB.settledBalance()).toBe(300n)
		expect(t.net.clock.pendingTimers).toBe(0)
		expect(t.net.deliveryErrors).toEqual([])
	})

	it('a TWO-voter set split 1 commit / 1 no-commit settles NOWHERE — a clean pending, not a released void', async () => {
		// line A—B—C, A and B both voters. B refuses (signs NC); A cooperates (signs C). Over W=2 the strict-
		// majority floor is `count·2 > 2 ⇒ count ≥ 2`, so 1C / 1NC reaches NEITHER a commit nor a void majority
		// → `pending`. Mirrors the passing tallysim proof `voter-harness.test.ts` "a 2-voter set split … ⇒
		// pending" and the unit `commit.test.ts` "a voter set of two never settles on a 1C/1NC tie".
		//
		// Driven over `net.buildLift` (clock control) to idle with the DEFAULT `recoveryGiveupMs`: `runUntilIdle`
		// fires the deadline + every recovery tick. At the deadline a voter that already voted `C` does NOT flip
		// to `NC` (participant.ts `onDeadline`), so the tie holds `pending`; past `recoveryGiveupMs` each loop
		// ABANDONS (`onRecoveryTick` → `clearRecoveryState` clears its timers), leaving the record `pending` with
		// resources held and NO timer leaked — so BOTH `outcome === 'pending'` and `pendingTimers === 0` hold.
		const graph: NetworkGraph<WireTerms> = {
			nodes: ['A', 'B', 'C'],
			links: [
				{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
				{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
			],
		}
		const strandAB = new InMemoryTally('cid-ab', 'ab')
		const strandBC = new InMemoryTally('cid-bc', 'bc')
		const net = new InMemoryNetwork<WireTerms, TrxPayload>({
			graph,
			clock: new VirtualClock(),
			baseSeed: 1,
			invertTerms: (t) => t,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor: (name) => (name === 'B' ? refuser() : cooperative()), // B signs NC; A (and C) cooperate
			// DEFAULT recoveryGiveupMs — the tallysim split test RAISED it to prevent abandonment; here we WANT
			// the loops to abandon so `pendingTimers` reaches 0.
		})

		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(23) })
		const recordEdges: RecordEdge[] = [recordEdgeFor('L_AB', strandAB, 300n, sessionCode), recordEdgeFor('L_BC', strandBC, 500n, sessionCode)]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER] }, // voter #1 (also the originator)
			{ name: 'B', roles: [PART, VOTER] }, // voter #2 (the refuser)
			{ name: 'C', roles: [PART] },
		]
		const { record } = net.buildLift({ members, route: ['A', 'B', 'C'], payload: { edges: recordEdges }, sessionCode })
		const tx = record.transactionCode

		await net.consensusNode('A').start(record)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['A', 'B'], tx)).toEqual(['pending', 'pending']) // the tie — a clean third outcome
		// A `pending` lift produces no commit/void majority, so there is nothing to settle — money cannot move.
		expect(strandAB.settledBalance()).toBe(0n)
		expect(strandBC.settledBalance()).toBe(0n)
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})
