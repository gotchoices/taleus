/**
 * In-memory binding test for {@link TallynetConsensusAdapter}: drive a REAL tallynet
 * {@link ConsensusNode} through a live promise → commit → consensus run over an
 * {@link InMemoryNetwork} + {@link VirtualClock}, and prove the adapter maps the settled tallynet
 * decision back into the resolved {@link LiftRecord} shape `applyResolution` (src/lift/commit.ts)
 * already consumes. Where `commit.test.ts` drives settlement through the scripted double, these
 * scenarios run the actual consensus engine end to end — the whole point of this binding slice.
 *
 * The topology is the proven hand-built-plan shape from `tallynet`'s own
 * `consensus.test.ts` ("proceed starts a lift from a hand-built plan; it commits everywhere"): a
 * linear A—B—C route with C the sole `[participant, voter]`, reached over tally links (no contact
 * point needed). The tallynet route only produces the commit/void DECISION; the Taleus owned edges
 * + per-edge referee signatures are a separate concern the adapter bridges — so the number of owned
 * strands is independent of route length. The one coupling is the nonce hand-off: the `LiftPlan`'s
 * edge nonces must equal the stashed tallynet plan's path nonces (D2), so the adapter's `selectPlan`
 * matches the right candidate.
 *
 * Crypto note: the tallynet `Signer`/`Verifier` are built from taleus-core's own ed25519 crypto
 * (`../crypto`), the same curve tallynet verifies with — so no `@noble/curves` import is needed here.
 */

import {
	DEFAULT_CONSENSUS_METHOD,
	MemberTypes,
	generate,
	makeNonce,
	type DependentMember,
	type Link,
	type Plan,
	type Signer,
	type TrxParticipantResource,
	type UniQuery,
	type Verifier,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign, verify } from '../crypto/index.js'
import { applyResolution, pledgeEdge, type LiftRecord, type OwnedEdge, type RecordEdge } from './commit.js'
import { TallynetConsensusAdapter, type TrxPayload } from './consensus-adapter.js'
import type { CandidateRoute } from './discovery.js'
import type { StashedDiscovery } from './discovery-adapter.js'
import { encodeQueryTerms, type WireTerms } from './lift-wire-terms.js'
import { InMemoryTally, identity, referee } from './test-harness.js'
import type { LiftPlan } from './terms.js'

const DATE = '2026-07-13'
const EXPIRY = '2026-07-20'
const PART = MemberTypes.participant
const VOTER = MemberTypes.voter
const noop = (): void => {}

/** The L-intent wire terms every graph edge / plan link / query carries (consensus never reads them). */
const WIRE: WireTerms = encodeQueryTerms('CHIP', 1, 100n)

/** A—B—C, two tally links (`ab`, `bc`); C is the sole voter reached over the path. */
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

/** Per-name signer factory: one generated ed25519 identity per node name, cached so `memberKey` is stable. */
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

/** Build the consensus network. `resourceFor` lets a test inject a no-commit voter; default = cooperative. */
function makeNetwork(resourceFor?: (name: string) => TrxParticipantResource<WireTerms, TrxPayload>): InMemoryNetwork<WireTerms, TrxPayload> {
	return new InMemoryNetwork<WireTerms, TrxPayload>({
		graph: GRAPH,
		clock: new VirtualClock(),
		baseSeed: 1,
		invertTerms: (t) => t, // consensus never reads adjacency terms; inversion is a discovery concern
		signerFor: signerFactory(),
		verifier: VERIFIER,
		...(resourceFor ? { resourceFor } : {}),
	})
}

/**
 * Hand-build the tallynet `Plan`/`UniQuery`/`StashedDiscovery` for the A—B—C route over `sessionCode`,
 * mirroring `consensus.test.ts`'s `handPlan`. The returned `path` nonces are what the `LiftPlan` must echo.
 */
function buildTallynetStash(net: InMemoryNetwork<WireTerms, TrxPayload>, sessionCode: string): { stash: StashedDiscovery<TrxPayload>; path: Link<WireTerms>[] } {
	const members: DependentMember[] = [
		{ types: [PART], address: { key: net.memberKey('A') } },
		{ types: [PART], address: { key: net.memberKey('B') } },
		{ types: [PART, VOTER], address: { key: net.memberKey('C') } },
	]
	const path: Link<WireTerms>[] = [
		{ nonce: makeNonce(sessionCode, 'ab'), intents: { L: WIRE } },
		{ nonce: makeNonce(sessionCode, 'bc'), intents: { L: WIRE } },
	]
	const plan: Plan<WireTerms, TrxPayload> = { members, path }
	const query: UniQuery<WireTerms> = {
		target: { address: { key: net.memberKey('C') } },
		sessionCode,
		intents: { L: WIRE },
		maxDepth: 8,
		method: DEFAULT_CONSENSUS_METHOD,
	}
	// `candidate` is only read by `tallynetPlanForSelected` (reference match), which the adapter never calls.
	const stash: StashedDiscovery<TrxPayload> = { sessionCode, query, candidates: [{ candidate: {} as unknown as CandidateRoute, plan }] }
	return { stash, path }
}

interface EdgeSpec {
	liftId: string
	cid: string
	issuer: 'S' | 'F'
	units: bigint
	nonce: string
}

/** Build the Taleus side: one `InMemoryTally` per owned edge, the owned edges, record edges, and the cid map. */
function buildTaleusRoute(specs: EdgeSpec[]): {
	cidMap: Map<string, string>
	strands: Map<string, InMemoryTally>
	owned: OwnedEdge[]
	recordEdges: RecordEdge[]
} {
	const cidMap = new Map<string, string>()
	const strands = new Map<string, InMemoryTally>()
	const owned: OwnedEdge[] = []
	const recordEdges: RecordEdge[] = []
	for (const spec of specs) {
		const tally = new InMemoryTally(spec.cid)
		cidMap.set(spec.liftId, spec.cid)
		strands.set(spec.liftId, tally)
		owned.push({ liftId: spec.liftId, strand: tally, issuer: spec.issuer, units: spec.units, date: DATE, expiry: EXPIRY })
		recordEdges.push({ liftId: spec.liftId, nonce: spec.nonce, issuer: spec.issuer, units: spec.units.toString(), date: DATE, expiry: EXPIRY })
	}
	return { cidMap, strands, owned, recordEdges }
}

/** A `LiftPlan` whose edge nonces equal the tallynet plan's path nonces (the D2 hand-off), one per spec. */
function buildLiftPlan(liftId: string, specs: EdgeSpec[]): LiftPlan {
	return {
		liftId,
		sessionCode: 's1',
		kind: 'circular',
		edges: specs.map((spec) => ({ nonce: spec.nonce, denom: 'CHIP', divisor: 1, units: spec.units })),
		referee: { key: 'ref' },
		source: { denom: 'CHIP', divisor: 1, units: 0n, feeRatioPpm: 0 },
	}
}

/** Pledge every owned edge first, exactly as `LiftCommit.commit` does before calling `resolve` (SEAM 3 / D7). */
async function pledgeAll(owned: OwnedEdge[], refereeKey: string): Promise<void> {
	const signer = identity().signer
	for (const edge of owned) {
		await pledgeEdge(edge, refereeKey, signer)
	}
}

/** Construct the adapter against node A, with the stash lookup, the clock-drain settle seam, and the referee bridge. */
function makeAdapter(
	net: InMemoryNetwork<WireTerms, TrxPayload>,
	stash: StashedDiscovery<TrxPayload>,
	ref: ReturnType<typeof referee>['ref'],
	cidMap: Map<string, string>,
): TallynetConsensusAdapter {
	return new TallynetConsensusAdapter({
		node: net.consensusNode('A'),
		planLookup: () => stash,
		settle: () => net.clock.runUntilIdle(),
		referee: ref,
		cidFor: (liftId) => {
			const cid = cidMap.get(liftId)
			if (cid === undefined) {
				throw new Error(`test: no cid for ${liftId}`)
			}
			return cid
		},
	})
}

describe('TallynetConsensusAdapter — real consensus run', () => {
	it('drives a real ConsensusNode to commit, then applyResolution settles every owned strand', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(7) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [
			{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce }, // +300
			{ liftId: 'L2', cid: 'cid-2', issuer: 'S', units: 1500n, nonce: path[1].nonce }, // -1500
		]
		const { cidMap, strands, owned, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }
		await pledgeAll(owned, key)

		const returned = await makeAdapter(net, stash, ref, cidMap).resolve(liftRecord, buildLiftPlan('WL1', specs))

		expect(returned.decision).toBe('commit')
		expect(returned.transactionCode).not.toBe('placeholder') // D6: the REAL minted transaction code, not the input placeholder
		expect(await net.consensusNode('A').outcome(returned.transactionCode)).toBe('commit')

		const result = await applyResolution(returned, owned, new Map(), noop)
		expect(result.edges.map((edge) => edge.applied)).toEqual(['finalized', 'finalized'])
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
		expect(strands.get('L2')!.settledBalance()).toBe(-1500n)
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('maps a voter no-commit to a void; applyResolution releases every strand with zero settled movement', async () => {
		const resourceFor = (name: string): TrxParticipantResource<WireTerms, TrxPayload> => {
			const base: TrxParticipantResource<WireTerms, TrxPayload> = { promise: () => {}, release: () => {} }
			return name === 'C' ? { ...base, shouldCommit: () => false } : base
		}
		const net = makeNetwork(resourceFor)
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(9) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [
			{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce },
			{ liftId: 'L2', cid: 'cid-2', issuer: 'F', units: 1500n, nonce: path[1].nonce },
		]
		const { cidMap, strands, owned, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }
		await pledgeAll(owned, key)

		const returned = await makeAdapter(net, stash, ref, cidMap).resolve(liftRecord, buildLiftPlan('WL1', specs))

		expect(returned.decision).toBe('void')
		const result = await applyResolution(returned, owned, new Map(), noop)
		expect(result.edges.map((edge) => edge.applied)).toEqual(['voided', 'voided'])
		for (const liftId of ['L1', 'L2']) {
			expect(strands.get(liftId)!.settledBalance()).toBe(0n)
			expect(strands.get(liftId)!.reservedBalance()).toBe(0n) // reservation released
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a route whose units exceed Number.MAX_SAFE_INTEGER round-trips and settles exactly (D8a)', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(11) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const huge = BigInt(Number.MAX_SAFE_INTEGER) + 1000n
		const specs: EdgeSpec[] = [
			{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: huge, nonce: path[0].nonce },
			{ liftId: 'L2', cid: 'cid-2', issuer: 'F', units: 42n, nonce: path[1].nonce },
		]
		const { cidMap, strands, owned, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }
		await pledgeAll(owned, key)

		const returned = await makeAdapter(net, stash, ref, cidMap).resolve(liftRecord, buildLiftPlan('WL1', specs))

		expect(returned.decision).toBe('commit')
		await applyResolution(returned, owned, new Map(), noop)
		expect(strands.get('L1')!.settledBalance()).toBe(huge) // decimal-string units survived the DAG-CBOR round trip
	})

	it('a payload carrying a value DAG-CBOR cannot encode surfaces a clean adapter error (D8b)', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(13) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [
			{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce },
			{ liftId: 'L2', cid: 'cid-2', issuer: 'S', units: 1500n, nonce: path[1].nonce },
		]
		const { cidMap, owned, recordEdges } = buildTaleusRoute(specs)
		// Force a non-encodable payload: a `Date` in place of a string field. DAG-CBOR (consensus/digest.ts's
		// canonicalEncode) throws on a Date/function/undefined — a bigint, by contrast, DOES encode (why the
		// big-units edge above round-trips). The adapter's `proceed` try/catch surfaces a clean message.
		const badEdges: RecordEdge[] = recordEdges.map((edge, i) => (i === 0 ? { ...edge, date: new Date() as unknown as string } : edge))
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: badEdges }
		await pledgeAll(owned, key)

		await expect(makeAdapter(net, stash, ref, cidMap).resolve(liftRecord, buildLiftPlan('WL1', specs))).rejects.toThrow(/not canonically encodable/)
	})

	it('throws when no plan is given (the real engine needs the LiftPlan)', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(15) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce }]
		const { cidMap, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }

		await expect(makeAdapter(net, stash, ref, cidMap).resolve(liftRecord)).rejects.toThrow(/needs the LiftPlan/)
	})

	it('throws when no TallyNet plan was retained for the lift (discovery did not run / stash expired)', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(17) })
		const { path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce }]
		const { cidMap, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }
		// planLookup returns undefined: the stash lookup fails before any node interaction.
		const adapter = new TallynetConsensusAdapter({
			node: net.consensusNode('A'),
			planLookup: () => undefined,
			settle: () => net.clock.runUntilIdle(),
			referee: ref,
			cidFor: (liftId) => cidMap.get(liftId)!,
		})

		await expect(adapter.resolve(liftRecord, buildLiftPlan('WL1', specs))).rejects.toThrow(/no retained TallyNet plan/)
	})

	it('throws when no stashed candidate path matches the selected route nonces (D2 hand-off mismatch)', async () => {
		const net = makeNetwork()
		const sessionCode = generate(600_000, { now: net.clock.now(), random: new SeededRandom(19) })
		const { stash, path } = buildTallynetStash(net, sessionCode)
		const { ref, key } = referee()
		const specs: EdgeSpec[] = [
			{ liftId: 'L1', cid: 'cid-1', issuer: 'F', units: 300n, nonce: path[0].nonce },
			{ liftId: 'L2', cid: 'cid-2', issuer: 'S', units: 1500n, nonce: path[1].nonce },
		]
		const { cidMap, recordEdges } = buildTaleusRoute(specs)
		const liftRecord: LiftRecord = { sessionCode, transactionCode: 'placeholder', refereeKey: key, edges: recordEdges }
		// A LiftPlan whose edge nonces do NOT match the stashed candidate's path nonces: selectPlan finds no candidate.
		const mismatched = buildLiftPlan('WL1', [{ ...specs[0], nonce: 'nonce-x' }, { ...specs[1], nonce: 'nonce-y' }])

		await expect(makeAdapter(net, stash, ref, cidMap).resolve(liftRecord, mismatched)).rejects.toThrow(/no stashed candidate's path matches/)
	})
})
