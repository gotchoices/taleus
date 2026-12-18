/**
 * End-to-end consensus over the in-memory network. Where `consensus/participant.test.ts` drives one
 * `TrxParticipant` against stub ports, these scenarios wire a whole graph of {@link ConsensusNode}s
 * over one {@link InMemoryNetwork} + {@link VirtualClock} and push a real lift record from the
 * originator until the whole route settles — proving the ticket's headline invariant: a found route
 * **commits everywhere or voids everywhere**, atomically, including under crooked and failing peers.
 *
 * The driving pattern throughout (see {@link runLift}):
 *
 *     const { record, transactionCode } = net.buildLift(spec)
 *     await net.consensusNode(spec.route[0]).start(record) // seed the originator; schedules its pushes
 *     await net.clock.runUntilIdle()                        // fire every scheduled record-push, in order
 *     // then: every node's outcome(transactionCode) agrees, and each member released exactly once
 *
 * ── Three notes for the reader ─────────────────────────────────────────────────────────────────────
 *
 * - **Member keys are not node names.** A `TrxParticipant` rejects a `self.key` that is not its signer's
 *   ed25519 public key, so the harness keys consensus nodes by their base64url public key while still
 *   addressing them by name everywhere a test reads. `buildLift`/`consensusNode`/`consensusStoreOf` all
 *   take the node NAME; the key↔name bijection lives inside the harness.
 * - **Pushes are fire-and-forget snapshots on the clock.** A push schedules a delivery timer and returns
 *   immediately (consensus reachability has a 2-cycle on every tally link, so awaiting the neighbour's
 *   `update` would recurse). So nothing settles until the clock is driven; `clock.pendingTimers === 0`
 *   at quiescence is the "no delivery left in flight" assertion, and `net.deliveryErrors` stays `[]` on
 *   a clean run (a receiver-side throw would land there, never back at the sender).
 * - **Latencies stay well under the code TTL.** A lift's codes are minted with the default 600_000 ms
 *   lifetime at `clock.now()` (= 0 on a fresh clock). The "sleeping node" / "slow third voter" cases
 *   use a 50_000 ms latency so no code expires mid-run (an expired code would make the woken node refuse
 *   and void the lift — a different outcome from the one under test).
 */

import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlToBytes, bytesToBase64url } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import { expiresAt, generate } from '../session-code.js'
import type { TraceEvent } from '../trace.js'
import { signRecord } from '../consensus/signature.js'
import { DEFAULT_TTL } from '../consensus/participant.js'
import type { ResourceContext, TrxParticipantResource } from '../consensus/resource.js'
import type { Signature, TrxRecord } from '../consensus/types.js'
import { DEFAULT_CONSENSUS_METHOD, MemberTypes, type DependentMember, type Link, type MemberType, type Plan, type Target, type UniQuery } from '../discovery/types.js'
import { VirtualClock } from './clock.js'
import { SeededRandom } from './random.js'
import {
	InMemoryNetwork,
	negateNumericTerms,
	type LinkCondition,
	type LiftMemberSpec,
	type LiftSpec,
	type NetworkGraph,
	type RefereeNomination,
} from './network.js'

type Terms = { balance: number }
type Payload = { amount: string }

const PART: MemberType = MemberTypes.participant
const VOTER: MemberType = MemberTypes.voter
/** The opaque Taleus value every lift in this file carries. Only needs to round-trip the digest. */
const PAYLOAD: Payload = { amount: '100' }
/** Any non-empty CID-shaped string satisfies the participant's RuleSet rule for hand-built queries. */
const RULE_SET = 'bafyTestRuleSetCID'
/** A latency that spans the whole run yet stays far under the 600_000 ms default code lifetime. */
const SLOW_MS = 50_000

/* ── crypto doubles (deterministic ed25519, so a seeded run reproduces exactly) ──────────────────── */

/**
 * A signer whose secret is `sha256(seed ‖ name)`, so a `(seed, name)` pair always yields the same key
 * pair — and, since ed25519 signing is deterministic, the same signatures and the same trace stream
 * across two runs. `@noble/curves` is a devDependency; no curve enters the shipped harness.
 */
function makeSigner(seed: string, name: string): Signer {
	const secret = sha256(new TextEncoder().encode(`${seed}:${name}`))
	const publicKey = ed25519.getPublicKey(secret)
	return { publicKey, sign: (digest) => ed25519.sign(digest, secret) }
}

/** The per-node signer factory the harness takes, bound to one `seed`. */
function signerFor(seed: string): (name: string) => Signer {
	return (name) => makeSigner(seed, name)
}

/** A real ed25519 verifier honouring the Verifier contract (a malformed input is `false`, never a throw). */
const verifier: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return ed25519.verify(signature, digest, publicKey)
		} catch {
			return false
		}
	},
}

/** Flip the low bit of a signature's first value byte, keeping its length (verify fails rather than throws). */
function corrupt(signature: Signature): Signature {
	const bytes = base64urlToBytes(signature.value)
	bytes[0] ^= 0x01
	return { ...signature, value: bytesToBase64url(bytes) }
}

/** Flip the low bit of value byte `index` — distinct `index`es yield distinct garbage values (several at once). */
function corruptAt(signature: Signature, index: number): Signature {
	const bytes = base64urlToBytes(signature.value)
	bytes[index % bytes.length] ^= 0x01
	return { ...signature, value: bytesToBase64url(bytes) }
}

/* ── resource doubles (one per node; the test reads back what each held/released) ────────────────── */

interface ResourceOpts {
	/** `acceptsProposal` gate value. Omitted → the hook is absent (engine defaults true → accepts). */
	acceptsProposal?: boolean
	/** `shouldPromise` gate value. Omitted → the hook is absent (engine defaults true → promises). */
	shouldPromise?: boolean
	/** `shouldCommit` gate value for a voter. Omitted → the hook is absent (engine defaults true → C). */
	shouldCommit?: boolean
}

interface ResourceDouble {
	resource: TrxParticipantResource<Terms, Payload>
	/** Contexts seen by `promise` (the hold). Empty ⇒ nothing was ever held. */
	promiseCtxs: ResourceContext<Terms, Payload>[]
	/** The `success` flag of each `release`. `[true]` = committed once; `[false]` = voided once; `[]` = never released. */
	releaseSuccesses: boolean[]
}

function makeResource(opts: ResourceOpts = {}): ResourceDouble {
	const promiseCtxs: ResourceContext<Terms, Payload>[] = []
	const releaseSuccesses: boolean[] = []
	const resource: TrxParticipantResource<Terms, Payload> = {
		promise: (ctx) => {
			promiseCtxs.push(ctx)
		},
		release: (ctx) => {
			releaseSuccesses.push(ctx.success)
		},
	}
	if (opts.acceptsProposal !== undefined) {
		resource.acceptsProposal = () => opts.acceptsProposal as boolean
	}
	if (opts.shouldPromise !== undefined) {
		resource.shouldPromise = () => opts.shouldPromise as boolean
	}
	if (opts.shouldCommit !== undefined) {
		resource.shouldCommit = () => opts.shouldCommit as boolean
	}
	return { resource, promiseCtxs, releaseSuccesses }
}

/** A per-node resource factory plus the doubles it minted, so a test can assert each node's releases. */
function resourceSet(specs: Record<string, ResourceOpts> = {}): {
	resourceFor: (name: string) => TrxParticipantResource<Terms, Payload>
	doubles: Map<string, ResourceDouble>
} {
	const doubles = new Map<string, ResourceDouble>()
	const resourceFor = (name: string): TrxParticipantResource<Terms, Payload> => {
		let double = doubles.get(name)
		if (!double) {
			double = makeResource(specs[name] ?? {})
			doubles.set(name, double)
		}
		return double.resource
	}
	return { resourceFor, doubles }
}

/* ── network + graph + lift helpers ──────────────────────────────────────────────────────────────── */

interface NetOpts {
	graph: NetworkGraph<Terms>
	seed?: string
	resourceSpecs?: Record<string, ResourceOpts>
	conditions?: Record<string, LinkCondition>
	/** Per-node referee nominations, threaded straight into the network so a real `discover` folds them in. */
	nomineesFor?: (nodeId: string) => RefereeNomination[]
	/** Per-node self-vote: when true, that node's own member comes out of discovery as `[P, V]`. */
	selfVotes?: (nodeId: string) => boolean
	/** A member that refuses to relay (and serve) the commit phase — the interior refuser a pull must route around. */
	refuseRelay?: (nodeId: string) => boolean
	/** A member that goes silent (sends/receives/serves no commit phase) once it has promised. */
	silentAfterPromise?: (nodeId: string) => boolean
	/** How long past expiry the recovery loop polls before abandoning (ms). Small values keep a stall test fast. */
	recoveryGiveupMs?: number
	/** Per-node cap on equivocation-proof faces retained per signer (built into that node's store); omit for the default. */
	maxProofFacesPerSignerFor?: (nodeId: string) => number | undefined
	/** Per-node lift-TTL ceiling: the value that node's `proceed` clamps to AND its inbound-code ceiling; omit for the default. */
	maxTtlMsFor?: (nodeId: string) => number | undefined
}

function makeNet(opts: NetOpts): {
	net: InMemoryNetwork<Terms, Payload>
	traces: TraceEvent[]
	doubles: Map<string, ResourceDouble>
} {
	const traces: TraceEvent[] = []
	const { resourceFor, doubles } = resourceSet(opts.resourceSpecs)
	const net = new InMemoryNetwork<Terms, Payload>({
		graph: opts.graph,
		clock: new VirtualClock(),
		baseSeed: 1,
		invertTerms: negateNumericTerms,
		signerFor: signerFor(opts.seed ?? 'seed'),
		verifier,
		resourceFor,
		conditions: opts.conditions,
		nomineesFor: opts.nomineesFor,
		selfVotes: opts.selfVotes,
		refuseRelay: opts.refuseRelay,
		silentAfterPromise: opts.silentAfterPromise,
		recoveryGiveupMs: opts.recoveryGiveupMs,
		maxProofFacesPerSignerFor: opts.maxProofFacesPerSignerFor,
		maxTtlMsFor: opts.maxTtlMsFor,
		trace: (event) => traces.push(event),
	})
	return { net, traces, doubles }
}

/** A graph from a node list and `[id, node1, node2]` edges, each carrying one `'L'` intent. */
function makeGraph(nodes: string[], edges: Array<[string, string, string]>): NetworkGraph<Terms> {
	return {
		nodes,
		links: edges.map(([id, node1, node2]) => ({ id, node1, node2, intents: { L: { balance: 100 } } })),
	}
}

/** A linear chain of `n` participants `P0..P{n-1}`; the last is also the sole voter. */
function linear(n: number): { names: string[]; graph: NetworkGraph<Terms>; members: LiftMemberSpec[] } {
	const names = Array.from({ length: n }, (_, i) => `P${i}`)
	const edges: Array<[string, string, string]> = names.slice(1).map((name, i) => [`e${i}`, names[i], name])
	const graph = makeGraph(names, edges)
	const members: LiftMemberSpec[] = names.map((name, i) => ({ name, roles: i === n - 1 ? [PART, VOTER] : [PART] }))
	return { names, graph, members }
}

/**
 * A plan built by hand (no discovery) over `linear(3)`'s P0—P1—P2 graph (edge ids `e0`, `e1`; P2 is
 * `[P,V]`), for the `proceed` tests that start a lift directly from a chosen plan. `proceed` never
 * ranks or discovers — it only mints the transaction code and folds the plan it is given — so a
 * hand-built plan exercises it exactly as a caller handing it `discover`'s `plans[0]` would.
 */
function handPlan(net: InMemoryNetwork<Terms, Payload>, randomSeed: number): { plan: Plan<Terms, Payload>; query: UniQuery<Terms> } {
	const sessionCode = generate(DEFAULT_TTL, { now: net.clock.now(), random: new SeededRandom(randomSeed) })
	const members: DependentMember[] = [
		{ types: [PART], address: { key: net.memberKey('P0') } },
		{ types: [PART], address: { key: net.memberKey('P1') } },
		{ types: [PART, VOTER], address: { key: net.memberKey('P2') } },
	]
	const path: Link<Terms>[] = [
		{ nonce: makeNonce(sessionCode, 'e0'), intents: { L: { balance: 100 } } },
		{ nonce: makeNonce(sessionCode, 'e1'), intents: { L: { balance: 100 } } },
	]
	const query: UniQuery<Terms> = {
		target: { address: { key: net.memberKey('P2') } },
		sessionCode,
		intents: { L: { balance: 100 } },
		maxDepth: 8,
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: RULE_SET,
		ruleSetValues: {},
	}
	return { plan: { members, path }, query }
}

/** Seed the originator and drive the clock to quiescence; returns the lift's transaction code. */
async function runLift(net: InMemoryNetwork<Terms, Payload>, spec: LiftSpec<Payload>): Promise<string> {
	const { record, transactionCode } = net.buildLift(spec)
	await net.consensusNode(spec.route[0]).start(record)
	await net.clock.runUntilIdle()
	return transactionCode
}

/** Every named node's settled outcome, in order. */
function outcomes(net: InMemoryNetwork<Terms, Payload>, names: string[], tx: string): Promise<Array<'commit' | 'void' | 'pending'>> {
	return Promise.all(names.map((name) => net.consensusNode(name).outcome(tx)))
}

/** The reasons of every `signature-rejected` trace event. */
function rejectReasons(traces: TraceEvent[]): string[] {
	return traces
		.filter((event): event is Extract<TraceEvent, { type: 'signature-rejected' }> => event.type === 'signature-rejected')
		.map((event) => event.reason)
}

/* ────────────────────────────────────────────────────────────────────────────────────────────────── */

describe('consensus end to end — linear routes commit atomically', () => {
	for (const n of [3, 5, 8]) {
		it(`a ${n}-member chain commits everywhere, each node releasing once`, async () => {
			const { names, graph, members } = linear(n)
			const { net, doubles } = makeNet({ graph })
			const tx = await runLift(net, { members, route: names, payload: PAYLOAD })

			expect(await outcomes(net, names, tx)).toEqual(names.map(() => 'commit'))
			for (const name of names) {
				expect(doubles.get(name)!.releaseSuccesses).toEqual([true]) // released exactly once, success
			}
			expect(net.clock.pendingTimers).toBe(0)
			expect(net.deliveryErrors).toEqual([])
		})
	}
})

describe('consensus end to end — a refusal voids the whole route', () => {
	it('a participant that refuses to promise voids everywhere; every hold is released as failure', async () => {
		const { names, graph, members } = linear(3) // P0 (origin) — P1 (refuser) — P2 ([P,V])
		const { net, doubles, traces } = makeNet({ graph, resourceSpecs: { P1: { shouldPromise: false } } })
		const tx = await runLift(net, { members, route: names, payload: PAYLOAD })

		expect(await outcomes(net, names, tx)).toEqual(['void', 'void', 'void'])
		for (const name of names) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([false]) // released once, as a void
		}
		expect(doubles.get('P1')!.promiseCtxs).toEqual([]) // the refuser's gate declined → nothing was ever held
		expect(rejectReasons(traces)).toEqual([]) // an NP is a valid signature, not a rejected one
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a middle participant that refuses the proposal (acceptsProposal=false) voids the whole route', async () => {
		const { names, graph, members } = linear(3) // P0 (origin) — P1 (proposal-refuser) — P2 ([P,V])
		const { net, doubles, traces } = makeNet({ graph, resourceSpecs: { P1: { acceptsProposal: false } } })
		const tx = await runLift(net, { members, route: names, payload: PAYLOAD })

		expect(await outcomes(net, names, tx)).toEqual(['void', 'void', 'void'])
		for (const name of names) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([false]) // released once, as a void
		}
		expect(doubles.get('P1')!.promiseCtxs).toEqual([]) // the proposal gate declined → nothing was ever held
		expect(rejectReasons(traces)).toEqual([]) // an NP is a valid signature, not a rejected one
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a voter that votes no-commit voids everywhere', async () => {
		const graph = makeGraph(['A', 'B', 'R'], [['ab', 'A', 'B']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART], physical: true },
			{ name: 'R', roles: [VOTER], physical: true },
		]
		const { net, doubles } = makeNet({ graph, resourceSpecs: { R: { shouldCommit: false } } })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'R'], tx)).toEqual(['void', 'void', 'void'])
		expect(doubles.get('A')!.releaseSuccesses).toEqual([false])
		expect(doubles.get('B')!.releaseSuccesses).toEqual([false])
		expect(doubles.get('R')!.releaseSuccesses).toEqual([false])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a participant refusal routes through MANY real voter nodes: each votes NC and the route voids everywhere', async () => {
		// The full-network convergence behind the any-refusal fix (13.665): a participant (B) refuses and signs
		// NP; three INDEPENDENT voter-only nodes each receive that NP, vote NC on it (the promise set can never
		// complete honestly), and the resulting void majority settles the lift to void at EVERY node — no node
		// commits, none splits. A refusal reaches settlement only by making voters vote NC, and those votes
		// propagate and are counted everywhere. This drives the new voter-votes-NC-on-a-refusal path across a
		// whole graph, where `consensus/participant.test.ts` drives it one node at a time. (A true P-to-one /
		// NP-to-other equivocation needs a node that signs both faces, which this harness cannot produce; the
		// classifier-level convergence of that exact split is the unit regression "the reproduced refusal split
		// converges".)
		const nodes = ['A', 'B', 'R1', 'R2', 'R3']
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART], physical: true },
			{ name: 'R1', roles: [VOTER], physical: true },
			{ name: 'R2', roles: [VOTER], physical: true },
			{ name: 'R3', roles: [VOTER], physical: true },
		]
		const graph = makeGraph(nodes, [['ab', 'A', 'B']]) // voters reached via their physical contact points
		const { net, doubles, traces } = makeNet({ graph, resourceSpecs: { B: { shouldPromise: false } } })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD })

		expect(await outcomes(net, nodes, tx)).toEqual(nodes.map(() => 'void')) // void everywhere, atomically
		for (const name of nodes) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([false]) // each released exactly once, as a void
		}
		expect(doubles.get('B')!.promiseCtxs).toEqual([]) // the refuser's gate declined → nothing was ever held
		expect(rejectReasons(traces)).toEqual([]) // an NP is a valid signature, not a rejected one
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — circular lift', () => {
	it('a ring A→B→C→A (A the sole voter) commits and releases once at every node', async () => {
		const graph = makeGraph(
			['A', 'B', 'C'],
			[
				['ab', 'A', 'B'],
				['bc', 'B', 'C'],
				['ca', 'C', 'A'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER] },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
		]
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: ['A', 'B', 'C', 'A'], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'commit', 'commit'])
		for (const name of ['A', 'B', 'C']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — dropped pushes', () => {
	it('a dropped push on one arm of a diamond still commits via the other arm', async () => {
		// A—B—D and A—C—D; the A—B edge is dropped. The record reaches voter D over the A→C→D arm; D's
		// commit returns to B over D—B. Every node commits; no node double-releases.
		const graph = makeGraph(
			['A', 'B', 'C', 'D'],
			[
				['ab', 'A', 'B'],
				['bd', 'B', 'D'],
				['ac', 'A', 'C'],
				['cd', 'C', 'D'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
			{ name: 'D', roles: [PART, VOTER] },
		]
		const { net, doubles } = makeNet({ graph, conditions: { ab: { drop: true } } })
		const tx = await runLift(net, { members, route: ['A', 'B', 'D'], extraLinks: [['A', 'C'], ['C', 'D']], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'C', 'D'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		for (const name of ['A', 'B', 'C', 'D']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a dropped push on the only path stalls — no node settles, none falsely commits', async () => {
		const graph = makeGraph(
			['A', 'B', 'T'],
			[
				['ab', 'A', 'B'],
				['bt', 'B', 'T'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART] },
			{ name: 'T', roles: [PART, VOTER] },
		]
		// A small give-up ceiling keeps the stall fast: A's recovery loop backs off and abandons within a few ticks.
		const { net, doubles, traces } = makeNet({ graph, conditions: { ab: { drop: true } }, recoveryGiveupMs: 60_000 })
		const tx = await runLift(net, { members, route: ['A', 'B', 'T'], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'T'], tx)).toEqual(['pending', 'pending', 'pending'])
		for (const name of ['A', 'B', 'T']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([]) // nothing settled → nothing released
		}
		// Only A holds a record (it promised); B and T never received one, so only A runs a recovery loop. Its
		// pull and forced re-push both fall on the dropped ab link, so it makes no progress, backs off, and
		// **abandons** at the give-up ceiling — leaving the record pending but the heap drained to 0. No node
		// falsely settles; a cross-link that reopened would re-arm A via the next inbound delivery.
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
		expect(traces.some((e) => e.type === 'recovery-abandoned')).toBe(true) // A gave up after the ceiling
	})
})

describe('consensus end to end — a sleeping node', () => {
	it('settlement waits for a node reached only over a slow link, then commits everywhere', async () => {
		const graph = makeGraph(
			['A', 'B', 'C'],
			[
				['ab', 'A', 'B'],
				['bc', 'B', 'C'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART, VOTER] },
		]
		const { net, doubles } = makeNet({ graph, conditions: { bc: { latencyMs: SLOW_MS } } })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B', 'C'], payload: PAYLOAD })

		await net.consensusNode('A').start(record)
		await net.clock.advance(SLOW_MS / 5) // before C's inbound delivery fires — the route cannot have settled
		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['pending', 'pending', 'pending'])

		await net.clock.runUntilIdle() // the sleeper wakes; its promise + vote fold in and the commit diffuses back
		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'commit', 'commit'])
		for (const name of ['A', 'B', 'C']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — voter set sizes', () => {
	/** Two participants plus `refs` voter-only members, all with a physical address for complete reachability. */
	function voterSet(refs: string[]) {
		const nodes = ['A', 'B', ...refs]
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART], physical: true },
			...refs.map((name) => ({ name, roles: [VOTER], physical: true })),
		]
		return { nodes, members, graph: makeGraph(nodes, [['ab', 'A', 'B']]) }
	}

	it('a set of one commits the route', async () => {
		const { nodes, members, graph } = voterSet(['R'])
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD })
		expect(await outcomes(net, nodes, tx)).toEqual(nodes.map(() => 'commit'))
		for (const name of nodes) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a set of two that both commit reaches a strict majority and commits', async () => {
		const { nodes, members, graph } = voterSet(['R1', 'R2'])
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD })
		expect(await outcomes(net, nodes, tx)).toEqual(nodes.map(() => 'commit'))
		for (const name of nodes) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a set of two that splits one commit / one void settles neither way (stall)', async () => {
		const { nodes, members, graph } = voterSet(['R1', 'R2'])
		// Fully connected via contact points: every node's recovery loop re-pulls and force-re-pushes the same
		// even-split record each tick, makes no progress (the storm guard stops those re-pushes re-arming anyone),
		// backs off, and abandons at the ceiling. A small give-up keeps that finite and fast.
		const { net, doubles } = makeNet({ graph, resourceSpecs: { R2: { shouldCommit: false } }, recoveryGiveupMs: 60_000 })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD })
		expect(await outcomes(net, nodes, tx)).toEqual(nodes.map(() => 'pending')) // even split → no strict majority
		for (const name of nodes) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([]) // nothing settled in-band
		}
		expect(net.clock.pendingTimers).toBe(0) // every node abandoned; the heap drained
	})

	it('a set of three commits on the two fast votes while the third voter is still asleep, then that one commits too', async () => {
		// R3 is reached only over a slow link from B; R1 + R2 (fast, physical) are a strict majority on their own.
		const nodes = ['A', 'B', 'R1', 'R2', 'R3']
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART], physical: true },
			{ name: 'R1', roles: [VOTER], physical: true },
			{ name: 'R2', roles: [VOTER], physical: true },
			{ name: 'R3', roles: [VOTER] }, // NOT physical — reached only over the slow B—R3 edge
		]
		const graph = makeGraph(nodes, [['ab', 'A', 'B'], ['br3', 'B', 'R3']])
		const { net, doubles } = makeNet({ graph, conditions: { br3: { latencyMs: SLOW_MS } } })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], extraLinks: [['B', 'R3']], payload: PAYLOAD })

		await net.consensusNode('A').start(record)
		await net.clock.advance(SLOW_MS / 5) // the fast four have settled; R3's delivery has not fired yet
		expect(await outcomes(net, ['A', 'B', 'R1', 'R2'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(await net.consensusNode('R3').outcome(tx)).toBe('pending')
		expect(doubles.get('R3')!.releaseSuccesses).toEqual([])

		await net.clock.runUntilIdle()
		expect(await outcomes(net, nodes, tx)).toEqual(nodes.map(() => 'commit'))
		for (const name of nodes) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true]) // R3 folds in and releases once, on the same commit
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — delivery lifecycle', () => {
	it('re-delivering a settled record is a no-op: no second release', async () => {
		const { names, graph, members } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: names, payload: PAYLOAD })

		const settled = await net.consensusStoreOf('P0').getRecord(tx)
		expect(settled).toBeDefined()
		await net.consensusNode('P0').update(settled!) // the whole settled record arrives again
		await net.clock.runUntilIdle()

		expect(doubles.get('P0')!.releaseSuccesses).toEqual([true]) // still exactly one release
		expect(await net.consensusNode('P0').outcome(tx)).toBe('commit')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('consensus end to end — adversarial signatures cannot flip a route', () => {
	it('a post-commit equivocating voter is kept as proof; the settled commit stands and no one re-releases', async () => {
		const seed = 'equivocate'
		const graph = makeGraph(['A', 'B', 'R'], [['ab', 'A', 'B']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART], physical: true },
			{ name: 'B', roles: [PART], physical: true },
			{ name: 'R', roles: [VOTER], physical: true },
		]
		const { net, doubles, traces } = makeNet({ graph, seed })
		const tx = await runLift(net, { members, route: ['A', 'B'], payload: PAYLOAD }) // the 'neither' default
		expect(await net.consensusNode('A').outcome(tx)).toBe('commit')

		// The voter now signs the opposite face (NC) over the same, complete promise set and we deliver it.
		const settled = await net.consensusStoreOf('A').getRecord(tx)
		const refVoid = await signRecord(makeSigner(seed, 'R'), 'NC', settled!)
		await net.consensusNode('A').update({ ...settled!, commits: [refVoid] })
		await net.clock.runUntilIdle()

		// Under 'neither' the second face is KEPT (not rejected). A already released commit, so its decision is
		// locked; the incoming void copy contradicts that decision, and both faces are retained as proof. No re-release.
		expect(rejectReasons(traces)).not.toContain('equivocation')
		expect(await net.consensusNode('A').outcome(tx)).toBe('commit')
		expect(doubles.get('A')!.releaseSuccesses).toEqual([true]) // still exactly one release
		expect(await net.consensusNode('A').contradicts(tx)).toBe(true) // our locked commit vs the voided copy
		expect(await net.consensusStoreOf('A').getProof(tx, net.memberKey('R'))).toHaveLength(2) // both faces kept as proof
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a forged voter commit is dropped; the genuine majority still reads as a commit', async () => {
		// An observer X (not a member, so it only merges and classifies) is handed a complete-promise record
		// carrying two genuine voter commits and one forged one. The forged commit fails verification once the
		// promise phase is complete and is dropped; two of three genuine votes are a strict majority → commit.
		const seed = 'forge'
		const graph = makeGraph(['A', 'B', 'R1', 'R2', 'R3', 'X'], [['ab', 'A', 'B']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART] },
			{ name: 'R1', roles: [VOTER] },
			{ name: 'R2', roles: [VOTER] },
			{ name: 'R3', roles: [VOTER] },
		]
		const { net, traces, doubles } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })

		const complete: TrxRecord<Terms, Payload> = {
			...record,
			promises: [await signRecord(makeSigner(seed, 'A'), 'P', record), await signRecord(makeSigner(seed, 'B'), 'P', record)],
		}
		const r1Commit = await signRecord(makeSigner(seed, 'R1'), 'C', complete)
		const r2Commit = await signRecord(makeSigner(seed, 'R2'), 'C', complete)
		const r3Forged = corrupt(await signRecord(makeSigner(seed, 'R3'), 'C', complete))

		await net.consensusNode('X').update({ ...complete, commits: [r1Commit, r2Commit, r3Forged] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toContain('forged')
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit') // 2 of 3 genuine voters
		expect(doubles.get('X')!.releaseSuccesses).toEqual([]) // X is a relay — it classifies but never acts
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — a forged or early commit cannot shadow a genuine vote (verify-on-arrival)', () => {
	// An observer X (NOT a member, so it only merges + classifies, never acts) receives a commit-phase
	// signature BEFORE the promise phase completes — the window the forged-commit-shadows-vote defect lived
	// in. Post record-digest-cutover every face — `C` included — binds only the immutable core and NO promise
	// set, so a commit VERIFIES THE INSTANT IT ARRIVES (exactly as an `NC` already did); the durable side pool
	// that once held not-yet-verifiable commits is gone. A forged commit therefore fails verification on arrival and is dropped `forged`; a
	// genuine early commit promotes on arrival but still cannot *settle* until the promise phase completes
	// (`getRecordState` gates commit settlement behind `promisePhaseComplete`). Either way it can neither block
	// nor silence the genuine vote. R is the SOLE voter: a silenced vote would leave the route at `pending` (no
	// majority), so `commit` proves it survived. (Keep the post-commit equivocation test above too.)
	const seed = 'pool'
	const graph = makeGraph(['A', 'B', 'R', 'X'], [['ab', 'A', 'B']])
	const members: LiftMemberSpec[] = [
		{ name: 'A', roles: [PART] },
		{ name: 'B', roles: [PART] },
		{ name: 'R', roles: [VOTER] },
	]

	/** The record with both participant promises merged — the complete set a commit binds and verifies against. */
	async function completeOf(record: TrxRecord<Terms, Payload>): Promise<TrxRecord<Terms, Payload>> {
		const promises = [await signRecord(makeSigner(seed, 'A'), 'P', record), await signRecord(makeSigner(seed, 'B'), 'P', record)]
		return { ...record, promises }
	}

	it('a garbage C injected before the promises does not silence the genuine vote (headline regression)', async () => {
		const { net, traces, doubles } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })
		const complete = await completeOf(record)
		const genuineC = await signRecord(makeSigner(seed, 'R'), 'C', complete)
		const garbage = corrupt(genuineC)

		// Delivery 1: the garbage commit arrives with no promises → it is verified on arrival (a C now binds no
		// promise set), fails, and is dropped `forged`; nothing counts.
		await net.consensusNode('X').update({ ...record, promises: [], commits: [garbage] })
		await net.clock.runUntilIdle()
		expect(await net.consensusNode('X').outcome(tx)).toBe('pending') // nothing counted yet

		// Delivery 2: the promises complete and the genuine vote arrives → the genuine C verifies and counts →
		// commit. The garbage was already dropped `forged` on arrival. (Under the old code this read `pending`.)
		await net.consensusNode('X').update({ ...complete, commits: [genuineC] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toContain('forged')
		expect(rejectReasons(traces)).not.toContain('changed')
		expect(rejectReasons(traces)).not.toContain('equivocation')
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit') // the genuine vote stood
		expect(doubles.get('X')!.releaseSuccesses).toEqual([]) // X is a relay — it classifies but never acts
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a garbage opposite-face NC injected before the promises is rejected forged on arrival', async () => {
		// A void (`NC`) binds only the immutable core (see digest.ts), so it is verified the instant it arrives.
		// A forged (corrupted) NC therefore fails verification on arrival and is dropped `forged`; it never
		// occupies the voter's slot, so it can neither collide with nor shadow the genuine C that follows.
		const { net, traces } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })
		const complete = await completeOf(record)
		const genuineC = await signRecord(makeSigner(seed, 'R'), 'C', complete)
		const garbageNC = corrupt(await signRecord(makeSigner(seed, 'R'), 'NC', complete))

		await net.consensusNode('X').update({ ...record, promises: [], commits: [garbageNC] })
		await net.consensusNode('X').update({ ...complete, commits: [genuineC] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toContain('forged')
		expect(rejectReasons(traces)).not.toContain('equivocation')
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit')
		expect(net.deliveryErrors).toEqual([])
	})

	it('an honest out-of-order early commit promotes on arrival, then counts once the promises complete', async () => {
		const { net, traces } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })
		const complete = await completeOf(record)
		const genuineC = await signRecord(makeSigner(seed, 'R'), 'C', complete)
		const aliceP = complete.promises[0] // A's promise only — the set is still incomplete without B's

		// Delivery 1: R's GENUINE commit with only one promise present → it VERIFIES and promotes on arrival (a
		// C binds no promise set), but the promise phase is incomplete so settlement is gated → still `pending`.
		await net.consensusNode('X').update({ ...record, promises: [aliceP], commits: [genuineC] })
		expect(await net.consensusNode('X').outcome(tx)).toBe('pending')

		// Delivery 2: the completing promises only — NOT re-carrying the commit → the already-promoted commit
		// now settles once the promise phase is complete.
		await net.consensusNode('X').update({ ...complete, commits: [] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toEqual([]) // nothing forged; the honest commit simply waited its turn
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit')
		expect(net.deliveryErrors).toEqual([])
	})

	it('a genuine equivocation pre-promise under first-vote: the first-arriving face wins the slot', async () => {
		// Both genuine faces arrive pre-promise, the `C` first in the array. Post record-digest-cutover BOTH
		// faces bind only the immutable core (no promise set — see digest.ts), so BOTH verify on arrival — the
		// `C` is no longer pooled. Under the legacy `'first-vote'` rule the first verified face (the `C`) takes
		// the slot and the opposite `NC` is rejected `equivocation` on arrival (both kept as proof). R is the
		// SOLE voter, but a commit cannot *settle* until the promise phase completes, so X reads `pending` after
		// delivery 1 (not `void` — the old model pooled the `C` and let the `NC` void first). On delivery 2 the
		// promises complete and the authoritative `C` settles → `commit`. This REVERSES the old "earliest pooled
		// face wins (void)" outcome: whichever genuine face is delivered first now wins under `'first-vote'`.
		// This test PINS the legacy `'first-vote'` rule on purpose, to keep one explicit end-to-end check of the
		// opposite-face-rejected behaviour alive. Under the `'neither'` default both faces would be kept and R
		// excluded from the tally (that convergence is covered by the participant-level tests).
		const { net, traces } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({
			members,
			route: ['A', 'B'],
			payload: PAYLOAD,
			method: { ...DEFAULT_CONSENSUS_METHOD, equivocation: 'first-vote' },
		})
		const complete = await completeOf(record)
		const refCommit = await signRecord(makeSigner(seed, 'R'), 'C', complete)
		const refVoid = await signRecord(makeSigner(seed, 'R'), 'NC', complete)

		await net.consensusNode('X').update({ ...record, promises: [], commits: [refCommit, refVoid] })
		expect(await net.consensusNode('X').outcome(tx)).toBe('pending') // the C promoted but cannot settle pre-promise
		await net.consensusNode('X').update({ ...complete, commits: [] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toContain('equivocation') // the opposite NC was rejected on arrival
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit') // the first-arriving face (the C) settles
		const stored = await net.consensusStoreOf('X').getRecord(tx)
		expect(stored!.commits.map((signature) => signature.type)).toEqual(['C']) // only the commit holds the slot
		expect(await net.consensusStoreOf('X').getProof(tx, net.memberKey('R'))).toHaveLength(2) // both faces kept as proof
		expect(net.deliveryErrors).toEqual([])
	})

	it('many forged pre-promise commits all drop forged on arrival; the genuine vote still counts', async () => {
		// Post-cutover a `C` verifies on arrival, so a forged commit never occupies the voter's slot. Deliver a
		// flood of distinct garbage commits for the one voter — every one fails verification on arrival and
		// drops `forged`, and the genuine vote still settles once the promises complete.
		const { net, traces } = makeNet({ graph, seed })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })
		const complete = await completeOf(record)
		const genuineC = await signRecord(makeSigner(seed, 'R'), 'C', complete)
		// A flood of DISTINCT garbage commits (distinct byte flips) for the one voter.
		const garbage = Array.from({ length: 5 }, (_, i) => corruptAt(genuineC, i))

		await net.consensusNode('X').update({ ...record, promises: [], commits: garbage })
		await net.consensusNode('X').update({ ...complete, commits: [genuineC] })
		await net.clock.runUntilIdle()

		expect(rejectReasons(traces)).toContain('forged') // every garbage commit failed verification on arrival
		expect(await net.consensusNode('X').outcome(tx)).toBe('commit') // the forged flood did not lock out the real vote
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('buildLift — routeLinkIds disambiguates parallel tallies', () => {
	// Two parallel edges between A and B carrying DISTINCT link terms. Without routeLinkIds the first edge
	// (ab1) is taken; with routeLinkIds: ['ab2'] the second one is, proving the exact-tally selection the
	// simulator needs when a pair holds more than one tally.
	const members: LiftMemberSpec[] = [
		{ name: 'A', roles: [PART] },
		{ name: 'B', roles: [PART, VOTER] },
	]
	const parallel: NetworkGraph<Terms> = {
		nodes: ['A', 'B'],
		links: [
			{ id: 'ab1', node1: 'A', node2: 'B', intents: { L: { balance: 11 } } },
			{ id: 'ab2', node1: 'A', node2: 'B', intents: { L: { balance: 22 } } },
		],
	}

	it('selects the named parallel edge (ab2), not the first (ab1)', () => {
		const { net } = makeNet({ graph: parallel })
		const { record, sessionCode } = net.buildLift({ members, route: ['A', 'B'], routeLinkIds: ['ab2'], payload: PAYLOAD })
		const nonce = makeNonce(sessionCode, 'ab2')
		expect(Object.keys(record.topology.links)).toEqual([nonce])
		expect(record.topology.links[nonce].intents.L.balance).toBe(22) // ab2's terms, not ab1's 11
	})

	it('without routeLinkIds, the first edge to the neighbour (ab1) is taken — behaviour unchanged', () => {
		const { net } = makeNet({ graph: parallel })
		const { record, sessionCode } = net.buildLift({ members, route: ['A', 'B'], payload: PAYLOAD })
		const nonce = makeNonce(sessionCode, 'ab1')
		expect(Object.keys(record.topology.links)).toEqual([nonce])
		expect(record.topology.links[nonce].intents.L.balance).toBe(11)
	})

	it('throws when routeLinkIds length does not match the number of route hops', () => {
		const { net } = makeNet({ graph: parallel })
		expect(() => net.buildLift({ members, route: ['A', 'B'], routeLinkIds: ['ab1', 'ab2'], payload: PAYLOAD })).toThrow(/routeLinkIds/)
	})

	it('throws when a routeLinkId does not name an edge to the given neighbour', () => {
		const { net } = makeNet({ graph: parallel })
		expect(() => net.buildLift({ members, route: ['A', 'B'], routeLinkIds: ['nope'], payload: PAYLOAD })).toThrow(/no graph link nope/)
	})
})

describe('consensus end to end — originator proceed / abort', () => {
	it('proceed starts a lift from a hand-built plan; it commits everywhere, each node releasing once', async () => {
		const { names, graph } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const { plan, query } = handPlan(net, 99)

		const record = await net.consensusNode('P0').proceed({ plan, query, payload: PAYLOAD })
		expect(record.promises.some((signature) => signature.type === 'P' && signature.address === net.memberKey('P0'))).toBe(true)

		await net.clock.runUntilIdle()

		expect(await outcomes(net, names, record.transactionCode)).toEqual(names.map(() => 'commit'))
		for (const name of names) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('abort voids a seeded-but-unpromised record; every node, including the originator, releases as failure', async () => {
		const { names, graph, members } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const { record, transactionCode: tx } = net.buildLift({ members, route: names, payload: PAYLOAD })
		expect(record.promises).toEqual([])

		await net.consensusStoreOf('P0').saveRecord(record)
		await net.consensusNode('P0').abort(tx)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, names, tx)).toEqual(names.map(() => 'void'))
		for (const name of names) {
			// Including the originator: abort signs our own NP and routes it through update, so P0
			// releases its own (empty) hold as a failure exactly as a refusing participant does.
			expect(doubles.get(name)!.releaseSuccesses).toEqual([false])
		}
		const stored = await net.consensusStoreOf('P0').getRecord(tx)
		expect(stored!.promises.some((signature) => signature.type === 'NP' && signature.address === net.memberKey('P0'))).toBe(true)
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('abort is refused once every participant has promised — no-op, the settled commit stands', async () => {
		// Note: for the originator this reaches abort's `isReleased` (already-settled) guard — runLift
		// drives P0 to commit AND release before we abort, so the earlier guard fires. The distinct
		// promise-phase-complete guard (complete promises, not yet released) is exercised below.
		const { names, graph, members } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: names, payload: PAYLOAD })
		const before = await net.consensusStoreOf('P0').getRecord(tx)
		expect(await net.consensusNode('P0').outcome(tx)).toBe('commit')

		await net.consensusNode('P0').abort(tx)
		await net.clock.runUntilIdle()

		const after = await net.consensusStoreOf('P0').getRecord(tx)
		expect(after!.promises).toEqual(before!.promises) // no NP appended
		expect(await net.consensusNode('P0').outcome(tx)).toBe('commit')
		expect(doubles.get('P0')!.releaseSuccesses).toEqual([true]) // no second release
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('abort no-ops on a fully-promised but unreleased record (the promise-phase-complete guard)', async () => {
		// Seed a record whose promise phase is already complete (every participant signed P) but which
		// has not settled or released — the one state that reaches abort's promise-phase-complete guard
		// distinctly from the already-settled guard (cases above) and the atomicity guard (case below).
		const { names, graph, members } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const { record, transactionCode: tx } = net.buildLift({ members, route: names, payload: PAYLOAD })
		for (const name of names) {
			record.promises.push(await signRecord(makeSigner('seed', name), 'P', record)) // a promise preimage ignores the promise set, so order is irrelevant
		}
		await net.consensusStoreOf('P0').saveRecord(record)

		await net.consensusNode('P0').abort(tx)
		await net.clock.runUntilIdle()

		const stored = await net.consensusStoreOf('P0').getRecord(tx)
		expect(stored!.promises.some((signature) => signature.type === 'NP')).toBe(false) // refused: no NP appended
		expect(stored!.promises).toHaveLength(names.length) // promise set untouched
		expect(doubles.get('P0')!.releaseSuccesses).toEqual([]) // nothing released
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('abort is refused once we have already signed our own P (atomicity guard) — no second release', async () => {
		const { graph } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const { plan, query } = handPlan(net, 7)

		const record = await net.consensusNode('P0').proceed({ plan, query, payload: PAYLOAD })
		await net.clock.runUntilIdle()
		expect(await net.consensusNode('P0').outcome(record.transactionCode)).toBe('commit')

		await net.consensusNode('P0').abort(record.transactionCode)
		await net.clock.runUntilIdle()

		expect(await net.consensusNode('P0').outcome(record.transactionCode)).toBe('commit')
		expect(doubles.get('P0')!.releaseSuccesses).toEqual([true]) // unchanged — abort is a no-op
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('abort no-ops on an unknown transaction code', async () => {
		const { graph } = linear(3)
		const { net, doubles } = makeNet({ graph })

		await net.consensusNode('P0').abort('not-a-real-transaction-code')
		await net.clock.runUntilIdle()

		expect(doubles.get('P0')!.releaseSuccesses).toEqual([])
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('abort no-ops on an already-settled transaction — no second release', async () => {
		const { names, graph, members } = linear(3)
		const { net, doubles } = makeNet({ graph })
		const tx = await runLift(net, { members, route: names, payload: PAYLOAD })
		expect(await net.consensusNode('P0').outcome(tx)).toBe('commit')

		await net.consensusNode('P0').abort(tx)
		await net.clock.runUntilIdle()

		expect(await net.consensusNode('P0').outcome(tx)).toBe('commit')
		expect(doubles.get('P0')!.releaseSuccesses).toEqual([true]) // unchanged
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('consensus end to end — per-node safety limits wire through the network factory', () => {
	// NOTE: these cover a SHARED lowered ceiling. A genuinely mixed-ceiling lift (minter high, one relay low → that
	// relay rejects while others accept) is not exercised end-to-end; the rejecting-relay mechanism itself is unit-
	// tested in participant.test.ts ('a node with a lowered maxTtlMs rejects an inbound transaction code...'). Add a
	// mixed-ceiling network case here if asymmetric ceilings ever become a real scenario (see design.md principle 0).
	it('a lowered shared maxTtlMs clamps the minted code AND the lift still commits (proceed clamp and rule in step)', async () => {
		// Every node shares a 5-min ceiling (below the 10-min DEFAULT_TTL). proceed must clamp the code it mints to
		// that ceiling, and every relay's new-record TransactionCode rule must accept a code at that ceiling — the two
		// sites read one option, so they stay in step. If proceed clamped to the default (or the rule used the default
		// ceiling) the lifetime below would mismatch, or a relay would reject and the lift would not settle everywhere.
		const CEILING = 300_000
		const { names, graph } = linear(3)
		const { net } = makeNet({ graph, maxTtlMsFor: () => CEILING })
		const { plan, query } = handPlan(net, 99)

		const startNow = net.clock.now() // the clock proceed mints against (nothing has advanced it yet)
		const record = await net.consensusNode('P0').proceed({ plan, query, payload: PAYLOAD })
		await net.clock.runUntilIdle()

		expect(await outcomes(net, names, record.transactionCode)).toEqual(names.map(() => 'commit')) // settles everywhere
		expect(expiresAt(record.transactionCode) - startNow).toBe(CEILING) // clamped to the shared ceiling, not DEFAULT_TTL
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('maxProofFacesPerSignerFor reaches a node store: a lowered cap retains fewer equivocation faces', async () => {
		// A pure wiring check: the factory must build that node's MemoryTrxStore with the lowered cap. Two distinct
		// faces from one signer, cap 1 → only the first is retained.
		const { graph } = linear(3)
		const { net } = makeNet({ graph, maxProofFacesPerSignerFor: () => 1 })
		const store = net.consensusStoreOf('P0')
		await store.saveProof('tx-wire', { type: 'C', address: 'bob', value: 'faceC' })
		await store.saveProof('tx-wire', { type: 'NC', address: 'bob', value: 'faceNC' }) // distinct face, over the cap
		expect(await store.getProof('tx-wire', 'bob')).toHaveLength(1)
	})
})

describe('consensus end to end — a discovered referee reaches the vote count (real plan, no shortcut)', () => {
	// The headline the regression check asked for: a voter nominated *during a real route search* travels
	// discovery → topology → the vote count, with no buildLift spec shortcut for the voter set. Every member
	// a real `discover` emits is `[P]` (see makeFindAddress), so the ONLY way a `[V]` member enters a
	// discovered plan is a participant's `dependsOn` nomination — which makes the nominated referee the
	// *sole* voter and gives us clean outcome control. The referee rides no tally link; its vote reaches the
	// originator over the originator's stamped contact point.
	const PAYEE: Target = { address: { key: 'Z' } }
	const INTENTS: Record<string, Terms> = { L: { balance: 100 } }

	/** The line O—A—B—Z plus an edge-less R; nominated by whichever nodes `nomineesFor` names. */
	function lineToZ(): NetworkGraph<Terms> {
		return makeGraph(['O', 'A', 'B', 'Z', 'R'], [['oa', 'O', 'A'], ['ab', 'A', 'B'], ['bz', 'B', 'Z']])
	}

	/** Run a real search O→Z, driving the clock to settle it, and return the chosen plan + a mint query. */
	async function searchToZ(net: InMemoryNetwork<Terms, Payload>): Promise<{ plan: Plan<Terms, Payload>; query: UniQuery<Terms> }> {
		const search = net.discover('O', PAYEE, INTENTS)
		await net.clock.runUntilIdle()
		const result = await search
		expect(result.plans.length).toBeGreaterThan(0) // the route must be found for the mint to mean anything
		const query: UniQuery<Terms> = {
			target: PAYEE,
			sessionCode: result.sessionCode,
			intents: INTENTS,
			maxDepth: 7,
			method: DEFAULT_CONSENSUS_METHOD,
			ruleSet: RULE_SET,
			ruleSetValues: {},
		}
		return { plan: result.plans[0], query }
	}

	/** Whether any topology link touches `key` as a source or target. */
	function ridesALink(record: TrxRecord<Terms, Payload>, key: string): boolean {
		return Object.values(record.topology.links).some((link) => link.source === key || link.target === key)
	}

	it('a referee nominated mid-search is a V member riding no link, and its lone C commits the whole route', async () => {
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'A' ? [{ name: 'R' }] : []) })
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		const refKey = net.memberKey('R')
		const refMember = record.topology.members.find((member) => member.address.key === refKey)
		expect(refMember).toBeDefined()
		expect(refMember!.types).toContain(VOTER) // folded in as a voter through prependMatch, from A's dependsOn
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // R is the sole voter
		expect(ridesALink(record, refKey)).toBe(false) // a referee rides no tally edge
		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['commit', 'commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it("the referee's NC flips the outcome: as the sole voter, its no-commit voids the whole route", async () => {
		const { net } = makeNet({
			graph: lineToZ(),
			nomineesFor: (name) => (name === 'A' ? [{ name: 'R' }] : []),
			resourceSpecs: { R: { shouldCommit: false } },
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['void', 'void', 'void', 'void', 'void'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('nominated by two participants, the referee is folded in once and counted once (still commits)', async () => {
		const { net } = makeNet({
			graph: lineToZ(),
			nomineesFor: (name) => (name === 'A' || name === 'B' ? [{ name: 'R' }] : []),
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		const voters = record.topology.members.filter((member) => member.types.includes(VOTER))
		expect(voters).toHaveLength(1) // prependMatch de-duped the two nominations into one member
		expect(voters[0].address.key).toBe(net.memberKey('R'))
		// If R were double-weighted the voter set would be size 2, its single counted vote (commits dedupe by
		// address) would be 1/2 — no majority — and the route would stay `pending`. `commit` proves single weight.
		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['commit', 'commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('two participants nominating distinct referees assemble a two-voter set through the real search, and commit', async () => {
		// The one real-`discover` shape the single-referee tests above cannot reach: a *multi-voter* set
		// assembled by discovery. A folds in R1, B folds in R2 — two different nominees, so prependMatch
		// appends each as its own missing member (not the de-dup/upgrade path of the "nominated by two" test).
		// Both commit → strict 2/2 majority → the whole route commits, proving the folding of multiple distinct
		// discovered voters and the majority count over them (the stall side of that count lives in the
		// buildLift "voter set sizes" tests, which already cover a 1/2 split settling neither way).
		const graph = makeGraph(['O', 'A', 'B', 'Z', 'R1', 'R2'], [['oa', 'O', 'A'], ['ab', 'A', 'B'], ['bz', 'B', 'Z']])
		const { net } = makeNet({
			graph,
			nomineesFor: (name) => (name === 'A' ? [{ name: 'R1' }] : name === 'B' ? [{ name: 'R2' }] : []),
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		const voterKeys = record.topology.members.filter((member) => member.types.includes(VOTER)).map((member) => member.address.key)
		expect(voterKeys).toHaveLength(2) // two distinct referees, each folded in once
		expect(new Set(voterKeys)).toEqual(new Set([net.memberKey('R1'), net.memberKey('R2')]))
		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R1', 'R2'], tx)).toEqual(['commit', 'commit', 'commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a self-voting originator folds to ONE [P,V] member and its own commit settles the route', async () => {
		// The self-vote path (makeFindAddress `selfVotes`): the originator votes its own leg, so it comes out
		// of a real `discover` as a single [P,V] member — no separate nominee, no duplicate key — and is the
		// lift's sole voter. Before the `selfVotes` knob, discovery could only emit [P] self members, so a
		// self-vote was impossible to express through the protocol.
		const { net } = makeNet({ graph: lineToZ(), selfVotes: (name) => name === 'O' })
		const { plan, query } = await searchToZ(net)

		// The plan is still NAME-keyed here (pre-mint): the originator is one member carrying both roles.
		const planO = plan.members.filter((member) => member.address.key === 'O')
		expect(planO).toHaveLength(1) // folded once, not duplicated by the self-vote
		expect(planO[0].types).toContain(PART)
		expect(planO[0].types).toContain(VOTER)

		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD) // did NOT throw "no voter"
		const oKey = net.memberKey('O')
		const recordO = record.topology.members.filter((member) => member.address.key === oKey)
		expect(recordO).toHaveLength(1) // single membership — the circular-originator-style one-member-two-roles shape
		expect(recordO[0].types).toEqual([PART, VOTER]) // deterministic [P,V] order (DAG-CBOR-signed)
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // O is the sole voter

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a self-voting TERMINUS folds to ONE [P,V] member — its vote is conveyed by its matching neighbour', async () => {
		// The terminus is the one node NOT folded by its own self-prepend: a neighbour (B) peer-matches it from
		// adjacency, and foldPlans dedupes by path (first plan wins), so Z's own `[P,V]` self-prepend plan is
		// dropped in favour of B's peerMatch plan. The peerMatch must therefore carry Z's OWN declared roles
		// (makeFindAddress now reads `selfVotes(neighbour)`), or a self-voting payee silently loses its vote —
		// which was the case until this fix, despite the foundation ticket's review assuming the terminus folded
		// via self-prepend like the originator. mintFromPlan would then throw on an empty voter set.
		const { net } = makeNet({ graph: lineToZ(), selfVotes: (name) => name === 'Z' })
		const { plan, query } = await searchToZ(net)
		const planZ = plan.members.filter((member) => member.address.key === 'Z')
		expect(planZ).toHaveLength(1) // folded once, not duplicated by the self-vote
		expect(planZ[0].types).toContain(PART)
		expect(planZ[0].types).toContain(VOTER)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD) // did NOT throw "no voter"
		const zKey = net.memberKey('Z')
		const recordZ = record.topology.members.filter((member) => member.address.key === zKey)
		expect(recordZ).toHaveLength(1) // single membership — the one-member-two-roles shape
		expect(recordZ[0].types).toEqual([PART, VOTER]) // deterministic [P,V] order (DAG-CBOR-signed)
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // Z is the sole voter
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a referee nominated by the TERMINUS is a V member riding no link, and its lone C commits the whole route', async () => {
		// The headline regression: before this fix, makeFindAddress's peerMatch branch conveyed a matched
		// neighbour's roles (selfTypes) but never its dependsOn, so a terminus's OWN nomination was silently
		// dropped — exactly the self-vote gap the TERMINUS test above fixed, but for `nomineesFor` instead of
		// `selfVotes`. Z is the payee/terminus here, not an interior node, so this is the ONE path through which
		// a terminus's nomination can ever reach a plan: B's peerMatch for Z must carry Z's own dependsOn.
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'Z' ? [{ name: 'R' }] : []) })
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)

		const refKey = net.memberKey('R')
		const refMember = record.topology.members.find((member) => member.address.key === refKey)
		expect(refMember).toBeDefined() // before the fix: no such member — the nomination vanished, and the only
		// voter (self-votes aside) is the empty set, which mintFromPlan rejects as "no voter"
		expect(refMember!.types).toEqual([VOTER]) // referee only — not on the route, not self-voting
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // R is the sole voter
		expect(ridesALink(record, refKey)).toBe(false) // a referee rides no tally edge

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['commit', 'commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it("the TERMINUS's referee votes NC: as the sole voter, its no-commit voids the whole route", async () => {
		// Proves R is a real, outcome-controlling voter (not a cosmetic member that happens to be present).
		const { net } = makeNet({
			graph: lineToZ(),
			nomineesFor: (name) => (name === 'Z' ? [{ name: 'R' }] : []),
			resourceSpecs: { R: { shouldCommit: false } },
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['void', 'void', 'void', 'void', 'void'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a TERMINUS that both self-votes AND nominates a referee assembles a two-voter set through the peer-match path', async () => {
		// Both knobs through the ONE code path that conveys a terminus's declared membership (B's peerMatch for
		// Z): Z's self-vote (selfTypes) and Z's nomination of R (dependsOn) must both ride along, landing as two
		// distinct voters — not folded into one, not dropped.
		const { net } = makeNet({
			graph: lineToZ(),
			selfVotes: (name) => name === 'Z',
			nomineesFor: (name) => (name === 'Z' ? [{ name: 'R' }] : []),
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)

		const zKey = net.memberKey('Z')
		const recordZ = record.topology.members.filter((member) => member.address.key === zKey)
		expect(recordZ).toHaveLength(1) // self-vote folded, not duplicated by the nomination
		expect(recordZ[0].types).toEqual([PART, VOTER])

		const refKey = net.memberKey('R')
		const refMember = record.topology.members.find((member) => member.address.key === refKey)
		expect(refMember).toBeDefined()
		expect(refMember!.types).toEqual([VOTER])

		const voters = record.topology.members.filter((member) => member.types.includes(VOTER))
		expect(voters).toHaveLength(2) // Z (self-vote) and R (nominee): two distinct voters, strict 2/2 majority

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z', 'R'], tx)).toEqual(['commit', 'commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a TERMINUS nominating an on-path node folds to ONE [P,V] member through the peer-match path', async () => {
		// The symmetric twin of "an on-path nominee" below, but nominated by the TERMINUS: Z names B, which is
		// already on the route. B must still surface exactly once, as [P,V] — not duplicated, not demoted.
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'Z' ? [{ name: 'B' }] : []) })
		const { plan, query } = await searchToZ(net)

		const planB = plan.members.filter((member) => member.address.key === 'B')
		expect(planB).toHaveLength(1) // one member — not a separate referee, not a dropped vote
		expect(planB[0].types).toContain(PART)
		expect(planB[0].types).toContain(VOTER)

		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		const bKey = net.memberKey('B')
		const recordB = record.topology.members.filter((member) => member.address.key === bKey)
		expect(recordB).toHaveLength(1)
		expect(recordB[0].types).toEqual([PART, VOTER])
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // B is the sole voter
		expect(ridesALink(record, bKey)).toBe(true) // B is on the route, unlike an off-path referee

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('an on-path nominee folds to ONE [P,V] member — the vote is not dropped, the member is not duplicated', async () => {
		// The second gap the ticket fixes: A nominates B as a voter, and B ALSO sits on the money route
		// O—A—B—Z. By the time A's nomination folds, B is already present as a [P] route member, so it takes
		// prependMatch's "upgrade" branch — which (before the fix) merged physical/secret but NOT types, so
		// the [V] nomination was silently dropped. With the types-union, B folds to one [P,V] member: on a
		// tally edge AND the sole voter. (Contrast the off-path referee tests above, where R lands as its own
		// separate [V] member via the `missing` branch.)
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'A' ? [{ name: 'B' }] : []) })
		const { plan, query } = await searchToZ(net)

		const planB = plan.members.filter((member) => member.address.key === 'B')
		expect(planB).toHaveLength(1) // one member — not a separate referee, not a dropped vote
		expect(planB[0].types).toContain(PART)
		expect(planB[0].types).toContain(VOTER)

		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		const bKey = net.memberKey('B')
		const recordB = record.topology.members.filter((member) => member.address.key === bKey)
		expect(recordB).toHaveLength(1) // the double-count watch-out: B is the matched member AND the nominee, counted once
		expect(recordB[0].types).toEqual([PART, VOTER]) // [P] + nominated [V] ⇒ [P,V], in order
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // B is the sole voter
		expect(ridesALink(record, bKey)).toBe(true) // unlike an off-path referee, B rides a tally edge

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a node that BOTH self-votes AND is nominated on-path stays ONE [P,V] member (the union dedupes)', async () => {
		// Edge case the ticket calls out: B votes its own leg (selfVotes) AND A nominates B, with B on the
		// route. B prepends itself as [P,V]; A's [V] nomination then folds over the already-present B through
		// the upgrade branch, where unionMemberTypes dedupes the re-added V — so B is still exactly one [P,V]
		// member, never doubled. This is the dedupe guarantee behind the double-count watch-out.
		const { net } = makeNet({
			graph: lineToZ(),
			selfVotes: (name) => name === 'B',
			nomineesFor: (name) => (name === 'A' ? [{ name: 'B' }] : []),
		})
		const { plan, query } = await searchToZ(net)
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		const bKey = net.memberKey('B')
		const recordB = record.topology.members.filter((member) => member.address.key === bKey)
		expect(recordB).toHaveLength(1) // self-vote + nomination collapse to one member, not two
		expect(recordB[0].types).toEqual([PART, VOTER]) // V added once, order held
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1)

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('an on-route node that nominates ITSELF folds to ONE [P,V] member — no duplicate, the record commits', async () => {
		// The self-nomination gap: A nominates A — its OWN self match depends on itself. A sits on the money route
		// O—A—B—Z, so by the time A prepends itself its [V] self-nomination has nowhere to merge yet (A is not in
		// `plan.members` — it is being prepended in that same call). Before the fix prependMatch appended the
		// self-nomination as a stray second member with A's key, and `update` rejected the record with
		// `Duplicate member entry in topology`. Now the self-nomination unions into A's own member — one [P,V],
		// the same shape `selfVotes` produces — so there is no duplicate and the lift settles. This is the
		// `well-known`-on-route-hub case distilled: the hub nominates itself because every node nominates the hub.
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'A' ? [{ name: 'A' }] : []) })
		const { plan, query } = await searchToZ(net)

		const planA = plan.members.filter((member) => member.address.key === 'A')
		expect(planA).toHaveLength(1) // ONE member — the self-nomination did not add a stray duplicate
		expect(planA[0].types).toContain(PART)
		expect(planA[0].types).toContain(VOTER) // [P] route member + its own [V] self-nomination ⇒ one [P,V]

		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD) // did NOT throw "Duplicate member entry in topology"
		const aKey = net.memberKey('A')
		const recordA = record.topology.members.filter((member) => member.address.key === aKey)
		expect(recordA).toHaveLength(1) // self-nomination collapsed into the one member, not two sharing a key
		expect(recordA[0].types).toEqual([PART, VOTER]) // [P] + self-nominated [V] ⇒ [P,V], in order
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // A is the sole voter
		expect(ridesALink(record, aKey)).toBe(true) // A votes its own leg — it rides a tally edge, not an off-path referee

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('an on-route node nominating an UPSTREAM route node (the originator) folds to ONE [P,V] — no duplicate, commits', async () => {
		// The symmetric twin of the self-nomination case above: A nominates O, and O is UPSTREAM of A on the
		// money route O—A—B—Z (the originator prepends itself LAST). By the time A prepends itself carrying
		// `dependsOn:[O]`, O is not yet in `plan.members`, so O fell into prependMatch's `missing` branch and was
		// appended as a stray [V] member; O then prepended itself as [P], leaving two members sharing O's key —
		// which `mintFromPlan` (and `NoDuplicateMembers`) rejected with `Duplicate member entry in topology`,
		// aborting the whole consensus sweep. Now O's self-prepend folds that earlier stray copy into its own
		// member (the `priorSelf` fold), so O surfaces as ONE [P,V] member and the lift settles. This is the
		// `well-known`-hub-is-originator case distilled (every node nominates the busiest hub = the payer).
		const { net } = makeNet({ graph: lineToZ(), nomineesFor: (name) => (name === 'A' ? [{ name: 'O' }] : []) })
		const { plan, query } = await searchToZ(net)

		const planO = plan.members.filter((member) => member.address.key === 'O')
		expect(planO).toHaveLength(1) // ONE member — the upstream nomination did not leave a stray duplicate
		expect(planO[0].types).toContain(PART)
		expect(planO[0].types).toContain(VOTER) // O's [P] route member + A's [V] nomination of it ⇒ one [P,V]

		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD) // did NOT throw "Duplicate member entry in topology"
		const oKey = net.memberKey('O')
		const recordO = record.topology.members.filter((member) => member.address.key === oKey)
		expect(recordO).toHaveLength(1) // the stray upstream copy folded in, not two members sharing a key
		expect(recordO[0].types).toEqual([PART, VOTER]) // [P] + nominated [V] ⇒ [P,V], in order
		expect(record.topology.members.filter((member) => member.types.includes(VOTER))).toHaveLength(1) // O is the sole voter

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()
		expect(await outcomes(net, ['O', 'A', 'B', 'Z'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('a circular originator (payee = self) mints a valid two-link ring and commits (hand-built plan)', async () => {
		// A real `discover` toward literally-self now fans out and can return a ring (see discovery.test.ts
		// "circular / clearing loop"); here the plan is still built by hand and fed through mintFromPlan to
		// isolate the two-link mint/settle shape from discovery. A 2-node ring needs two PARALLEL edges:
		// makeNonce depends only on the link id, so one edge would collide both ring links.
		const graph: NetworkGraph<Terms> = {
			nodes: ['O', 'X'],
			links: [
				{ id: 'ox1', node1: 'O', node2: 'X', intents: { L: { balance: 100 } } },
				{ id: 'ox2', node1: 'O', node2: 'X', intents: { L: { balance: 100 } } },
			],
		}
		const { net } = makeNet({ graph })
		const session = generate(DEFAULT_TTL, { now: net.clock.now(), random: new SeededRandom(5) })
		const plan: Plan<Terms, Payload> = {
			members: [
				{ types: [PART, VOTER], address: { key: 'O' } },
				{ types: [PART], address: { key: 'X' } },
			],
			path: [
				{ nonce: makeNonce(session, 'ox1'), intents: { L: { balance: 100 } } },
				{ nonce: makeNonce(session, 'ox2'), intents: { L: { balance: 100 } } },
			],
		}
		const query: UniQuery<Terms> = {
			target: { address: { key: 'O' } },
			sessionCode: session,
			intents: INTENTS,
			maxDepth: 8,
			method: DEFAULT_CONSENSUS_METHOD,
			ruleSet: RULE_SET,
			ruleSetValues: {},
		}
		const { record, transactionCode: tx } = net.mintFromPlan('O', query, plan, PAYLOAD)
		expect(Object.keys(record.topology.links)).toHaveLength(2) // ring: O→X (ox1) and X→O (ox2)

		await net.consensusNode('O').start(record)
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['O', 'X'], tx)).toEqual(['commit', 'commit'])
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — determinism', () => {
	it('two runs from the same seed and codes produce byte-identical trace streams', async () => {
		// Same keys (seed-derived) + same codes (seeded mint) + same topology ⇒ identical signatures, identical
		// push scheduling, identical fire order — so the whole TraceEvent stream reproduces. This is the
		// reproducibility contract tallysim-consensus relies on.
		const sessionCode = generate(600_000, { now: 0, random: new SeededRandom(42) })
		const transactionCode = generate(600_000, { now: 1, random: new SeededRandom(43) })

		async function capture(): Promise<TraceEvent[]> {
			const { names, graph, members } = linear(3)
			const { net, traces } = makeNet({ graph, seed: 'determinism' })
			await runLift(net, { members, route: names, payload: PAYLOAD, sessionCode, transactionCode })
			return traces
		}

		const first = await capture()
		const second = await capture()
		expect(first.length).toBeGreaterThan(0)
		expect(second).toEqual(first)
	})
})

describe('consensus end to end — record availability (a pull routes around a refuser)', () => {
	it('a linear chain with contact points: an interior refuser cuts the far member off from the push, but the recovery loop pulls it around and settles it', async () => {
		// O—V—R—F. V (the sole voter) and O publish contact points. R refuses to relay the commit phase, so
		// the commit reaches O and V (directly) and R (delivered to it), but R forwards nothing onward — F,
		// whose only neighbour is R and which has no contact point, is cut off from the PUSH. F stays pending
		// after the push diffuses; then F's **recovery timer** fires at ~expiry+grace (still inside runLift's
		// runUntilIdle) and pulls O's settled record over O's contact point (no direct F—O edge, so no interior
		// refuser in the way) — settling F automatically, with NO manual fetchOutcome. This is the hard case
		// principle 3 names: on a linear chain, only the timer-driven recovery loop routes a member around a refuser.
		const graph = makeGraph(
			['O', 'V', 'R', 'F'],
			[
				['ov', 'O', 'V'],
				['vr', 'V', 'R'],
				['rf', 'R', 'F'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART], physical: true },
			{ name: 'V', roles: [PART, VOTER], physical: true },
			{ name: 'R', roles: [PART] },
			{ name: 'F', roles: [PART] },
		]
		const { net, doubles, traces } = makeNet({ graph, refuseRelay: (n) => n === 'R' })
		const tx = await runLift(net, { members, route: ['O', 'V', 'R', 'F'], payload: PAYLOAD })

		// With the recovery loop, F settles by itself: its timer fired during runLift, pulled O/V around R, and
		// merged the commit. No manual fetchOutcome anywhere — the whole route commits, F releasing exactly once.
		expect(await outcomes(net, ['O', 'V', 'R', 'F'], tx)).toEqual(['commit', 'commit', 'commit', 'commit'])
		expect(doubles.get('F')!.releaseSuccesses).toEqual([true]) // released exactly once, success

		// F's recovery pull is traced: it asked every reachable peer (both contact points plus its sole link
		// peer R) and recorded a per-peer `record-pulled` — ok:true from O and V (both already committed and
		// willing to serve), ok:false from R (the refuser serves no pulls either). This proves the LOOP ran.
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

		expect(net.clock.pendingTimers).toBe(0) // F settled → its loop cleared; no node left polling
		expect(net.deliveryErrors).toEqual([])
	})

	it('the same chain without contact points: the far member has no path to a voter and stays pending even after a pull', async () => {
		// Drop every contact point. F's only reachable peer is the refuser R, which serves no pull, so there
		// is no path to the voter at all — the linear contrast to the circular case below.
		const graph = makeGraph(
			['O', 'V', 'R', 'F'],
			[
				['ov', 'O', 'V'],
				['vr', 'V', 'R'],
				['rf', 'R', 'F'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART] },
			{ name: 'V', roles: [PART, VOTER] },
			{ name: 'R', roles: [PART] },
			{ name: 'F', roles: [PART] },
		]
		// F runs a recovery loop (it cooperates), but its only reachable peer is the refuser R, which serves no
		// pull — so F makes no progress and abandons at the give-up ceiling (kept small for speed).
		const { net, doubles } = makeNet({ graph, refuseRelay: (n) => n === 'R', recoveryGiveupMs: 60_000 })
		const tx = await runLift(net, { members, route: ['O', 'V', 'R', 'F'], payload: PAYLOAD })

		expect(await outcomes(net, ['O', 'V', 'R', 'F'], tx)).toEqual(['commit', 'commit', 'commit', 'pending'])
		expect(await net.consensusNode('F').fetchOutcome(tx)).toBe('pending') // R serves no pull; no other path exists
		expect(doubles.get('F')!.releaseSuccesses).toEqual([])
		expect(net.clock.pendingTimers).toBe(0) // F abandoned; the heap drained
		expect(net.deliveryErrors).toEqual([])
	})

	it('a circular lift routes around one refuser with no contact points at all', async () => {
		// Ring A—B—C—A, A the sole voter, B refuses to relay. A pushes its commit to both neighbours directly
		// (ab and ca), so C is reached over ca without ever going through B. The whole ring commits.
		const graph = makeGraph(
			['A', 'B', 'C'],
			[
				['ab', 'A', 'B'],
				['bc', 'B', 'C'],
				['ca', 'C', 'A'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART, VOTER] },
			{ name: 'B', roles: [PART] },
			{ name: 'C', roles: [PART] },
		]
		const { net, doubles } = makeNet({ graph, refuseRelay: (n) => n === 'B' })
		const tx = await runLift(net, { members, route: ['A', 'B', 'C', 'A'], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['commit', 'commit', 'commit'])
		for (const name of ['A', 'B', 'C']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('the originator goes silent after promising: the two voters still reach a majority over their contact points and commit', async () => {
		// V1—O—V2, O the [P]-only minter, V1/V2 the voters with contact points. O promises, then goes silent
		// for the commit phase. The voters exchange their commits directly (contact point to contact point),
		// reach 2 of 2, and commit; O, which receives no commit, stays pending. The lift settles without the
		// originator online post-promise.
		const graph = makeGraph(
			['V1', 'O', 'V2'],
			[
				['vo', 'V1', 'O'],
				['ov2', 'O', 'V2'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART] },
			{ name: 'V1', roles: [PART, VOTER], physical: true },
			{ name: 'V2', roles: [PART, VOTER], physical: true },
		]
		const { net, doubles } = makeNet({ graph, silentAfterPromise: (n) => n === 'O' })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['V1', 'O', 'V2'], payload: PAYLOAD })
		await net.consensusNode('O').start(record) // O injects and promises, then falls silent for commits
		await net.clock.runUntilIdle()

		expect(await outcomes(net, ['V1', 'O', 'V2'], tx)).toEqual(['commit', 'pending', 'commit'])
		expect(doubles.get('V1')!.releaseSuccesses).toEqual([true])
		expect(doubles.get('V2')!.releaseSuccesses).toEqual([true])
		expect(doubles.get('O')!.releaseSuccesses).toEqual([]) // O never saw the commit → never released
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})

	it('the payee goes silent after its promise reached the originator: minting already happened, so the lift still commits', async () => {
		// O—A—Z, O the origin and sole voter, Z the payee. Z's promise reaches O via A (promise phase always
		// flows) before Z goes silent; O votes and settles, A commits, and A's commit to Z is dropped. The
		// originator holds the full plan, so Z's silence does not block settlement — O and A commit, Z pends.
		const graph = makeGraph(
			['O', 'A', 'Z'],
			[
				['oa', 'O', 'A'],
				['az', 'A', 'Z'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'O', roles: [PART, VOTER] },
			{ name: 'A', roles: [PART] },
			{ name: 'Z', roles: [PART] },
		]
		const { net, doubles } = makeNet({ graph, silentAfterPromise: (n) => n === 'Z' })
		const tx = await runLift(net, { members, route: ['O', 'A', 'Z'], payload: PAYLOAD })

		expect(await outcomes(net, ['O', 'A', 'Z'], tx)).toEqual(['commit', 'commit', 'pending'])
		expect(doubles.get('O')!.releaseSuccesses).toEqual([true])
		expect(doubles.get('A')!.releaseSuccesses).toEqual([true])
		expect(doubles.get('Z')!.releaseSuccesses).toEqual([]) // Z never saw the commit → never released
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — settling by deadline', () => {
	it('a promise phase that only completes after the code expires voids the whole route by deadline', async () => {
		// A—B carries a 400_000 ms latency; A—V (the sole voter) is instant. A promises at t=0 and reaches V at
		// once, but B's promise does not arrive until t=400_000; B then completes the promise phase. By the 600_000
		// ms code expiry the completed set has not yet returned to A over the slow ab link. The recovery loop
		// closes the gap: A's recovery timer fires at ~605_000 and PULLS B's already-complete promise set (the
		// harness pull ignores link latency, resolving immediately — so A need not wait for the 800_000 ms push),
		// completes A's promise phase, and force-re-pushes the complete set to V. V's completing-promise update
		// now lands post-expiry: castCommit's expired path votes NC, and as the sole voter that voids the whole
		// route. So this exercises deadline-DRIVEN settlement reached by the recovery pull. Keep the ab latency
		// 400_000: a single hop leaves B's promise margin ≥ 30_000, yet the push cannot return before expiry.
		const graph = makeGraph(['A', 'B', 'V'], [['ab', 'A', 'B'], ['av', 'A', 'V']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART] },
			{ name: 'V', roles: [VOTER] },
		]
		const { net, doubles } = makeNet({ graph, conditions: { ab: { latencyMs: 400_000 } } })
		const tx = await runLift(net, { members, route: ['A', 'B'], extraLinks: [['A', 'V']], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'V'], tx)).toEqual(['void', 'void', 'void'])
		for (const name of ['A', 'B', 'V']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([false]) // released once, as a void
		}
		expect(net.clock.pendingTimers).toBe(0) // the route voids at the first recovery tick; every loop clears
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — void on an incomplete promise set', () => {
	it('a voter whose downstream participant never promises votes NC at its deadline and voids the reachable arm', async () => {
		// A—B—C, route A→B→C, with the B—C link DROPPED so C never receives the record and never promises:
		// the promise phase can NEVER complete. B is the sole voter. At its own deadline (the recovery one-shot
		// at expiry+skew) B — having already promised, so the participant branch is satisfied — casts a deadline
		// `NC` on the INCOMPLETE set (the void-on-incomplete behaviour this ticket adds) and, as the sole voter,
		// that strict void majority settles B as void. B pushes its void over the open ab link to A; A is a pure
		// participant, so it never self-voids, but the void-majority check (which runs before the promise-phase
		// gate) settles A void the instant B's verified NC arrives. C holds no record at all → pending forever.
		const graph = makeGraph(['A', 'B', 'C'], [['ab', 'A', 'B'], ['bc', 'B', 'C']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'B', roles: [PART, VOTER] },
			{ name: 'C', roles: [PART] },
		]
		const { net, doubles } = makeNet({ graph, conditions: { bc: { drop: true } }, recoveryGiveupMs: 60_000 })
		const tx = await runLift(net, { members, route: ['A', 'B', 'C'], payload: PAYLOAD })

		expect(await outcomes(net, ['A', 'B', 'C'], tx)).toEqual(['void', 'void', 'pending'])
		expect(doubles.get('A')!.releaseSuccesses).toEqual([false]) // released once, as a void
		expect(doubles.get('B')!.releaseSuccesses).toEqual([false]) // the voter voided on the incomplete set
		expect(doubles.get('C')!.releaseSuccesses).toEqual([]) // C never held anything → nothing to release
		expect(net.clock.pendingTimers).toBe(0) // A & B clear their loops on settle; C never armed one
		expect(net.deliveryErrors).toEqual([])
	})

	it('a voter on a set that is merely slow (not dead) does NOT void prematurely — it waits and commits', async () => {
		// The safety counterpart that guards the `anyCodeExpired` pre-gate on the voter-void branch. A—V—B, V the
		// sole voter, with the V—B link SLOW (SLOW_MS = 50_000, well under the 600_000 code expiry) rather than
		// dropped. At the mid-run snapshot (before B's completing promise returns) V holds an INCOMPLETE set but
		// its code has NOT expired, so the voter-void branch must NOT fire — V stays `promising`, casts nothing,
		// and has not voided. Once B's promise lands (still pre-expiry) the set completes and V votes C → commit
		// everywhere. If the branch were gated wrong (voiding on incompleteness alone, ignoring expiry) V would
		// have voided at the snapshot — which is exactly what the mid-run `.not.toContain(false)` catches.
		const graph = makeGraph(['A', 'V', 'B'], [['av', 'A', 'V'], ['vb', 'V', 'B']])
		const members: LiftMemberSpec[] = [
			{ name: 'A', roles: [PART] },
			{ name: 'V', roles: [PART, VOTER] },
			{ name: 'B', roles: [PART] },
		]
		const { net, doubles } = makeNet({ graph, conditions: { vb: { latencyMs: SLOW_MS } } })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['A', 'V', 'B'], payload: PAYLOAD })

		await net.consensusNode('A').start(record)
		await net.clock.advance(SLOW_MS / 5) // before B's completing promise returns to V — the set is still incomplete
		expect(await outcomes(net, ['A', 'V', 'B'], tx)).toEqual(['pending', 'pending', 'pending'])
		expect(doubles.get('V')!.releaseSuccesses).not.toContain(false) // V did NOT prematurely void the incomplete set

		await net.clock.runUntilIdle() // B's promise lands pre-expiry; the set completes and V votes C
		expect(await outcomes(net, ['A', 'V', 'B'], tx)).toEqual(['commit', 'commit', 'commit'])
		for (const name of ['A', 'V', 'B']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true])
		}
		expect(net.clock.pendingTimers).toBe(0)
		expect(net.deliveryErrors).toEqual([])
	})
})

describe('consensus end to end — recovery loop heals a network split on rejoin', () => {
	it('two voter islands split by a dropped link stay pending, then both commit once one cross-link reopens', async () => {
		// P0 (a [P]-only minter) links to both voters A and B (p0a, p0b, always open); the two voters also
		// share a direct link ab, which starts DROPPED. P0 refuses to relay the commit phase, so it carries the
		// promise phase (A:P, B:P, P0:P all complete at t≈0) but never forwards a vote. Each voter therefore
		// casts its C at t≈0 (pre-deadline) yet sees only its own — 1 of 2, no majority — and both stall
		// `pending`, each backing off on its recovery timer. P0, which merges both votes, is the one node that
		// reaches 2 of 2 and commits. Flipping ab back open lets a live recovery tick pull the far island's C
		// across the restored link: a majority forms and both voters converge and release. "Any single
		// cross-island link restores the trend toward resolution" (ChipNet § Network splits), driven by the loop.
		const graph = makeGraph(
			['P0', 'A', 'B'],
			[
				['p0a', 'P0', 'A'],
				['p0b', 'P0', 'B'],
				['ab', 'A', 'B'],
			],
		)
		const members: LiftMemberSpec[] = [
			{ name: 'P0', roles: [PART] },
			{ name: 'A', roles: [PART, VOTER] },
			{ name: 'B', roles: [PART, VOTER] },
		]
		const conditions: Record<string, LinkCondition> = { ab: { drop: true } } // mutable: resolveCondition reads it per delivery
		const { net, doubles } = makeNet({ graph, conditions, refuseRelay: (n) => n === 'P0' })
		const { record, transactionCode: tx } = net.buildLift({ members, route: ['P0', 'A'], extraLinks: [['P0', 'B'], ['A', 'B']], payload: PAYLOAD })

		await net.consensusNode('P0').start(record)
		// Drive past the first recovery ticks (~expiry+grace) while the islands are still split. Neither voter
		// can reach the other (ab dropped; P0 relays no commit), so both stay pending and keep backing off.
		await net.clock.advance(650_000)
		expect(await outcomes(net, ['P0', 'A', 'B'], tx)).toEqual(['commit', 'pending', 'pending'])

		conditions.ab.drop = false // restore the single cross-island link
		await net.clock.runUntilIdle() // the next live recovery tick pulls across it; the merged votes form a majority

		expect(await outcomes(net, ['P0', 'A', 'B'], tx)).toEqual(['commit', 'commit', 'commit'])
		for (const name of ['P0', 'A', 'B']) {
			expect(doubles.get(name)!.releaseSuccesses).toEqual([true]) // each released once, success
		}
		expect(net.clock.pendingTimers).toBe(0) // both converged → every loop cleared
		expect(net.deliveryErrors).toEqual([])
	})
})
