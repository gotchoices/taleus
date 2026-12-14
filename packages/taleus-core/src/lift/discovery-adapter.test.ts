/**
 * The discovery adapter over a REAL TallyNet `DiscoveryNode`. A tiny 3-node graph O → M → P is wired
 * on a `VirtualClock`: M and P are plain nodes built by the `tallynet/testing` `InMemoryNetwork`
 * harness, and O is the ADAPTER's own node (so O runs the Taleus hooks). O's `queryPeer` delivers its
 * sub-requests into the network (`net.deliver`), and its `findAddress` replicates O's single `O→M`
 * candidate. The network's own (unused) `O` node only exists so the `om` link and `net.deliver('O', …)`
 * routing resolve.
 *
 * (M and P run the harness's `defaultHooks`, not the Taleus hooks — a faithful shortcut for this test:
 * every capacity here is positive, so both hooks pass the edge through, and the authoritative Taleus
 * costing/pruning runs originator-side in `negotiatePlan` regardless.)
 */

import {
	cidOf,
	localLiftL0RuleSet,
	MemoryParticipantStore,
	nobleHasher,
	type FindAddressFunc,
	type FindResult,
	type OriginatorOptions,
	type ParticipantOptions,
	type QueryPeerFunc,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock } from 'tallynet/testing'
import { LiftAgent, LiftJournalOriginatorState, makeNegotiateCallbacks, type LiftQuery } from './index.js'
import { TallynetDiscoveryAdapter } from './discovery-adapter.js'
import { decodeLiftTerms, encodeLiftTerms, type WireLiftTerms, type WireTerms } from './lift-wire-terms.js'
import type { EdgeDenomination, EdgeLading, RateQuote, TermSource } from './terms.js'
import { InMemoryLiftJournalStore } from './test-harness.js'

const CHIP = 'CHIP'
const DIVISOR = 1000
const REFEREE = { key: 'referee-pub-key' }

/** An `L`-intent wire term with the given free capacity in `denom` (default CHIP; reward/clutch zero: fee stays 0). */
function wireLift(free: bigint, rewarded = 0n, denom = CHIP): WireLiftTerms {
	return encodeLiftTerms({ intent: 'L', denom, divisor: DIVISOR, freeUnits: free, rewardedUnits: rewarded, reward: 0, clutch: 0 })
}

/**
 * A `TermSource` stub for the boundary-quote tests (WRINKLE 3): `quote` records its call args and
 * returns `response`; `denomination`/`lading` are never called by discovery, so they throw rather
 * than return junk.
 */
function stubTermSource(response: RateQuote | null): TermSource & { calls: Array<[string, string, string]> } {
	const calls: Array<[string, string, string]> = []
	return {
		calls,
		denomination(_linkId: string): EdgeDenomination {
			throw new Error('unused in discovery')
		},
		lading(_linkId: string, _receiverSid: string): EdgeLading {
			throw new Error('unused in discovery')
		},
		quote(fromDenom: string, toDenom: string, date: string): RateQuote | null {
			calls.push([fromDenom, toDenom, date])
			return response
		},
	}
}

/** A monotonic string clock so journal timestamps are deterministic. */
function clockFn(): () => string {
	let t = 0
	return () => `t${t++}`
}

function baseQuery(overrides: Partial<LiftQuery> = {}): LiftQuery {
	return {
		liftId: 'L1',
		sessionCode: 'corr-1',
		kind: 'payment',
		amount: 1500n,
		payeeDenom: CHIP,
		payeeDivisor: DIVISOR,
		date: '2026-11-29',
		payeeKey: 'P',
		...overrides,
	}
}

/**
 * Build the adapter (O) over a wired O → M → P graph on one `VirtualClock`. `omFree`/`mpFree` set the
 * directed capacity of each hop; `omDenom`/`mpDenom` (default CHIP, both hops) let a test wire a real
 * cross-denomination boundary at M. `quotes` is the adapter's injected rate resolver (WRINKLE 3);
 * omitted means no resolver. Returns the adapter + the clock to drive.
 */
function buildAdapter(
	opts: {
		omFree?: bigint
		mpFree?: bigint
		omDenom?: string
		mpDenom?: string
		quotes?: TermSource
		options?: Partial<OriginatorOptions & ParticipantOptions>
	} = {},
): { adapter: TallynetDiscoveryAdapter; clock: VirtualClock } {
	const omFree = opts.omFree ?? 10_000n
	const mpFree = opts.mpFree ?? 10_000n
	const omDenom = opts.omDenom ?? CHIP
	const mpDenom = opts.mpDenom ?? CHIP
	const clock = new VirtualClock()
	const net = new InMemoryNetwork<WireTerms, unknown>({
		graph: {
			nodes: ['O', 'M', 'P'],
			links: [
				{ id: 'om', node1: 'O', node2: 'M', intents: { L: wireLift(omFree, 0n, omDenom) } },
				{ id: 'mp', node1: 'M', node2: 'P', intents: { L: wireLift(mpFree, 0n, mpDenom) } },
			],
		},
		clock,
		baseSeed: 1,
	})

	// O is the adapter's own node — its queryPeer routes into the network; its findAddress mirrors the
	// one O→M candidate (same terms as the graph's `om` link, so M sees a consistent nonce/terms).
	const omTerms = wireLift(omFree, 0n, omDenom)
	const findAddress: FindAddressFunc<WireTerms, unknown> = (query) =>
		Promise.resolve<FindResult<WireTerms, unknown>>({
			self: { member: { types: ['P'], address: { key: 'O' } } },
			selfIsMatch: query.target.address.key === 'O',
			candidates: [{ id: 'om', intents: { L: omTerms } }],
		})
	const queryPeer: QueryPeerFunc<WireTerms, unknown> = (request, linkId) => net.deliver('O', request, linkId)

	const adapter = new TallynetDiscoveryAdapter({
		nodeId: 'O',
		store: new MemoryParticipantStore<WireTerms, unknown>(),
		clock,
		random: new SeededRandom(2),
		hasher: nobleHasher,
		findAddress,
		queryPeer,
		selfKey: 'O',
		...(opts.quotes ? { quotes: opts.quotes } : {}),
		...(opts.options ? { options: opts.options } : {}),
	})
	return { adapter, clock }
}

/**
 * Build the adapter (O) over a wired LOOP graph O → M → N → O on one `VirtualClock` — the clearing-lift
 * topology. O's hand-written `findAddress` advertises BOTH of O's own tallies (`om` and `on`) as
 * candidates and self-matches when the target is O, so a `circular` lift fans out and closes a real loop
 * that returns to O over the closing `on` edge. All hops single-denomination CHIP (no quote resolver).
 */
function buildLoopedAdapter(): { adapter: TallynetDiscoveryAdapter; clock: VirtualClock } {
	const clock = new VirtualClock()
	const net = new InMemoryNetwork<WireTerms, unknown>({
		graph: {
			nodes: ['O', 'M', 'N'],
			links: [
				{ id: 'om', node1: 'O', node2: 'M', intents: { L: wireLift(10_000n) } },
				{ id: 'mn', node1: 'M', node2: 'N', intents: { L: wireLift(10_000n) } },
				{ id: 'on', node1: 'O', node2: 'N', intents: { L: wireLift(10_000n) } },
			],
		},
		clock,
		baseSeed: 1,
	})
	const findAddress: FindAddressFunc<WireTerms, unknown> = (query) =>
		Promise.resolve<FindResult<WireTerms, unknown>>({
			self: { member: { types: ['P'], address: { key: 'O' } } },
			selfIsMatch: query.target.address.key === 'O',
			candidates: [
				{ id: 'om', intents: { L: wireLift(10_000n) } },
				{ id: 'on', intents: { L: wireLift(10_000n) } },
			],
		})
	const queryPeer: QueryPeerFunc<WireTerms, unknown> = (request, linkId) => net.deliver('O', request, linkId)
	const adapter = new TallynetDiscoveryAdapter({
		nodeId: 'O',
		store: new MemoryParticipantStore<WireTerms, unknown>(),
		clock,
		random: new SeededRandom(2),
		hasher: nobleHasher,
		findAddress,
		queryPeer,
		selfKey: 'O',
	})
	return { adapter, clock }
}

describe('TallynetDiscoveryAdapter.discover', () => {
	it('returns a costed CandidateRoute over a real DiscoveryNode; the originator owns only its first edge', async () => {
		const { adapter, clock } = buildAdapter()
		const resultP = adapter.discover(baseQuery(), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates).toHaveLength(1)
		const route = candidates[0]
		expect(route.result.pruned).toBe(false)
		if (route.result.pruned) {
			return
		}
		expect(route.result.sourceUnits).toBe(1500n) // single-denomination 1:1 accumulation
		expect(route.result.feeRatioPpm).toBe(0)
		expect(route.edges).toHaveLength(2)
		expect(route.edges[0].linkId).toBe('om') // originator owns its own source edge
		expect(route.edges[0].issuer).toBeUndefined() // issuer is filled at pledge time, not here
		expect(route.edges[1].linkId).toBeUndefined() // every other edge is anonymized (nonce only)
		expect(route.edges.map((e) => e.math.denom)).toEqual([CHIP, CHIP])
	})

	it('retains the TallyNet Plan + the real minted session code for the consensus slice (WRINKLE 1 & 2)', async () => {
		const { adapter, clock } = buildAdapter()
		const resultP = adapter.discover(baseQuery({ liftId: 'L-stash' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const [route] = await resultP

		const stash = adapter.tallynetPlanFor('L-stash')
		expect(stash).toBeDefined()
		expect(stash?.candidates).toHaveLength(1)
		// The retained session code is the one TallyNet MINTED, not the LiftQuery correlation id.
		expect(stash?.sessionCode).toBeTruthy()
		expect(stash?.sessionCode).not.toBe('corr-1')
		expect(stash?.query.sessionCode).toBe(stash?.sessionCode)
		// The selected CandidateRoute maps back to its TallyNet Plan (reference-identical).
		expect(adapter.tallynetPlanForSelected('L-stash', route)).toBe(stash?.candidates[0].plan)
	})

	it('round-trips a freeUnits capacity above 2^53 exactly through the wire terms', async () => {
		const big = 2n ** 60n // 1152921504606846976 — far beyond Number.MAX_SAFE_INTEGER (2^53-1)
		const { adapter, clock } = buildAdapter({ omFree: big, mpFree: big })
		const resultP = adapter.discover(baseQuery({ liftId: 'L-big' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const [route] = await resultP

		expect(route.result.pruned).toBe(false)
		expect(route.edges[0].math.freeUnits).toBe(big) // decoded bigint is byte-exact, not lossy
		expect(route.edges[1].math.freeUnits).toBe(big)
		if (!route.result.pruned) {
			expect(route.result.sourceUnits).toBe(1500n)
		}
	})

	it('returns a zero-capacity hop as a PrunedRoute (found, but accumulator-pruned)', async () => {
		const { adapter, clock } = buildAdapter({ mpFree: 0n })
		const resultP = adapter.discover(baseQuery({ liftId: 'L-prune' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates).toHaveLength(1)
		expect(candidates[0].result.pruned).toBe(true) // the payee hop advertises no capacity
	})

	it('yields no candidates for an unreachable payee (empty, not a throw)', async () => {
		const { adapter, clock } = buildAdapter()
		const resultP = adapter.discover(baseQuery({ liftId: 'L-none', payeeKey: 'Z' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		await expect(resultP).resolves.toEqual([])
	})

	it('a circular lift on an ACYCLIC graph finds no loop and returns no candidates (never a throw)', async () => {
		// A circular lift targets `selfKey` (O). The round-0 self-match is suppressed, so O fans out O→M→P;
		// but this graph has no tally back to O, so no loop closes → []. (Same "discovery never throws for
		// not-found" contract the old degenerate-self-match case pinned, now exercising a real fan-out that
		// finds nothing. The found-loop case is the O→M→N→O test below.)
		const { adapter, clock } = buildAdapter()
		const resultP = adapter.discover(baseQuery({ liftId: 'L-circular', kind: 'circular' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		await expect(resultP).resolves.toEqual([])
	})

	it('a self-pay (payment whose payeeKey is our own key) fans out and finds nothing — [] without a throw', async () => {
		const { adapter, clock } = buildAdapter()
		const resultP = adapter.discover(baseQuery({ liftId: 'L-selfpay', payeeKey: 'O' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		await expect(resultP).resolves.toEqual([])
	})

	it("yields no candidates when the originator's OWN source edge has zero capacity (adapter hook drops the L code)", async () => {
		// omFree = 0 makes the Taleus negotiateIntent reject O's own `om` hop, so the adapter's hook returns
		// undefined and the `L` code is dropped at the originator — no plan can satisfy, and discovery is
		// empty (exercises the adapter's negotiateIntent drop path, distinct from the originator-side prune).
		const { adapter, clock } = buildAdapter({ omFree: 0n })
		const resultP = adapter.discover(baseQuery({ liftId: 'L-om-zero' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		await expect(resultP).resolves.toEqual([])
	})

	it("throws a clear error when a 'payment' query omits payeeKey", async () => {
		const { adapter } = buildAdapter()
		const { payeeKey: _omit, ...noKey } = baseQuery()
		await expect(adapter.discover(noKey as LiftQuery, makeNegotiateCallbacks())).rejects.toThrow(/requires payeeKey/)
	})

	it('strips node-scoped (and undeclared) rule-set values before they reach the wire query', async () => {
		// The local-lift-L0 catalog rule set declares `expiry` (scope lift) and `grace` (scope node). A host
		// may legitimately set its own `grace`; the adapter must drop it (and any undeclared entry) so a
		// node's local knobs never ride the query or the signed record — only the lift-scoped `expiry` stays.
		const { adapter, clock } = buildAdapter({
			options: {
				ruleSet: cidOf(localLiftL0RuleSet),
				ruleSetValues: { expiry: 60_000, grace: 9_999, bogus: 1 },
			},
		})
		const resultP = adapter.discover(baseQuery({ liftId: 'L-scope' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		await resultP

		const stash = adapter.tallynetPlanFor('L-scope')
		expect(stash).toBeDefined()
		// grace (node-scoped) and bogus (undeclared) dropped; expiry (lift-scoped) kept.
		expect(stash?.query.ruleSetValues).toEqual({ expiry: 60_000 })
		expect(stash?.query.ruleSet).toBe(cidOf(localLiftL0RuleSet))
	})
})

describe('TallynetDiscoveryAdapter.discover — circular / clearing loop', () => {
	it('routes a circular lift to a real 3-edge loop O→M→N→O; O owns both its first and closing edge', async () => {
		const { adapter, clock } = buildLoopedAdapter()
		const resultP = adapter.discover(baseQuery({ liftId: 'L-loop', kind: 'circular' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates.length).toBeGreaterThanOrEqual(1)
		// Both directions around the ring surface; pick the O→M→N→O one (its first edge is O's `om` tally).
		const loop = candidates.find((c) => c.edges[0].linkId === 'om')
		expect(loop).toBeDefined()
		expect(loop!.edges).toHaveLength(3)
		expect(loop!.result.pruned).toBe(false)
		if (loop!.result.pruned) {
			return
		}
		expect(loop!.result.sourceUnits).toBe(1500n) // single-denomination 1:1 accumulation around the loop
		expect(loop!.edges[0].linkId).toBe('om') // O owns the first edge of the loop
		expect(loop!.edges[2].linkId).toBe('on') // …and the CLOSING edge back to itself
		expect(loop!.edges[1].linkId).toBeUndefined() // the interior M→N edge is anonymized (nonce only)
		expect(loop!.edges.map((e) => e.math.denom)).toEqual([CHIP, CHIP, CHIP])
	})
})

describe('TallynetDiscoveryAdapter.discover — cross-denomination boundary (WRINKLE 3)', () => {
	it('resolves the boundary quote on the upstream edge and costs the converted route', async () => {
		const quote: RateQuote = { fromDenom: 'USD', toDenom: CHIP, rateNum: 2n, rateDen: 1n }
		const quotes = stubTermSource(quote)
		const { adapter, clock } = buildAdapter({ omDenom: 'USD', mpDenom: CHIP, quotes })

		const resultP = adapter.discover(baseQuery({ liftId: 'L-xdenom' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates).toHaveLength(1)
		const route = candidates[0]
		expect(route.result.pruned).toBe(false)
		if (route.result.pruned) {
			return
		}
		expect(route.result.sourceUnits).toBe(3000n) // ceil(1500 * 2 * 1000 / (1 * 1000))

		expect(route.edges.map((e) => e.math.denom)).toEqual(['USD', CHIP])
		expect(route.edges[0].math.convertQuote).toBe(quote) // attached to the upstream (O→M) edge
		expect(route.edges[1].math.convertQuote).toBeUndefined() // payee edge has no downstream
		expect(route.edges[0].linkId).toBe('om') // cross-denom wiring doesn't disturb owned-edge wiring

		// The headline guard: the resolver must be asked upstream-then-downstream, never inverted.
		expect(quotes.calls).toEqual([['USD', CHIP, '2026-11-29']])
	})

	it('prunes with missing-quote when a real denomination change has no injected resolver', async () => {
		const { adapter, clock } = buildAdapter({ omDenom: 'USD', mpDenom: CHIP })

		const resultP = adapter.discover(baseQuery({ liftId: 'L-xdenom-noresolver' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates).toHaveLength(1)
		expect(candidates[0].result).toEqual({ pruned: true, reason: 'missing-quote', atEdge: 0 })
	})

	it('prunes with missing-quote when the resolver has no usable quote (missing/expired)', async () => {
		const quotes = stubTermSource(null)
		const { adapter, clock } = buildAdapter({ omDenom: 'USD', mpDenom: CHIP, quotes })

		const resultP = adapter.discover(baseQuery({ liftId: 'L-xdenom-noquote' }), makeNegotiateCallbacks())
		await clock.runUntilIdle()
		const candidates = await resultP

		expect(candidates).toHaveLength(1)
		expect(candidates[0].result).toEqual({ pruned: true, reason: 'missing-quote', atEdge: 0 })
		expect(quotes.calls).toEqual([['USD', CHIP, '2026-11-29']])
	})
})

describe('LiftAgent over the TallyNet discovery adapter', () => {
	it('drives the full agent to a selected plan whose source edge carries the owned linkId', async () => {
		const { adapter, clock } = buildAdapter()
		const state = new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn())
		const agent = new LiftAgent({ engine: adapter, state, referee: REFEREE })

		const outcomeP = agent.discover(baseQuery({ liftId: 'L-agent' }))
		await clock.runUntilIdle()
		const outcome = await outcomeP

		expect(outcome.found).toBe(true)
		if (!outcome.found) {
			return
		}
		expect(outcome.source.units).toBe(1500n)
		expect(outcome.plan.edges[0].linkId).toBe('om')
		expect(outcome.plan.edges[1].linkId).toBeUndefined()
		expect(outcome.plan.referee).toEqual(REFEREE)
	})

	it('returns found:false when discovery is empty (unreachable payee) — not a throw', async () => {
		const { adapter, clock } = buildAdapter()
		const state = new LiftJournalOriginatorState(new InMemoryLiftJournalStore(), clockFn())
		const agent = new LiftAgent({ engine: adapter, state, referee: REFEREE })

		const outcomeP = agent.discover(baseQuery({ liftId: 'L-agent-none', payeeKey: 'Z' }))
		await clock.runUntilIdle()
		await expect(outcomeP).resolves.toEqual({ found: false, reason: 'no-viable-route' })
	})
})

describe('lift wire terms', () => {
	it('string-encodes bigint capacity fields and decodes them back exactly (beyond 2^53)', () => {
		const terms = { intent: 'L' as const, denom: CHIP, divisor: DIVISOR, freeUnits: 2n ** 70n, rewardedUnits: 2n ** 64n + 7n, reward: 1500, clutch: 250 }
		const wire = encodeLiftTerms(terms)
		expect(typeof wire.freeUnits).toBe('string')
		expect(wire.freeUnits).toBe('1180591620717411303424')
		expect(decodeLiftTerms(wire)).toEqual(terms)
	})

	it('rejects a non-decimal units string with a field-named error', () => {
		const bad = { intent: 'L' as const, denom: CHIP, divisor: DIVISOR, freeUnits: 'not-a-number', rewardedUnits: '0', reward: 0, clutch: 0 }
		expect(() => decodeLiftTerms(bad)).toThrow(/freeUnits is not a decimal integer string/)
	})
})
