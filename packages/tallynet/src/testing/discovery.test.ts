/**
 * End-to-end unidirectional discovery, driven from a payer's own node over the in-memory harness.
 * Where `discovery/participant.test.ts` drives one participant against a stub `queryPeer`, these
 * scenarios wire a whole graph of {@link DiscoveryNode}s and run `net.discover(...)` to completion on
 * the {@link VirtualClock} -- the originator loop, every participant's `enter`/`reenter`, the real
 * per-round time budget and the delivery model all exercised together.
 *
 * The driving pattern throughout (see {@link runDiscovery}):
 *
 *     const p = net.discover(from, target, intents)
 *     await net.clock.runUntilIdle()   // fires every delivery + budget timer, in order
 *     const result = await p
 *
 * ── Two notes for the reader ─────────────────────────────────────────────────────────────────────
 *
 * - **Trace overlap on the originator node.** The originator loop emits `round-started` for each search
 *   round, and the originator's *own local participant* emits its own `round-started` for its sub-query
 *   rounds, so `round-started` appears at both levels on the originator node (intentional, harmless).
 *   `plan-found` does **not** overlap: it is emitted only by the originator loop, exactly once per returned
 *   (ranked + deduped) plan, so its net count equals `result.plans.length`. The originator's own local
 *   participant deliberately traces no `plan-found` (it has no inbound link; see `participant.ts`). These
 *   tests still assert **presence** on both event types; the `plan-found` count is pinned separately below.
 * - **The maxDepth invariant.** A returned plan always satisfies `path.length <= maxDepth`, and the
 *   bound is *tight*: an **L-hop** route is found at exactly `maxDepth = L` (one round per level) and
 *   missed at `maxDepth = L - 1`. This holds even when the target is reached via a peer-match terminus
 *   (a neighbour resolves it from its own adjacency, not a relay the search enters): the peer-match
 *   resolves the last hop without costing an extra round, so an L-hop plan has `path.length = L <=
 *   maxDepth = L`. The `maxDepth boundary` describe proves this edge empirically over a sweep of chain
 *   lengths. (`assertValidPlan` asserts only the loose `<= maxDepth` bound, which holds in every case
 *   including originator-local matches at round 0.)
 *
 *   `maxDepth = L` — not the `2(L − 1)` an earlier version of this suite codified — is the protocol's
 *   true reach. The `2(L − 1)` "reach is ~half the ceiling" figure was an artifact of the `VirtualClock`
 *   under-draining discovery's completion cascade; see `clock.ts`'s `DRAIN_QUIET` NOTE. The simulator's
 *   reach only tells the truth while `DRAIN_QUIET` exceeds that per-level cascade.
 */

import { VirtualClock } from './clock.js'
import { SeededRandom } from './random.js'
import {
	InMemoryNetwork,
	negateNumericTerms,
	randomGraph,
	type LinkCondition,
	type NetworkGraph,
	type NetworkLink,
} from './network.js'
import { defaultHooks, type DiscoveryHooks } from '../discovery/hooks.js'
import type { DiscoveryResult, OriginatorOptions, ScorePlan } from '../discovery/originator.js'
import type { ParticipantOptions } from '../discovery/participant.js'
import { MemberTypes, type DependentMember, type Plan, type Target } from '../discovery/types.js'
import type { TraceEvent } from '../trace.js'

type Terms = { balance: number }
type Payload = string

/* ── harness helpers ──────────────────────────────────────────────────────────────────────────── */

interface NetConfig {
	hooks?: DiscoveryHooks<Terms, Payload> | ((nodeId: string) => DiscoveryHooks<Terms, Payload>)
	scorePlan?: ScorePlan<Terms, Payload>
	conditions?: Record<string, LinkCondition>
	options?: Partial<OriginatorOptions & ParticipantOptions>
	seed?: number
}

/** Build a network over `graph` with a fresh virtual clock, a seeded PRNG and a captured trace log. */
function makeNet(graph: NetworkGraph<Terms>, config: NetConfig = {}): { net: InMemoryNetwork<Terms, Payload>; traces: TraceEvent[] } {
	const traces: TraceEvent[] = []
	const net = new InMemoryNetwork<Terms, Payload>({
		graph,
		clock: new VirtualClock(),
		baseSeed: config.seed ?? 1,
		invertTerms: negateNumericTerms,
		hooks: config.hooks,
		scorePlanFor: () => config.scorePlan,
		conditions: config.conditions,
		options: config.options,
		trace: (event) => traces.push(event),
	})
	return { net, traces }
}

/** Start a search and drive the clock to completion; resolves to the final {@link DiscoveryResult}. */
async function runDiscovery(
	net: InMemoryNetwork<Terms, Payload>,
	from: string,
	target: Target,
	intents: Record<string, Terms>,
	options?: Partial<OriginatorOptions>,
): Promise<DiscoveryResult<Terms, Payload>> {
	const result = net.discover(from, target, intents, options)
	await net.clock.runUntilIdle()
	return result
}

/** A plan's route identity: its path nonces in order. Two plans with the same key are the same route. */
function planPathKey(plan: Plan<Terms, Payload>): string {
	return plan.path.map((link) => link.nonce).join('|')
}

/**
 * Assert a returned plan is a valid route: no nonce repeats, it respects `maxDepth`, and -- once its
 * anonymised path nonces are resolved back to real link ids via every node's store -- its links form a
 * connected chain from `originKey` to `targetKey`, with `members` running origin-first, target-last.
 *
 * `nonceToLinkId` is an optional **pre-merged** nonce→linkId map for the session. `net.nonceToLinkMap`
 * merges every node's store (O(total nodes)), so validating many plans by re-merging per plan is
 * O(plans × nodes) -- the one thing that makes the dense scale cases slow (a dense concluding round
 * can return many plans). A caller validating several plans of one session fetches the map ONCE and
 * passes it here, making validation O(nodes) once + O(plans × hops). Callers that validate a handful of
 * plans pass nothing and re-merge per call (unchanged).
 */
async function assertValidPlan(
	net: InMemoryNetwork<Terms, Payload>,
	links: NetworkLink<Terms>[],
	session: string,
	plan: Plan<Terms, Payload>,
	originKey: string,
	targetKey: string,
	maxDepth: number,
	nonceToLinkId?: Record<string, string>,
): Promise<void> {
	const nonces = plan.path.map((link) => link.nonce)
	expect(new Set(nonces).size).toBe(nonces.length) // no repeated nonce (no cycle survived)
	expect(plan.path.length).toBeLessThanOrEqual(maxDepth)

	const resolved = nonceToLinkId ?? (await net.nonceToLinkMap(session))
	const linkById = new Map(links.map((link) => [link.id, link]))
	let current = originKey
	for (const link of plan.path) {
		const linkId = resolved[link.nonce]
		expect(linkId).toBeDefined()
		const networkLink = linkById.get(linkId)
		expect(networkLink).toBeDefined()
		expect([networkLink!.node1, networkLink!.node2]).toContain(current) // shares a node with the last hop
		current = networkLink!.node1 === current ? networkLink!.node2 : networkLink!.node1
	}
	expect(current).toBe(targetKey) // the chain lands on the target

	expect(plan.members[0].address.key).toBe(originKey)
	expect(plan.members[plan.members.length - 1].address.key).toBe(targetKey)
}

/**
 * Custom hooks replicating ChipNet's single-unit min-balance negotiation: keep only the `'L'` code,
 * require the candidate link and the want to share a sign and the link to carry at least the wanted
 * magnitude, and narrow the terms to exactly the wanted balance. A plan satisfies when every one of
 * its links carries `'L'` at (at least) the wanted balance -- so an empty-path (self-match) plan does
 * NOT satisfy under these hooks (use the defaults for the self-is-target case).
 */
function minBalanceHooks(): DiscoveryHooks<Terms, Payload> {
	return {
		negotiateIntent: ({ code, linkTerms, query }) => {
			if (code !== 'L') {
				return undefined
			}
			const want = query.intents.L as Terms | undefined
			const link = linkTerms.balance
			const need = want?.balance
			if (!need || !link) {
				return undefined
			}
			if (Math.sign(link) === Math.sign(need) && Math.abs(link) >= Math.abs(need)) {
				return { balance: Math.sign(need) * Math.min(Math.abs(link), Math.abs(need)) }
			}
			return undefined
		},
		planSatisfies: (query, plan) => {
			const want = query.intents.L as Terms | undefined
			const need = want?.balance
			if (!need) {
				return false
			}
			return (
				plan.path.length > 0 &&
				plan.path.every((link) => {
					const terms = link.intents.L as Terms | undefined
					return terms !== undefined && Math.sign(terms.balance) === Math.sign(need) && Math.abs(terms.balance) >= Math.abs(need)
				})
			)
		},
	}
}

/** The one extra `'L'` term every synthetic link carries. */
function liftTerms(balance: number): Record<string, Terms> {
	return { L: { balance } }
}

/** A link (or query) carrying BOTH the lift `'L'` and comms `'C'` codes. The default hooks ignore the
 *  terms' *values* (satisfaction is per-code presence), so any finite balances are interchangeable here. */
function liftCommsTerms(l: number, c: number): Record<string, Terms> {
	return { L: { balance: l }, C: { balance: c } }
}

/** A link (or query) carrying only the comms `'C'` code. */
function commsTerms(balance: number): Record<string, Terms> {
	return { C: { balance } }
}

/* ── the ChipNet 6-node happy path, ported with real assertions ───────────────────────────────── */

describe('discovery end to end — ChipNet 6-node happy path', () => {
	const graph: NetworkGraph<Terms> = {
		nodes: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'],
		links: [
			{ id: 'L1', node1: 'N1', node2: 'N2', intents: liftTerms(500) },
			{ id: 'L2', node1: 'N2', node2: 'N3', intents: liftTerms(500) },
			{ id: 'L3', node1: 'N2', node2: 'N4', intents: liftTerms(500) },
			{ id: 'L4', node1: 'N4', node2: 'N5', intents: liftTerms(500) },
			{ id: 'L5', node1: 'N3', node2: 'N6', intents: liftTerms(500) },
		],
	}

	it('finds the one route N1→N2→N3→N6, each link carrying L at the negotiated balance 100', async () => {
		const { net, traces } = makeNet(graph, { hooks: minBalanceHooks() })
		const result = await runDiscovery(net, 'N1', { address: { key: 'N6' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1)
		const plan = result.plans[0]

		// path shape: three hops, each carrying exactly the single 'L' intent negotiated down to 100
		expect(plan.path).toHaveLength(3)
		expect(plan.path.every((link) => Object.keys(link.intents).length === 1)).toBe(true)
		expect(plan.path.every((link) => link.intents.L.balance === 100)).toBe(true)

		// members, in order: originator, the two relays, then the target
		expect(plan.members.map((member) => member.address.key)).toEqual(['N1', 'N2', 'N3', 'N6'])

		// the originator can map its own first-hop nonce back to its real link id (as the commit engine will)
		const map = await net.storeOf('N1').getNonceToLinkMap(result.sessionCode)
		expect(map[plan.path[0].nonce]).toBe('L1')

		// the route resolves to a valid, connected chain N1 → N2 → N3 → N6
		await assertValidPlan(net, graph.links, result.sessionCode, plan, 'N1', 'N6', 7)

		// trace events are present (presence, not counts: the originator node overlaps both roles)
		expect(traces.some((event) => event.type === 'round-started')).toBe(true)
		expect(traces.some((event) => event.type === 'plan-found')).toBe(true)
		expect(net.clock.pendingTimers).toBe(0) // no leaked timers after a full run
	})

	it('dropSession evicts ONE finished session from every node, leaving another session fully usable', async () => {
		const { net } = makeNet(graph, { hooks: minBalanceHooks() })
		// Two complete searches = two sessions, each saving contexts on every visited node.
		const first = await runDiscovery(net, 'N1', { address: { key: 'N6' } }, liftTerms(100))
		const second = await runDiscovery(net, 'N1', { address: { key: 'N5' } }, liftTerms(100))
		expect(first.plans).toHaveLength(1)
		expect(second.plans).toHaveLength(1)
		expect(Object.keys(await net.nonceToLinkMap(first.sessionCode)).length).toBeGreaterThan(0)

		await net.dropSession(first.sessionCode)

		// The dropped session is gone from every node's store (no nonce survives anywhere)…
		expect(await net.nonceToLinkMap(first.sessionCode)).toEqual({})
		// …while the second session's contexts are untouched: its plan still resolves through its own map.
		const survivorMap = await net.storeOf('N1').getNonceToLinkMap(second.sessionCode)
		expect(survivorMap[second.plans[0].path[0].nonce]).toBe('L1')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ── seeded random graph (hundreds of nodes): plan validity ───────────────────────────────────── */

describe('discovery end to end — seeded random graph (300 nodes)', () => {
	/** A 300-node random graph with a guaranteed 4-hop route N0 → N75 → N150 → N225 → N299 embedded. */
	function graph300(): NetworkGraph<Terms> {
		const base = randomGraph<Terms>(300, 600, new SeededRandom(2024), (r) => ({ balance: r.nextFloat() * 1000 - 500 }))
		base.links.push(
			{ id: 'G0', node1: 'N0', node2: 'N75', intents: liftTerms(500) },
			{ id: 'G1', node1: 'N75', node2: 'N150', intents: liftTerms(500) },
			{ id: 'G2', node1: 'N150', node2: 'N225', intents: liftTerms(500) },
			{ id: 'G3', node1: 'N225', node2: 'N299', intents: liftTerms(500) },
		)
		return base
	}

	it('returns only valid routes to the target — distinct path keys, each a chain ending at N299', async () => {
		const graph = graph300()
		const { net } = makeNet(graph, { seed: 7 })
		const result = await runDiscovery(net, 'N0', { address: { key: 'N299' } }, liftTerms(1))

		expect(result.plans.length).toBeGreaterThan(0)
		// no two returned plans are the same route (the same path must never surface twice)
		const keys = result.plans.map(planPathKey)
		expect(new Set(keys).size).toBe(keys.length)
		for (const plan of result.plans) {
			await assertValidPlan(net, graph.links, result.sessionCode, plan, 'N0', 'N299', 7)
		}
		expect(net.clock.pendingTimers).toBe(0)
	}, 30_000)
})

/* ── circular / clearing loop (self is the target: a loop O → … → O) ──────────────────────────── */

describe('discovery end to end — circular / clearing loop', () => {
	/**
	 * Assert a returned plan is a valid clearing LOOP for `originKey`: no nonce repeats; it respects
	 * `maxDepth`; its path nonces resolve (via every node's store) to real link ids forming a connected
	 * chain that starts AND ends at `originKey`; and `originKey` appears in `members` exactly once (it is
	 * both originator and payee). `assertValidPlan` assumes origin ≠ target, so a loop needs its own check.
	 */
	async function assertValidLoop(
		net: InMemoryNetwork<Terms, Payload>,
		links: NetworkLink<Terms>[],
		session: string,
		plan: Plan<Terms, Payload>,
		originKey: string,
		maxDepth: number,
	): Promise<void> {
		const nonces = plan.path.map((link) => link.nonce)
		expect(new Set(nonces).size).toBe(nonces.length) // no repeated nonce survived
		expect(plan.path.length).toBeLessThanOrEqual(maxDepth)
		expect(plan.path.length).toBeGreaterThanOrEqual(2) // a loop is at least two hops (a one-tally bounce is not one)

		const resolved = await net.nonceToLinkMap(session)
		const linkById = new Map(links.map((link) => [link.id, link]))
		let current = originKey
		for (const link of plan.path) {
			const linkId = resolved[link.nonce]
			expect(linkId).toBeDefined()
			const networkLink = linkById.get(linkId)
			expect(networkLink).toBeDefined()
			expect([networkLink!.node1, networkLink!.node2]).toContain(current)
			current = networkLink!.node1 === current ? networkLink!.node2 : networkLink!.node1
		}
		expect(current).toBe(originKey) // the chain returns to the origin

		expect(plan.members.filter((member) => member.address.key === originKey)).toHaveLength(1) // origin once, as both ends
	}

	it('a triangle N0–N1–N2 yields two distinct 3-hop loops; the originator owns both its first and closing hop', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['N0', 'N1', 'N2'],
			links: [
				{ id: 'E01', node1: 'N0', node2: 'N1', intents: liftTerms(500) },
				{ id: 'E12', node1: 'N1', node2: 'N2', intents: liftTerms(500) },
				{ id: 'E20', node1: 'N2', node2: 'N0', intents: liftTerms(500) },
			],
		}
		const { net } = makeNet(graph) // default hooks — every link of a loop carries L
		const result = await runDiscovery(net, 'N0', { address: { key: 'N0' } }, liftTerms(1))

		// Both directions around the ring are distinct routes: N0→N1→N2→N0 and N0→N2→N1→N0.
		expect(result.plans).toHaveLength(2)
		expect(new Set(result.plans.map(planPathKey)).size).toBe(2)
		for (const plan of result.plans) {
			expect(plan.path).toHaveLength(3)
			await assertValidLoop(net, graph.links, result.sessionCode, plan, 'N0', 7)
		}

		// N0 maps BOTH its first-hop and its closing-hop nonce back to a real link id: it enumerated both of
		// its tallies as round-0 candidates, so it owns the first AND the last edge of the loop.
		const ownMap = await net.storeOf('N0').getNonceToLinkMap(result.sessionCode)
		for (const plan of result.plans) {
			expect(ownMap[plan.path[0].nonce]).toBeDefined()
			expect(ownMap[plan.path[plan.path.length - 1].nonce]).toBeDefined()
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a same-tally bounce is cycle-pruned: a two-node ring N0–N1 (one tally) yields no loop, never throwing', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['N0', 'N1'],
			links: [{ id: 'E01', node1: 'N0', node2: 'N1', intents: liftTerms(500) }],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'N0', { address: { key: 'N0' } }, liftTerms(1))

		expect(result.plans).toEqual([]) // the [N0→N1, N0→N1] bounce over one tally is not a loop (Part B)
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('two DISTINCT tallies between N0 and N1 form a real 2-hop clearing loop', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['N0', 'N1'],
			links: [
				{ id: 'A', node1: 'N0', node2: 'N1', intents: liftTerms(500) },
				{ id: 'B', node1: 'N0', node2: 'N1', intents: liftTerms(500) },
			],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'N0', { address: { key: 'N0' } }, liftTerms(1))

		expect(result.plans.length).toBeGreaterThanOrEqual(1) // out over one tally, back over the other
		const ownMap = await net.storeOf('N0').getNonceToLinkMap(result.sessionCode)
		for (const plan of result.plans) {
			expect(plan.path).toHaveLength(2)
			await assertValidLoop(net, graph.links, result.sessionCode, plan, 'N0', 7)
			for (const link of plan.path) {
				expect(ownMap[link.nonce]).toBeDefined() // both hops are N0's own tallies — it owns every edge
			}
		}
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ── not found / unreachable ──────────────────────────────────────────────────────────────────── */

describe('discovery end to end — not found', () => {
	it('a target that is not in the graph yields empty plans and never throws', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B'],
			links: [{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) }],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'Z' } }, liftTerms(1))

		expect(result.plans).toEqual([])
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a target in a disconnected component yields empty plans and never throws', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C', 'D'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'CD', node1: 'C', node2: 'D', intents: liftTerms(500) },
			],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'D' } }, liftTerms(1))

		expect(result.plans).toEqual([])
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ── maxDepth boundary (proves path.length ≤ maxDepth is tight: an L-hop route is found at maxDepth=L) ── */

describe('discovery end to end — maxDepth boundary', () => {
	// A straight chain N0-N1-…-N{L}; the target N{L} is a peer-match terminus (resolved by N{L-1} from its
	// own adjacency). The route is L hops long and is found at exactly maxDepth = L, missed at maxDepth = L-1.
	function chain(L: number): NetworkGraph<Terms> {
		const nodes = Array.from({ length: L + 1 }, (_unused, i) => `N${i}`)
		const links = Array.from({ length: L }, (_unused, i) => ({
			id: `E${i}`,
			node1: `N${i}`,
			node2: `N${i + 1}`,
			intents: liftTerms(500),
		}))
		return { nodes, links }
	}

	it('misses an L-hop route at maxDepth = L-1, with candidates pruned at the ceiling — no throw', async () => {
		for (let L = 2; L <= 6; L++) {
			const graph = chain(L)
			const { net, traces } = makeNet(graph)
			const result = await runDiscovery(net, 'N0', { address: { key: `N${L}` } }, liftTerms(1), { maxDepth: L - 1 })

			expect(result.plans).toEqual([]) // one round short of the terminus
			expect(traces.some((event) => event.type === 'candidate-pruned' && event.reason === 'max-depth')).toBe(true)
			expect(net.clock.pendingTimers).toBe(0)
		}
	})

	it('finds an L-hop route at exactly maxDepth = L, at exactly path length L (one round per level)', async () => {
		for (let L = 2; L <= 6; L++) {
			const graph = chain(L)
			const { net } = makeNet(graph)
			const result = await runDiscovery(net, 'N0', { address: { key: `N${L}` } }, liftTerms(1), { maxDepth: L })

			expect(result.plans).toHaveLength(1)
			expect(result.plans[0].path).toHaveLength(L)
			await assertValidPlan(net, graph.links, result.sessionCode, result.plans[0], 'N0', `N${L}`, L)
			expect(net.clock.pendingTimers).toBe(0)
		}
	})
})

/* ── direct peer & multiple distinct routes ───────────────────────────────────────────────────── */

describe('discovery end to end — direct peer and multiple routes', () => {
	it('a target that is a direct peer is found at path length 1', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B'],
			links: [{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) }],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'B' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1)
		expect(result.plans[0].path).toHaveLength(1)
		expect(result.plans[0].members.map((member) => member.address.key)).toEqual(['A', 'B'])
	})

	it('the same target reachable by two different paths surfaces two distinct candidates', async () => {
		// A diamond: A→B→T and A→C→T. Both paths are length 2 and found in the same round.
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C', 'T'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'AC', node1: 'A', node2: 'C', intents: liftTerms(500) },
				{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
				{ id: 'CT', node1: 'C', node2: 'T', intents: liftTerms(500) },
			],
		}
		const { net } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(2)
		const keys = result.plans.map(planPathKey)
		expect(new Set(keys).size).toBe(2) // two distinct routes, no duplicate of either
		for (const plan of result.plans) {
			await assertValidPlan(net, graph.links, result.sessionCode, plan, 'A', 'T', 7)
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('emits exactly one `plan-found` per returned plan — net count equals result.plans.length (no double-count)', async () => {
		// The same A→B→T / A→C→T diamond returns two distinct routes. A trace consumer counting `plan-found`
		// (the viewer's "paths found") must see exactly 2 — not 4. Before the fix the originator loop traced one
		// per satisfying plan AND the originator's own local participant traced one per folded plan, so a single
		// returned plan produced two `plan-found`. Now only the loop emits, once per returned plan.
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C', 'T'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'AC', node1: 'A', node2: 'C', intents: liftTerms(500) },
				{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
				{ id: 'CT', node1: 'C', node2: 'T', intents: liftTerms(500) },
			],
		}
		const { net, traces } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(2)
		const planFound = traces.filter((event) => event.type === 'plan-found')
		expect(planFound).toHaveLength(result.plans.length) // one per returned plan, net — never doubled
		// Every `plan-found` is emitted by the originator (A), the only node without an inbound link.
		expect(new Set(planFound.map((event) => event.nodeId))).toEqual(new Set(['A']))
		// Each `plan-found` carries its own plan's ordered link-nonce path, index-aligned to result.plans
		// (both in ranked / best-first order) — so a replay draws the exact winning route, not a marker.
		expect(planFound.map((event) => event.path)).toEqual(result.plans.map((plan) => plan.path.map((link) => link.nonce)))
		// The diamond's two routes (A→B→T and A→C→T) are two *distinct* paths, not one path emitted twice.
		expect(new Set(planFound.map((event) => event.path.join('|'))).size).toBe(2)
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a single-route search emits exactly one `plan-found` (the pre-fix bug doubled it)', async () => {
		// One 3-hop route A→B→C→T. One returned plan ⇒ exactly one `plan-found`. This is the shape of the bundled
		// viewer samples, each of which before the fix recorded two `plan-found` for its one committed route.
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C', 'T'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'BC', node1: 'B', node2: 'C', intents: liftTerms(500) },
				{ id: 'CT', node1: 'C', node2: 'T', intents: liftTerms(500) },
			],
		}
		const { net, traces } = makeNet(graph)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1)
		const planFound = traces.filter((event) => event.type === 'plan-found')
		expect(planFound).toHaveLength(1)
		// The one `plan-found` carries the 3-hop route's ordered link nonces, exactly the returned plan's path.
		expect(planFound[0].path).toEqual(result.plans[0].path.map((link) => link.nonce))
		expect(planFound[0].path).toHaveLength(result.plans[0].path.length)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ── latency, drop and sleeping links ─────────────────────────────────────────────────────────── */

describe('discovery end to end — link conditions', () => {
	// The only route to T runs A →(slow)→ B → T. The slow leg outlasts several round budgets.
	const chainToTarget: NetworkGraph<Terms> = {
		nodes: ['A', 'B', 'T'],
		links: [
			{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
			{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
		],
	}

	it('a slow link (latency past a round budget) still folds its answer into a later round — the plan surfaces exactly once', async () => {
		// latency 10_000ms spans rounds 1-3 (cumulative budgets 3.5s, 8.5s, 15s), so B answers in round 3.
		const { net, traces } = makeNet(chainToTarget, { conditions: { AB: { latencyMs: 10_000 } } })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1) // folded in once — never double-counted
		expect(result.plans[0].members.map((member) => member.address.key)).toEqual(['A', 'B', 'T'])
		expect(traces.some((event) => event.type === 'late-answer-folded')).toBe(true)
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a dropped link never answers, so its route never produces a plan — the search ends cleanly at the ceiling', async () => {
		const { net } = makeNet(chainToTarget, { conditions: { AB: { drop: true } } })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toEqual([])
		expect(net.clock.pendingTimers).toBe(0) // a dropped delivery arms no timer; nothing leaks
	})
})

/* ── concurrency: independent originators do not interfere ─────────────────────────────────────── */

describe('discovery end to end — concurrent searches', () => {
	it('two originators searching the same graph at once each find their own target', async () => {
		const graph: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C', 'D'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'BC', node1: 'B', node2: 'C', intents: liftTerms(500) },
				{ id: 'CD', node1: 'C', node2: 'D', intents: liftTerms(500) },
			],
		}
		const { net } = makeNet(graph)

		// Start both searches, then drive the one shared clock once: it interleaves both.
		const fromA = net.discover('A', { address: { key: 'D' } }, liftTerms(100))
		const fromD = net.discover('D', { address: { key: 'A' } }, liftTerms(100))
		await net.clock.runUntilIdle()
		const resultA = await fromA
		const resultD = await fromD

		expect(resultA.plans).toHaveLength(1)
		expect(resultA.plans[0].members.map((member) => member.address.key)).toEqual(['A', 'B', 'C', 'D'])
		expect(resultD.plans).toHaveLength(1)
		expect(resultD.plans[0].members.map((member) => member.address.key)).toEqual(['D', 'C', 'B', 'A'])

		// distinct sessions, independent routes — neither leaked into the other
		expect(resultA.sessionCode).not.toBe(resultD.sessionCode)
		await assertValidPlan(net, graph.links, resultA.sessionCode, resultA.plans[0], 'A', 'D', 7)
		await assertValidPlan(net, graph.links, resultD.sessionCode, resultD.plans[0], 'D', 'A', 7)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ── scale: order-of-magnitude node count and ChipNet-like density ────────────────────────────── */

// The scale invariant under test is cheapness, not completeness: a search touches only a node's own links
// and its per-session contexts — never O(total nodes) — and the originator concludes at the FIRST round
// that yields a satisfying plan (see `originator.ts`), so cost is bounded by the depth of the *shortest*
// satisfying route, not by `maxDepth`. Every case therefore embeds a SHORT guaranteed route to cap the
// concluding depth, and all deliveries are instant (no `conditions`) so the per-round time budget never
// gates — wall-clock is pure fan-out work, bounded by that short conclusion. These cases prove only that a
// plan is found and that every returned plan is a valid chain to the target: true reachability-completeness
// (discovery finds a route iff one exists, checked against a whole-graph routing oracle) is tallysim's job,
// not tallynet's — tallynet depends on nothing and ships no oracle.
describe('discovery end to end — scale', () => {
	it('1,000 nodes / 2,000 links (degree 4): completes on the virtual clock and returns only valid routes', async () => {
		// 1,000 nodes, 2,000 random links, plus a guaranteed 4-hop route so a plan is always found.
		const graph = randomGraph<Terms>(1000, 2000, new SeededRandom(99), (r) => ({ balance: r.nextFloat() * 1000 - 500 }))
		graph.links.push(
			{ id: 'G0', node1: 'N0', node2: 'N250', intents: liftTerms(500) },
			{ id: 'G1', node1: 'N250', node2: 'N500', intents: liftTerms(500) },
			{ id: 'G2', node1: 'N500', node2: 'N750', intents: liftTerms(500) },
			{ id: 'G3', node1: 'N750', node2: 'N999', intents: liftTerms(500) },
		)
		const { net } = makeNet(graph, { seed: 5 })
		const result = await runDiscovery(net, 'N0', { address: { key: 'N999' } }, liftTerms(1))

		expect(result.plans.length).toBeGreaterThan(0)
		for (const plan of result.plans) {
			await assertValidPlan(net, graph.links, result.sessionCode, plan, 'N0', 'N999', 7)
		}
		expect(net.clock.pendingTimers).toBe(0)
	}, 120_000)

	it('10,000 nodes / 20,000 links (degree 4): the order-of-magnitude node-count bump', async () => {
		// 10× the 1k case at the same degree-4 sparsity, plus a guaranteed 4-hop route N0→N2500→N5000→N7500→N9999
		// so the search concludes by round 4. At degree 4 a depth-4 frontier is ~4^4 ≈ 256 path-contexts, so the
		// fan-out is tiny despite the node count. (fnv1a32 has no collision over the node ids N0..N9999, so the
		// per-node seed guard never throws here — see the ticket's edge-case note.)
		const graph = randomGraph<Terms>(10_000, 20_000, new SeededRandom(99), (r) => ({ balance: r.nextFloat() * 1000 - 500 }))
		graph.links.push(
			{ id: 'G0', node1: 'N0', node2: 'N2500', intents: liftTerms(500) },
			{ id: 'G1', node1: 'N2500', node2: 'N5000', intents: liftTerms(500) },
			{ id: 'G2', node1: 'N5000', node2: 'N7500', intents: liftTerms(500) },
			{ id: 'G3', node1: 'N7500', node2: 'N9999', intents: liftTerms(500) },
		)
		const { net } = makeNet(graph, { seed: 5 })
		const result = await runDiscovery(net, 'N0', { address: { key: 'N9999' } }, liftTerms(1))

		expect(result.plans.length).toBeGreaterThan(0)
		// Fetch the merged nonce→linkId map ONCE, not per plan: validating each plan by re-merging 10k stores
		// would be O(plans × nodes), the one thing that could make this case genuinely slow.
		const map = await net.nonceToLinkMap(result.sessionCode)
		for (const plan of result.plans) {
			await assertValidPlan(net, graph.links, result.sessionCode, plan, 'N0', 'N9999', 7, map)
		}
		expect(net.clock.pendingTimers).toBe(0)
	}, 120_000) // measured ~1s wall-clock; the ample ceiling guards the runner's idle timer, not expected cost

	it('2,000 nodes / 14,000 links (degree 14): high per-node fan-out at ChipNet-like density', async () => {
		// Smaller node count, ChipNet's ~14 average degree, plus a guaranteed 3-hop route N0→N700→N1400→N1999.
		// At degree 14 a depth-3 frontier is ~14^3 ≈ 2.7k path-contexts; a dense random graph usually finds an
		// even shorter route to the target and concludes sooner still. A dense concluding round can return many
		// plans, so the single-fetch merged map matters most here (per-plan re-merge would be O(plans × 2000)).
		const graph = randomGraph<Terms>(2000, 14_000, new SeededRandom(123), (r) => ({ balance: r.nextFloat() * 1000 - 500 }))
		graph.links.push(
			{ id: 'G0', node1: 'N0', node2: 'N700', intents: liftTerms(500) },
			{ id: 'G1', node1: 'N700', node2: 'N1400', intents: liftTerms(500) },
			{ id: 'G2', node1: 'N1400', node2: 'N1999', intents: liftTerms(500) },
		)
		const { net } = makeNet(graph, { seed: 11 })
		const result = await runDiscovery(net, 'N0', { address: { key: 'N1999' } }, liftTerms(1))

		expect(result.plans.length).toBeGreaterThan(0) // do NOT pin a count: random links create many equally-valid short routes
		const map = await net.nonceToLinkMap(result.sessionCode)
		for (const plan of result.plans) {
			await assertValidPlan(net, graph.links, result.sessionCode, plan, 'N0', 'N1999', 7, map)
		}
		expect(net.clock.pendingTimers).toBe(0)
	}, 120_000) // measured sub-second wall-clock; the ample ceiling guards the runner's idle timer, not expected cost
})

/* ── voter-model policy: scorePlan, acceptsQuery, negotiatePlan voter-set refusal ───────────────── */

describe('discovery end to end — voter-model policy hooks', () => {
	// A symmetric diamond: A→B→T and A→C→T, both 2 hops, found in the same round.
	const diamond: NetworkGraph<Terms> = {
		nodes: ['A', 'B', 'C', 'T'],
		links: [
			{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
			{ id: 'AC', node1: 'A', node2: 'C', intents: liftTerms(500) },
			{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
			{ id: 'CT', node1: 'C', node2: 'T', intents: liftTerms(500) },
		],
	}

	/** Count the `V` members on a plan (the default harness marks every real node `[P]`, so this is the added voters). */
	function voterCount(plan: Plan<Terms, Payload>): number {
		return plan.members.filter((member) => member.types.includes(MemberTypes.voter)).length
	}

	/** Default hooks that also staple `count` extra voter-only members onto every plan this node returns. */
	function stackingHooks(count: number, keyPrefix: string): DiscoveryHooks<Terms, Payload> {
		const extras: DependentMember[] = Array.from({ length: count }, (_, i) => ({
			types: [MemberTypes.voter],
			address: { key: `${keyPrefix}${i}` },
		}))
		return {
			...defaultHooks<Terms, Payload>(),
			negotiatePlan: (plan) => ({ ...plan, members: [...plan.members, ...extras] }),
		}
	}

	it('default scorePlan ranks the lean voter set ahead of a stacked one (winner at plans[0])', async () => {
		// B stacks two extra voters onto its route; C leaves its route lean. Both routes are 2 hops, so the
		// voter count is the only differentiator and the lean (C) route must win.
		const hooks = (name: string): DiscoveryHooks<Terms, Payload> => (name === 'B' ? stackingHooks(2, 'bv') : defaultHooks<Terms, Payload>())
		const { net } = makeNet(diamond, { hooks })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(2) // both routes surface; scoring ranks, it does not drop here
		expect(voterCount(result.plans[0])).toBe(0) // winner: the lean route
		expect(voterCount(result.plans[1])).toBe(2) // passed over: the stacked route, after the winner
	})

	it('a scorePlan that rejects every plan (-Infinity) yields no route, without throwing', async () => {
		const direct: NetworkGraph<Terms> = { nodes: ['A', 'B'], links: [{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) }] }
		// Baseline: the route IS found by default.
		const baseline = await runDiscovery(makeNet(direct).net, 'A', { address: { key: 'B' } }, liftTerms(100))
		expect(baseline.plans).toHaveLength(1)
		// With a rejecting scorer, the same found plan is dropped → empty result, no throw.
		const rejectAll: ScorePlan<Terms, Payload> = () => Number.NEGATIVE_INFINITY
		const { net } = makeNet(direct, { scorePlan: rejectAll })
		const result = await runDiscovery(net, 'A', { address: { key: 'B' } }, liftTerms(100))
		expect(result.plans).toEqual([])
	})

	it('acceptsQuery=false at a node drops every search through it (no plans, no reentrance)', async () => {
		const line: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'T'],
			links: [
				{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) },
				{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
			],
		}
		// Control: with B accepting, the only route A→B→T is found.
		const control = await runDiscovery(makeNet(line).net, 'A', { address: { key: 'T' } }, liftTerms(100))
		expect(control.plans).toHaveLength(1)
		// B refuses the query → it answers nothing and is pruned; the sole route dies.
		const refusingAtB = (name: string): DiscoveryHooks<Terms, Payload> =>
			name === 'B' ? { ...defaultHooks<Terms, Payload>(), acceptsQuery: () => false } : defaultHooks<Terms, Payload>()
		const { net } = makeNet(line, { hooks: refusingAtB })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))
		expect(result.plans).toEqual([])
	})

	it('negotiatePlan returning undefined drops just the plan whose voter set it rejects', async () => {
		// B stacks a voter `bad0`; C stays lean. The originator A rejects any plan carrying `bad0`, so the
		// B route is dropped and only the lean C route survives.
		const hooks = (name: string): DiscoveryHooks<Terms, Payload> => {
			if (name === 'B') {
				return stackingHooks(1, 'bad')
			}
			if (name === 'A') {
				return {
					...defaultHooks<Terms, Payload>(),
					negotiatePlan: (plan) => (plan.members.some((member) => member.address.key === 'bad0') ? undefined : plan),
				}
			}
			return defaultHooks<Terms, Payload>()
		}
		const { net } = makeNet(diamond, { hooks })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1) // just the rejected plan was dropped, not both
		expect(result.plans[0].members.some((member) => member.address.key === 'bad0')).toBe(false) // the survivor is the lean route
	})

	it('negotiatePlan returning undefined at an intermediate node drops that node’s route, leaving the sibling', async () => {
		// The previous case refuses at the originator's own fold. This one proves the SAME drop works a hop
		// in: B (an intermediate on the A→B→T arm) refuses every plan on its return trip, while C marks its
		// arm with a voter `cv0`. Only the C route must survive — a mid-chain `negotiatePlan` drop removes
		// exactly that one arm and the search still returns the sibling.
		const hooks = (name: string): DiscoveryHooks<Terms, Payload> => {
			if (name === 'B') {
				return { ...defaultHooks<Terms, Payload>(), negotiatePlan: () => undefined }
			}
			if (name === 'C') {
				return stackingHooks(1, 'cv')
			}
			return defaultHooks<Terms, Payload>()
		}
		const { net } = makeNet(diamond, { hooks })
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(100))

		expect(result.plans).toHaveLength(1) // B's arm was dropped at B, not at the originator; only C's survives
		expect(result.plans[0].members.some((member) => member.address.key === 'cv0')).toBe(true) // the survivor is the C route
	})
})

/* ── mixed / comms intents (L + C) under the DEFAULT hooks ─────────────────────────────────────── */

/**
 * Discovery carries extensible string intent codes, not ChipNet's fixed `'L' | 'C'`, but every other
 * scenario here uses only the single lift code `'L'`. These cases exercise a second code, `'C'` (comms),
 * alongside it — the gap ChipNet listed as intended and never built. They use the DEFAULT hooks (so
 * `makeNet(graph)` with none), whose whole-plan satisfaction is exact and hand-checkable:
 *
 *   - per-link negotiation (`participant.ts` `negotiateLinkIntents`) keeps a candidate link's code iff the
 *     query carries it, so a link's negotiated intents = (link's codes) ∩ (query's codes), terms passed through;
 *   - whole-plan satisfaction (default `planSatisfies`, `hooks.ts`) is true iff, for EVERY code in the query,
 *     EVERY link of the plan carries that code (values ignored);
 *   - the originator returns only satisfying plans (`originator.ts`), so a route that fails whole-plan
 *     satisfaction never appears in `result.plans`.
 *
 * NOTE: these assert only what the DEFAULT hooks do. TallyNet deliberately does NOT port ChipNet's whole-path
 * intent *trimming* (rewriting every link to the code intersection) — that is owned by
 * `feat-tallynet-multi-denomination` — so no assertion here would hold only if trimming happened. The B-arm
 * links below carry both codes NATIVELY, which is why asserting both on a returned link is trimming-agnostic.
 */
describe('discovery end to end — mixed/comms intents', () => {
	/** A plan's member route as `A→B→T`, for set comparison independent of the order plans come back in. */
	function memberRoute(plan: Plan<Terms, Payload>): string {
		return plan.members.map((member) => member.address.key).join('→')
	}

	// Case 2a — whole-plan satisfaction, positive and negative on one diamond. The B arm carries both codes on
	// both links; the C arm carries both on AC but only L on CT (the C arm is missing C on its last link).
	const partialCoverage: NetworkGraph<Terms> = {
		nodes: ['A', 'B', 'C', 'T'],
		links: [
			{ id: 'AB', node1: 'A', node2: 'B', intents: liftCommsTerms(500, 500) },
			{ id: 'BT', node1: 'B', node2: 'T', intents: liftCommsTerms(500, 500) },
			{ id: 'AC', node1: 'A', node2: 'C', intents: liftCommsTerms(500, 500) },
			{ id: 'CT', node1: 'C', node2: 'T', intents: liftTerms(500) }, // only L — the C arm cannot carry C end to end
		],
	}

	it('a {L,C} query concludes only on the arm whose every link carries BOTH codes', async () => {
		const { net } = makeNet(partialCoverage)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftCommsTerms(1, 1))

		// Only the B arm satisfies {L,C}: the C arm's CT link lacks C, so that whole plan does not satisfy.
		expect(result.plans).toHaveLength(1)
		expect(memberRoute(result.plans[0])).toBe('A→B→T')
		// Every link of the returned plan carries both queried codes (natively — not an artifact of trimming).
		for (const link of result.plans[0].path) {
			expect(link.intents.L).toBeDefined()
			expect(link.intents.C).toBeDefined()
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('an {L} query over the same graph concludes on BOTH arms (L is present on every link of both)', async () => {
		const { net } = makeNet(partialCoverage)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftTerms(1))

		expect(result.plans).toHaveLength(2) // both 2-hop arms satisfy {L}; assert the SET, not an order
		expect(new Set(result.plans.map(memberRoute))).toEqual(new Set(['A→B→T', 'A→C→T']))
		expect(net.clock.pendingTimers).toBe(0)
	})

	// Case 2b — the cross-plan quirk TallyNet deliberately fixed. Two DISJOINT-code routes to T: the B route
	// carries only L on both links, the C route only C. ChipNet's per-link `intentsSatisfied` could report
	// "satisfied" when L and C were covered by DIFFERENT plans; TallyNet's whole-plan `planSatisfies` does not —
	// no single route carries both codes.
	const disjointCodes: NetworkGraph<Terms> = {
		nodes: ['A', 'B', 'C', 'T'],
		links: [
			{ id: 'AB', node1: 'A', node2: 'B', intents: liftTerms(500) }, // L-only arm
			{ id: 'BT', node1: 'B', node2: 'T', intents: liftTerms(500) },
			{ id: 'AC', node1: 'A', node2: 'C', intents: commsTerms(500) }, // C-only arm
			{ id: 'CT', node1: 'C', node2: 'T', intents: commsTerms(500) },
		],
	}

	it('a {L,C} query over two disjoint-code routes finds nothing (no single route carries both codes)', async () => {
		const { net } = makeNet(disjointCodes)
		const result = await runDiscovery(net, 'A', { address: { key: 'T' } }, liftCommsTerms(1, 1))

		expect(result.plans).toEqual([]) // the conjunction holds on no single path — the cross-plan quirk is fixed
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('each code is individually discoverable — the {L,C} emptiness is correct, not a broken search', async () => {
		// Query L alone → the B route; query C alone → the C route. Only their whole-plan conjunction yields nothing.
		const onlyL = await runDiscovery(makeNet(disjointCodes).net, 'A', { address: { key: 'T' } }, liftTerms(1))
		expect(onlyL.plans).toHaveLength(1)
		expect(memberRoute(onlyL.plans[0])).toBe('A→B→T')

		const onlyC = await runDiscovery(makeNet(disjointCodes).net, 'A', { address: { key: 'T' } }, commsTerms(1))
		expect(onlyC.plans).toHaveLength(1)
		expect(memberRoute(onlyC.plans[0])).toBe('A→C→T')
	})
})
