/**
 * The first end-to-end test of the bound lift stack: one real multi-party credit payment driven
 * through the WHOLE pipeline over tallynet's in-memory network — discovery → consensus → settlement —
 * with nothing scripted. Where `discovery-adapter.test.ts` proves the discovery half over a real
 * `DiscoveryNode` and `consensus-adapter.test.ts` proves the consensus→settlement half over a real
 * `ConsensusNode` (from a HAND-BUILT plan), this file closes the one gap neither covers: the
 * discovery→consensus hand-off, where the plan `LiftCommit` commits comes from REAL discovery rather
 * than being assembled by hand.
 *
 * ── The names==keys device (the hand-off's keystone) ───────────────────────────────────────────────
 * The consensus adapter drives `node.proceed` directly from the stashed discovery plan with NO
 * name→key translation (unlike `net.proceed`/`net.mintFromPlan`, which translate). Discovery keys plan
 * members by node NAME; consensus keys them by ed25519 member KEY. To make those two spaces identical
 * we generate the keypairs first and use each node's base64url public key string AS its graph node
 * name. Then `net.memberKey(name) === name` (asserted once at the top before anything relies on it),
 * so the real-discovery plan is already in key space and feeds `node.proceed` unchanged — identical in
 * shape to the hand-built plan `consensus-adapter.test.ts` already commits.
 *
 * Crypto note (as in the two sibling tests): the tallynet `Signer`/`Verifier` are built from
 * taleus-core's own ed25519 crypto (`../crypto`) — the curve + default sha256 hasher tallynet signs the
 * record digest with — so the Taleus voter-majority check reproduces the exact signed bytes. The per-
 * party PLEDGE signers (`identity()`) are separate keys; a pledge's own issuer signature is never re-
 * verified by the voter check, so it need only round-trip its fields.
 *
 * The exported helpers at the top are the shared E2E plumbing the scenario groups in
 * `9.26-tallynet-lift-e2e-scenarios` reuse (they may be lifted into `test-harness.ts` when that ticket
 * needs them from a second file; kept here for now so the happy path stays self-contained).
 */

import {
	makeNonce,
	MemberTypes,
	MemoryParticipantStore,
	nobleHasher,
	type FindAddressFunc,
	type FindResult,
	type Signer,
	type Verifier,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign, verify } from '../crypto/index.js'
import { LiftCommit, LiftParticipant, pledgeEdge, type LiftRecord, type OwnedEdge, type RecordEdge } from './commit.js'
import { TallynetConsensusAdapter, type TrxPayload } from './consensus-adapter.js'
import { defaultLiftContractPolicy } from './contract-policy.js'
import { publicKeyText } from './digest.js'
import { LiftAgent, LiftJournalOriginatorState } from './agent.js'
import type { LiftQuery } from './discovery.js'
import { TallynetDiscoveryAdapter } from './discovery-adapter.js'
import { encodeQueryTerms, type WireLiftTerms, type WireTerms } from './lift-wire-terms.js'
import { identity, InMemoryLiftJournalStore, InMemoryTally } from './test-harness.js'

/* ── Shared E2E constants + plumbing (reused by 9.26) ──────────────────────────── */

// NOTE: these are exported for 9.26 to reuse. Importing them from THIS file (`./e2e.test.js`) also
// re-executes its `describe`/`it`, so the happy path would run a second time inside 9.26's suite. Before
// 9.26 imports them, lift this block into a non-`.test` helper module (e.g. test-harness.ts) so the
// shared plumbing carries no test registration. Harmless until that import exists.

export const DATE = '2026-07-13'
export const EXPIRY = '2026-07-20'
/** The settlement-anchor key a pledge binds (not a voting referee). The strand never checks it. */
export const ANCHOR = 'anchor-key'
export const noop = (): void => {}
export const POLICY = defaultLiftContractPolicy()

/** A real ed25519 verifier over taleus-core's crypto (a malformed input is `false`, never a throw). */
export const VERIFIER: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return verify(publicKey, digest, signature)
		} catch {
			return false
		}
	},
}

/** A CHIP `L`-intent wire term advertising `free` capacity — a fine single-denomination `wireLift`. */
export function wireLift(free: bigint): WireLiftTerms {
	return encodeQueryTerms('CHIP', 1, free)
}

/** A monotonic string clock so journal timestamps are deterministic. */
export function clockFn(): () => string {
	let t = 0
	return () => `t${t++}`
}

/** One graph node whose NAME is its base64url ed25519 public key (the names==keys device). */
export interface KeyedNode {
	/** The node name == its consensus member key == `publicKeyText(keypair.publicKey)`. */
	name: string
	signer: Signer
}

/** Generate a keypair and surface it as a {@link KeyedNode}: name = base64url public key, with its signer. */
export function makeKeyedNode(): KeyedNode {
	const kp = generateKeyPair()
	return { name: publicKeyText(kp.publicKey), signer: { publicKey: kp.publicKey, sign: (digest) => sign(kp.secretKey, digest) } }
}

/** A `signerFor(name)` over a set of keyed nodes — names==keys, so the lookup is by the node's own key. */
export function signerForNodes(nodes: KeyedNode[]): (name: string) => Signer {
	const byName = new Map(nodes.map((n) => [n.name, n.signer]))
	return (name) => {
		const signer = byName.get(name)
		if (!signer) {
			throw new Error(`signerForNodes: no signer for node ${name}`)
		}
		return signer
	}
}

/** The `settle` seam that captures the REAL minted transaction code while draining the clock to quiescence. */
export function captureTxSettle(net: InMemoryNetwork<WireTerms, TrxPayload>): { settle: (tx: string) => Promise<void>; getTx: () => string } {
	let captured: string | undefined
	return {
		settle: (tx) => {
			captured = tx
			return net.clock.runUntilIdle()
		},
		getTx: () => {
			if (captured === undefined) {
				throw new Error('captureTxSettle: settle was never called (no transaction code captured)')
			}
			return captured
		},
	}
}

/** One record edge spec: its pledge id, the real route link id (→ nonce), issuer side and units. */
export interface RecordEdgeSpec {
	liftId: string
	linkId: string
	issuer: 'S' | 'F'
	units: bigint
}

/** Build the record edges for a route, deriving each nonce from the MINTED session + its link id. */
export function buildRecordEdges(mintedSession: string, specs: RecordEdgeSpec[]): RecordEdge[] {
	return specs.map((spec) => ({
		liftId: spec.liftId,
		nonce: makeNonce(mintedSession, spec.linkId, nobleHasher),
		issuer: spec.issuer,
		units: spec.units.toString(),
		date: DATE,
		expiry: EXPIRY,
	}))
}

/* ── The happy-path payment ────────────────────────────────────────────────────── */

const AMOUNT = 1500n
const FREE = 10_000n // well above the payment amount, so real discovery finds a viable route

describe('lift e2e — a real multi-party credit payment O → B → C', () => {
	it('discovers a route, settles it by voter majority (payee C self-votes), and moves the settled balances', async () => {
		// ── Nodes & graph: node NAME == consensus member KEY (names==keys) ──────────────────────────
		const O = makeKeyedNode()
		const B = makeKeyedNode()
		const C = makeKeyedNode()
		const keyO = O.name
		const keyB = B.name
		const keyC = C.name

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
			selfVotes: (n) => n === keyC, // the payee is the sole `[P,V]` voter, folded organically into the plan
		})

		// FIRST: the whole hand-off rests on the node name equalling tallynet's computed member key. Confirm
		// taleus-core's `publicKeyText` and tallynet's `bytesToBase64url` agree before relying on it.
		expect(net.memberKey(keyO)).toBe(keyO)
		expect(net.memberKey(keyB)).toBe(keyB)
		expect(net.memberKey(keyC)).toBe(keyC)

		// ── Originator discovery (the ADAPTER's own node — NOT net's unused discovery node for O) ────
		const liftId = 'e2e-happy-1'
		const findAddress: FindAddressFunc<WireTerms, TrxPayload> = (query) =>
			Promise.resolve<FindResult<WireTerms, TrxPayload>>({
				self: { member: { types: [MemberTypes.participant], address: { key: keyO } } },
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
			// single denomination (CHIP) ⇒ omit `quotes`
		})
		const agent = new LiftAgent({
			engine: discoveryAdapter,
			state: new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn()),
			referee: { key: ANCHOR },
		})

		const query: LiftQuery = {
			liftId,
			sessionCode: 'corr-1', // a pure correlation id; TallyNet mints its own session code (WRINKLE 1)
			kind: 'payment',
			amount: AMOUNT,
			payeeDenom: 'CHIP',
			payeeDivisor: 1,
			date: DATE,
			payeeKey: keyC,
		}
		const discoverP = agent.discover(query)
		await net.clock.runUntilIdle()
		const outcome = await discoverP

		expect(outcome.found).toBe(true)
		if (!outcome.found) {
			throw new Error('e2e: discovery found no viable route')
		}
		expect(outcome.source.units).toBe(AMOUNT) // 1:1 single-denomination accumulation
		expect(outcome.plan.edges).toHaveLength(2)
		expect(outcome.plan.edges[0].linkId).toBe('ob') // originator owns its own source edge
		expect(outcome.plan.edges[1].linkId).toBeUndefined() // every other edge is anonymized (nonce only)

		// ── The D2 hand-off invariant: the plan's edge nonces ARE makeNonce(mintedSession, routeLinkId) ──
		const stash = discoveryAdapter.tallynetPlanFor(liftId)
		expect(stash).toBeDefined()
		const mintedSession = stash!.sessionCode
		expect(mintedSession).toBeTruthy()
		expect(mintedSession).not.toBe('corr-1') // the MINTED code, not the correlation id
		const routeLinkIds = ['ob', 'bc']
		routeLinkIds.forEach((linkId, i) => {
			expect(outcome.plan.edges[i].nonce).toBe(makeNonce(mintedSession, linkId, nobleHasher))
		})

		// ── Build the LiftRecord (no production helper exists — assemble it here) ───────────────────
		// Issuers chosen so the deltas are assertable: `ob` F 300 (→ +300 on strandOB), `bc` S 1500 (→ −1500 on strandBC).
		const edges = buildRecordEdges(mintedSession, [
			{ liftId: 'edge-ob', linkId: 'ob', issuer: 'F', units: 300n },
			{ liftId: 'edge-bc', linkId: 'bc', issuer: 'S', units: 1500n },
		])
		const liftRecord: LiftRecord = { sessionCode: mintedSession, transactionCode: 'placeholder', edges }

		// ── Strands & owned edges (one shared InMemoryTally per tally) ──────────────────────────────
		const strandOB = new InMemoryTally('cid-ob', 'ob')
		const strandBC = new InMemoryTally('cid-bc', 'bc')
		const ownedOB: OwnedEdge = { liftId: 'edge-ob', linkId: 'ob', strand: strandOB, issuer: 'F', units: 300n, date: DATE, expiry: EXPIRY }
		const ownedBC: OwnedEdge = { liftId: 'edge-bc', linkId: 'bc', strand: strandBC, issuer: 'S', units: 1500n, date: DATE, expiry: EXPIRY }

		// ── Commit (originator) — capture the REAL tx through the consensus adapter's `settle` seam ──
		const { settle, getTx } = captureTxSettle(net)
		const consensusAdapter = new TallynetConsensusAdapter({
			node: net.consensusNode(keyO), // O's consensus node (its discovery node above is the adapter's own, separate)
			planLookup: (id) => discoveryAdapter.tallynetPlanFor(id),
			settle,
		})
		const commit = new LiftCommit({
			engine: consensusAdapter,
			state: new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn()),
			signer: identity().signer, // signs the ORIGINATOR's pledge; independent of the consensus voting keys
			policy: defaultLiftContractPolicy(),
		})
		const result = await commit.commit(outcome.plan, liftRecord, [ownedOB])

		expect(result.committed).toBe(true)
		const tx = getTx()
		expect(tx).not.toBe('placeholder') // the REAL minted transaction code
		expect(await net.consensusNode(keyO).outcome(tx)).toBe('commit')
		expect(strandOB.settledBalance()).toBe(300n) // originator's source edge finalized (+300)

		// ── Participants B and C ingest the served record ───────────────────────────────────────────
		// B owns `bc` (B is the issuer here). Pre-pledge it locally, then ingest C's majority over B's served record.
		const servedB = await net.consensusNode(keyB).serveRecord(tx)
		expect(servedB).toBeDefined()
		const liftRecordB: LiftRecord = { sessionCode: mintedSession, transactionCode: tx, edges: servedB!.payload.edges, decision: 'commit', evidence: servedB! }

		await pledgeEdge(ownedBC, ANCHOR, identity().signer)
		const pB = new LiftParticipant(noop, POLICY)
		pB.register(ownedBC)
		const rB = await pB.ingest(liftRecordB)
		expect(rB.edges.map((e) => e.applied)).toEqual(['finalized'])
		expect(strandBC.settledBalance()).toBe(-1500n) // payee-side settlement (−1500)

		// C shares the SAME strand object for `bc`. Both partners of a tally may settle it — idempotently,
		// with no double movement. C ingests its own served record and finds `bc` already finalized.
		const servedC = await net.consensusNode(keyC).serveRecord(tx)
		expect(servedC).toBeDefined()
		const liftRecordC: LiftRecord = { sessionCode: mintedSession, transactionCode: tx, edges: servedC!.payload.edges, decision: 'commit', evidence: servedC! }
		const ownedBC_C: OwnedEdge = { liftId: 'edge-bc', linkId: 'bc', strand: strandBC, issuer: 'S', units: 1500n, date: DATE, expiry: EXPIRY }
		const pC = new LiftParticipant(noop, POLICY)
		pC.register(ownedBC_C)
		const rC = await pC.ingest(liftRecordC)
		expect(rC.edges.map((e) => e.applied)).toEqual(['skipped-idempotent'])
		expect(strandBC.settledBalance()).toBe(-1500n) // unchanged — no double movement
		expect(strandBC.finalizedLedger).toHaveLength(1)

		// ── End-of-test cleanliness ─────────────────────────────────────────────────────────────────
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})
