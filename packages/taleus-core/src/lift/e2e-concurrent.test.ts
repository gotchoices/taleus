/**
 * Scenario 4 (its own file): several credit payments driven over ONE `InMemoryNetwork` + ONE
 * `VirtualClock` each settle to their OWN outcome and balances, with no cross-contamination between
 * them. This is the "multiple lifts share one network" acceptance case; scenarios 1–3 (circular,
 * refuser-void, voter-set sizes) live in `e2e-scenarios.test.ts`, and the happy-path single payment in
 * `e2e.test.ts`. All three (and this file) layer on the shared E2E plumbing in `test-harness.ts`.
 *
 * ── What "no cross-contamination" means here ───────────────────────────────────────────────────────
 * Two lifts run over the same originator node O, to two DIFFERENT payees down two DISJOINT routes:
 *
 *     O ── B ── C     (lift "to C": commits — C is a sole, cooperative voter)
 *     O ── D ── E     (lift "to E": voids   — E is a sole voter that refuses, signing NC)
 *
 * Every piece of per-lift state is correlated STRICTLY by `liftId` (the discovery adapter's stash is a
 * `Map<liftId, StashedDiscovery>`) and by `transactionCode` (the consensus node tracks many transactions
 * keyed by the minted code). The two lifts therefore share:
 *   - one `InMemoryNetwork` + one `VirtualClock`,
 *   - one `TallynetDiscoveryAdapter` for O (its per-call `activeCallbacks` are stateless, so it can serve
 *     multiple lifts — see the adapter's own NOTE on that field), and
 *   - one consensus node for O (`net.consensusNode(keyO)` is cached per name, so both lifts drive the
 *     SAME node object),
 * while each lift gets its OWN `query.liftId`, its OWN minted session code, its OWN `LiftCommit` + its OWN
 * `TallynetConsensusAdapter`, and its OWN settlement strands. The test proves the two settle to different
 * outcomes (commit vs void) and different balances with zero bleed across those shared objects.
 *
 * ── Driving structure: sequential-but-shared (not truly parallel) ──────────────────────────────────
 * Concurrent discovery on one adapter is SUPPORTED, but a truly-parallel drive over one shared
 * `VirtualClock` (interleaving two searches' timers in one `runUntilIdle`) is a determinism hazard. So
 * this test drives the two payments sequentially within the one test — it discovers BOTH lifts first
 * (proving the `liftId`-keyed stash holds two live entries with distinct minted sessions at once), THEN
 * commits each — all over the shared `net` + clock + adapter. Sequential-but-shared cleanly proves the
 * `liftId`-keyed stash and `transactionCode`-keyed consensus do not bleed, without the parallel-clock
 * hazard. Discovering both before committing either is a STRONGER no-bleed proof than discover-commit-
 * discover-commit: it forces the stash to hold both entries simultaneously, so committing the first lift
 * AFTER the second lift's discovery proves that second discovery did not corrupt the first's stash entry.
 *
 * ── Scope (kept deliberately tight) ────────────────────────────────────────────────────────────────
 * Each lift settles only the ORIGINATOR's own source edge via `LiftCommit` (as scenario 3's 1-voter
 * commit case does) — it does not also hand-ingest the far participant strands. The three channels a
 * bleed could travel are the stash (keyed by `liftId`), the consensus node (keyed by `transactionCode`),
 * and the per-session nonce map; asserting distinct minted sessions, distinct transaction codes with
 * their own outcomes on the shared O node, and each originator strand moving only by its own lift's
 * amount covers all three. Single denomination only (`CHIP` every hop via `wireLift`);
 * `feat-tallynet-multi-denomination` is deferred.
 *
 * Crypto + names==keys notes are exactly as in `e2e.test.ts`: the tallynet `Signer`/`Verifier` are built
 * from taleus-core's own ed25519 crypto so the voter-majority check reproduces the exact signed bytes,
 * and every graph node is named by its own base64url public key, so each discovery plan is already in
 * consensus-key space and feeds `node.proceed` unchanged.
 */

import {
	MemberTypes,
	MemoryParticipantStore,
	nobleHasher,
	type FindAddressFunc,
	type FindResult,
	type MemberType,
	type TrxParticipantResource,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type NetworkGraph } from 'tallynet/testing'

import { LiftAgent, LiftJournalOriginatorState } from './agent.js'
import { LiftCommit, type CommitOutcome, type LiftRecord, type OwnedEdge } from './commit.js'
import { TallynetConsensusAdapter, type TrxPayload } from './consensus-adapter.js'
import { defaultLiftContractPolicy } from './contract-policy.js'
import type { LiftQuery } from './discovery.js'
import { TallynetDiscoveryAdapter } from './discovery-adapter.js'
import type { WireTerms } from './lift-wire-terms.js'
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
	signerForNodes,
	VERIFIER,
	wireLift,
} from './test-harness.js'

const VOTER: MemberType = MemberTypes.voter

const FREE = 10_000n // well above each payment amount, so real discovery finds a viable route on each arm

// NOTE: `cooperative`/`refuser` are copied from `e2e-scenarios.test.ts` (they are not exported from
// `test-harness.ts`). Second copy — if a third test needs them, lift the pair into `test-harness.ts`.
/** A cooperative consensus resource (promises + releases, holds nothing, signs `C`). */
function cooperative(): TrxParticipantResource<WireTerms, TrxPayload> {
	return { promise: () => {}, release: () => {} }
}

/** A refusing consensus resource: cooperative except it signs `NC` (`shouldCommit: () => false`). */
function refuser(): TrxParticipantResource<WireTerms, TrxPayload> {
	return { promise: () => {}, release: () => {}, shouldCommit: () => false }
}

/**
 * The two-route shared network: O is the common originator; C and E are two different payees down two
 * disjoint 2-hop routes (O—B—C and O—D—E). C self-votes and cooperates (its lift commits); E self-votes
 * and refuses (its lift voids). One discovery adapter + one agent for O serve both lifts.
 */
interface TwoRouteNet {
	net: InMemoryNetwork<WireTerms, TrxPayload>
	keyO: string
	keyC: string
	keyE: string
	discoveryAdapter: TallynetDiscoveryAdapter<TrxPayload>
	agent: LiftAgent
}

function twoRouteNet(): TwoRouteNet {
	const O = makeKeyedNode()
	const B = makeKeyedNode()
	const C = makeKeyedNode()
	const D = makeKeyedNode()
	const E = makeKeyedNode()
	const keyO = O.name
	const keyB = B.name
	const keyC = C.name
	const keyD = D.name
	const keyE = E.name

	const graph: NetworkGraph<WireTerms> = {
		nodes: [keyO, keyB, keyC, keyD, keyE],
		links: [
			{ id: 'ob', node1: keyO, node2: keyB, intents: { L: wireLift(FREE) } },
			{ id: 'bc', node1: keyB, node2: keyC, intents: { L: wireLift(FREE) } },
			{ id: 'od', node1: keyO, node2: keyD, intents: { L: wireLift(FREE) } },
			{ id: 'de', node1: keyD, node2: keyE, intents: { L: wireLift(FREE) } },
		],
	}
	const net = new InMemoryNetwork<WireTerms, TrxPayload>({
		graph,
		clock: new VirtualClock(),
		baseSeed: 1,
		invertTerms: (t) => t, // consensus never reads adjacency terms; inversion is a discovery concern
		signerFor: signerForNodes([O, B, C, D, E]),
		verifier: VERIFIER,
		selfVotes: (n) => n === keyC || n === keyE, // each payee is its own sole `[P,V]` voter, one per route
		resourceFor: (n) => (n === keyE ? refuser() : cooperative()), // E refuses ⇒ its lift voids; everyone else cooperates
	})

	// The whole hand-off rests on every node name equalling tallynet's computed member key (names==keys).
	for (const key of [keyO, keyB, keyC, keyD, keyE]) {
		expect(net.memberKey(key)).toBe(key)
	}

	// O's own self + the two source links it advertises (`ob` toward C's route, `od` toward E's route). One
	// adapter, one `findAddress`, serves both lifts — the target key in each query picks out the route (the
	// off-route arm explores to a dead end and contributes no plan for that payee).
	const findAddress: FindAddressFunc<WireTerms, TrxPayload> = (query) =>
		Promise.resolve<FindResult<WireTerms, TrxPayload>>({
			self: { member: { types: [MemberTypes.participant], address: { key: keyO } } },
			selfIsMatch: query.target.address.key === keyO,
			candidates: [
				{ id: 'ob', intents: { L: wireLift(FREE) } },
				{ id: 'od', intents: { L: wireLift(FREE) } },
			],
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
	return { net, keyO, keyC, keyE, discoveryAdapter, agent }
}

/** Run one `payment` discovery O → payee to quiescence over the shared clock, and return the agent's outcome. */
async function discoverPayment(t: TwoRouteNet, liftId: string, payeeKey: string, amount: bigint) {
	const query: LiftQuery = {
		liftId,
		sessionCode: 'corr', // a pure correlation id; TallyNet mints its own session code per discover
		kind: 'payment',
		amount,
		payeeDenom: 'CHIP',
		payeeDivisor: 1,
		date: DATE,
		payeeKey,
	}
	const discoverP = t.agent.discover(query)
	await t.net.clock.runUntilIdle()
	return discoverP
}

/** The number of `[*,V]` voters the stashed discovery plan folded for `liftId` (the voter-set size under test). */
function voterCount(t: TwoRouteNet, liftId: string): number {
	const stash = t.discoveryAdapter.tallynetPlanFor(liftId)
	expect(stash).toBeDefined()
	return stash!.candidates[0].plan.members.filter((m) => m.types.includes(VOTER)).length
}

/**
 * Drive `LiftCommit.commit` for one lift over the SHARED originator consensus node, capturing the minted
 * tx. Each call builds its OWN `LiftCommit` + `TallynetConsensusAdapter` (per the ticket), both pointing at
 * `net.consensusNode(keyO)` — the one node serving every lift.
 */
async function runCommit(t: TwoRouteNet, plan: LiftPlan, record: LiftRecord, owned: OwnedEdge[]): Promise<{ result: CommitOutcome; tx: string }> {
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

/** One lift's originator-side record + its source strand/owned edge (the far edge rides the payload only). */
function routeRecord(
	mintedSession: string,
	o: { sourceLiftId: string; sourceLinkId: string; sourceUnits: bigint; farLiftId: string; farLinkId: string; farUnits: bigint },
): { record: LiftRecord; sourceStrand: InMemoryTally; ownedSource: OwnedEdge } {
	const edges = buildRecordEdges(mintedSession, [
		{ liftId: o.sourceLiftId, linkId: o.sourceLinkId, issuer: 'F', units: o.sourceUnits },
		{ liftId: o.farLiftId, linkId: o.farLinkId, issuer: 'S', units: o.farUnits },
	])
	const record: LiftRecord = { sessionCode: mintedSession, transactionCode: 'placeholder', edges }
	const sourceStrand = new InMemoryTally(`cid-${o.sourceLinkId}`, o.sourceLinkId)
	const ownedSource: OwnedEdge = { liftId: o.sourceLiftId, linkId: o.sourceLinkId, strand: sourceStrand, issuer: 'F', units: o.sourceUnits, date: DATE, expiry: EXPIRY }
	return { record, sourceStrand, ownedSource }
}

describe('lift e2e scenario 4 — concurrent lifts share one network without cross-contamination', () => {
	it('two payments over one net + clock + adapter: the lift to C commits (+300), the lift to E voids (0), each by its own liftId/tx', async () => {
		const t = twoRouteNet()

		// ── Discover BOTH lifts first (over the shared adapter + clock), keyed by distinct liftIds ─────────
		const outcomeC = await discoverPayment(t, 'lift-to-C', t.keyC, 1500n)
		const outcomeE = await discoverPayment(t, 'lift-to-E', t.keyE, 900n)
		expect(outcomeC.found).toBe(true)
		expect(outcomeE.found).toBe(true)
		if (!outcomeC.found || !outcomeE.found) {
			throw new Error('scenario 4: discovery found no viable route for one of the two payments')
		}
		// Each arm accumulated its own payee amount 1:1 (single denomination); the two are distinct.
		expect(outcomeC.source.units).toBe(1500n)
		expect(outcomeE.source.units).toBe(900n)
		// Each route folded exactly its own sole payee-voter (C for one lift, E for the other).
		expect(voterCount(t, 'lift-to-C')).toBe(1)
		expect(voterCount(t, 'lift-to-E')).toBe(1)

		// ── The stash holds BOTH live entries at once, each keyed by its own liftId with its OWN minted ───
		// session (WRINKLE 1). Distinct sessions ⇒ discovering E did not overwrite or corrupt C's stash.
		const stashC = t.discoveryAdapter.tallynetPlanFor('lift-to-C')
		const stashE = t.discoveryAdapter.tallynetPlanFor('lift-to-E')
		expect(stashC).toBeDefined()
		expect(stashE).toBeDefined()
		expect(stashC!.sessionCode).not.toBe(stashE!.sessionCode)

		// ── Build each lift's own record against its OWN minted session, with distinct amounts/strands ────
		const { record: recordC, sourceStrand: strandOB, ownedSource: ownedOB } = routeRecord(stashC!.sessionCode, {
			sourceLiftId: 'c-ob',
			sourceLinkId: 'ob',
			sourceUnits: 300n, // the lift to C: originator's source edge +300 on commit
			farLiftId: 'c-bc',
			farLinkId: 'bc',
			farUnits: 1500n,
		})
		const { record: recordE, sourceStrand: strandOD, ownedSource: ownedOD } = routeRecord(stashE!.sessionCode, {
			sourceLiftId: 'e-od',
			sourceLinkId: 'od',
			sourceUnits: 700n, // the lift to E: a DIFFERENT amount on a DIFFERENT strand (voids ⇒ stays 0)
			farLiftId: 'e-de',
			farLinkId: 'de',
			farUnits: 900n,
		})

		// ── Commit each lift over the SAME originator node O (each with its own LiftCommit + adapter) ──────
		const { result: resultC, tx: txC } = await runCommit(t, outcomeC.plan, recordC, [ownedOB])
		const { result: resultE, tx: txE } = await runCommit(t, outcomeE.plan, recordE, [ownedOD])

		// ── Each settles to its OWN outcome ───────────────────────────────────────────────────────────────
		expect(resultC.committed).toBe(true) // C is a sole cooperative voter ⇒ commit
		expect(resultE.committed).toBe(false) // E is a sole voter signing NC ⇒ a genuine void
		expect(resultE.committed === false && resultE.reason).toBe('voided')

		// ── …correlated strictly by its own transactionCode, both tracked on the one shared O node ─────────
		expect(txC).not.toBe(txE)
		expect(await t.net.consensusNode(t.keyO).outcome(txC)).toBe('commit')
		expect(await t.net.consensusNode(t.keyO).outcome(txE)).toBe('void') // a genuine NC majority, not a pending-mapped-to-void

		// ── …and to its own balances, with no bleed between the two routes' strands ───────────────────────
		// The commit moved the C-route source strand by ITS amount; the void left the E-route strand at 0
		// with its reservation released. Checked AFTER both lifts ran: strandOB == 300 proves E's void did
		// not disturb it; strandOD == 0 proves C's commit did not finalise it.
		expect(strandOB.settledBalance()).toBe(300n)
		expect(strandOD.settledBalance()).toBe(0n)
		expect(strandOD.reservedBalance()).toBe(0n) // reservation released, back to its pre-pledge value (0)

		// ── Determinism: the shared clock drains fully and no push errored ────────────────────────────────
		expect(t.net.clock.pendingTimers).toBe(0)
		expect(t.net.deliveryErrors).toEqual([])
	})
})
