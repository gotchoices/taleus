import {
	FORMAT_VERSION,
	TRACE_FORMAT_VERSION,
	makeNetworkSnapshot,
	type Network,
	type Tally,
	type TraceLiftEntry,
	type TraceQueryEntry,
} from 'tallysim'
import type { PruneReason, TraceEvent } from 'tallynet'
import { createLiftResolver, indexTrace, type TraceIndex } from './trace-index.js'
import type { ActiveSet, ConsensusState } from './timeline.js'
import type { HopModel } from './hops.js'
import { deriveInspector, type InspectorEntityContent, type InspectorTallyContent } from './inspector.js'

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────────
// A tiny network: a 0—1—2—3 path (the settled route) with a 3—4 branch off it, and entity 5 isolated.
function tally(stock: number, foil: number, stockCreditLimit: number, foilCreditLimit: number): Tally {
	return { stock, foil, balance: 0, stockCreditLimit, foilCreditLimit }
}

const networkA: Network = {
	entityCount: 6,
	tallies: [
		tally(0, 1, 50, 9), // t0 — payer's own tally
		tally(1, 2, 100, 20), // t1 — on the route
		tally(2, 3, 30, 40), // t2 — on the route
		tally(3, 4, 70, 70), // t3 — a branch off the route
	],
	meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
}

const queryA: TraceQueryEntry = { sessionCode: 'S1', from: 0, to: 3, amount: 10, depth: 6 }

const liftA: TraceLiftEntry = {
	sessionCode: 'S1',
	transactionCode: 'TX',
	route: [0, 1, 2, 3],
	tallyPath: [0, 1, 2],
	memberKeys: { m0: 0, m1: 1, m2: 2, m3: 3 },
	amount: 10,
}

const resolverA = createLiftResolver(liftA)

// The session's events (discovery then consensus). Nonce text is irrelevant to the narration wording.
const eventsA: TraceEvent[] = [
	{ time: 0, nodeId: '0', sessionCode: 'S1', type: 'query-received', nonce: '', depth: 1, round: 0 },
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 2, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
	{ time: 3, nodeId: '1', sessionCode: 'S1', type: 'query-sent', nonce: 'n1', depth: 1, round: 2 },
	// A consensus push from member m0 (entity 0) TO member m1 (entity 1): touches BOTH endpoints.
	{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
	{ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX', decision: 'C' },
	{ time: 15, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX', decision: 'commit' },
]

const hopsA: HopModel = {
	nodeHops: new Map([
		[0, 0],
		[1, 1],
		[2, 2],
		[3, 3],
		[4, 4],
	]), // entity 5 is isolated → absent
	// The inspector's "asked at hop" reads `tallyHops` (the asker-hop map), unchanged by this ticket.
	tallyHops: new Map([
		[0, 0],
		[1, 1],
		[2, 2],
	]),
	// The paint tier's reach-hop map + the recipient's final tallies — not read by the inspector, present for the type.
	tallyReachHop: new Map([
		[0, 1],
		[1, 2],
		[2, 3],
	]),
	recipientFinalTallies: [2],
}

/** Build a {@link TraceIndex} from in-memory parts via the real parser (no casts). */
function indexOf(network: Network, queries: TraceQueryEntry[], events: TraceEvent[], lifts?: TraceLiftEntry[]): TraceIndex {
	const header = {
		kind: 'header',
		traceFormatVersion: TRACE_FORMAT_VERSION,
		tallysimVersion: '0.0.0-test',
		tallynetVersion: '0.0.0-test',
		scenario: {},
		runSeed: 0,
		queries,
		...(lifts !== undefined ? { lifts } : {}),
	}
	const lines = [
		JSON.stringify(header),
		JSON.stringify(makeNetworkSnapshot(network)),
		...events.map((event) => JSON.stringify({ kind: 'event', event })),
	]
	return indexTrace(lines)
}

/** An {@link ActiveSet} with the given overrides over empty defaults. */
function activeWith(overrides: Partial<ActiveSet> = {}): ActiveSet {
	return { nodes: [], edges: [], pruned: [], foundPlans: [], ...overrides }
}

/** A {@link ConsensusState} with the given overrides over empty defaults. */
function consensusWith(overrides: Partial<ConsensusState> = {}): ConsensusState {
	return {
		transactionCode: 'TX',
		edges: [],
		nodes: [],
		voters: [],
		pulled: [],
		equivocators: [],
		contradictions: [],
		unresolved: [],
		...overrides,
	}
}

const indexA = indexOf(networkA, [queryA], eventsA, [liftA])

/** Narrow the result to an entity content (throws a readable message in a test if it is not). */
function asEntity(input: Parameters<typeof deriveInspector>[0]): InspectorEntityContent {
	const content = deriveInspector(input)
	if (content.kind !== 'entity') {
		throw new Error(`expected entity content, got ${content.kind}`)
	}
	return content
}

/** Narrow the result to a tally content. */
function asTally(input: Parameters<typeof deriveInspector>[0]): InspectorTallyContent {
	const content = deriveInspector(input)
	if (content.kind !== 'tally') {
		throw new Error(`expected tally content, got ${content.kind}`)
	}
	return content
}

describe('deriveInspector — entity', () => {
	it('names an on-path entity (the payer) with its role and hop', () => {
		const content = asEntity({
			selection: { kind: 'entity', entity: 0 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.id).toBe(0)
		expect(content.role.payer).toBe(true)
		expect(content.role.onPath).toBe(true)
		expect(content.role.hopFromPayer).toBe(0)
		expect(content.role.inPayment).toBe(true)
		// The payer is nobody's recipient and did not vote.
		expect(content.role.recipient).toBeUndefined()
		expect(content.role.voter).toBeUndefined()
	})

	it('marks the recipient and reports its hop', () => {
		const content = asEntity({
			selection: { kind: 'entity', entity: 3 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.role.recipient).toBe(true)
		expect(content.role.onPath).toBe(true)
		expect(content.role.hopFromPayer).toBe(3)
		expect(content.role.inPayment).toBe(true)
	})

	it('classifies a voter from the active set as a participant voter', () => {
		const content = asEntity({
			selection: { kind: 'entity', entity: 1 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith({ voters: [{ key: 'm1', node: 1, role: 'participant', vote: 'C' }] }) }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.role.voter).toBe('participant')
		expect(content.role.onPath).toBe(true)
		expect(content.role.inPayment).toBe(true)
	})

	it('reports an off-path, unreached entity as "not in this payment" with an empty history — never throws', () => {
		// Entity 5 is isolated: no tally, no hop, no events.
		const content = asEntity({
			selection: { kind: 'entity', entity: 5 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.role.inPayment).toBe(false)
		expect(content.role.payer).toBeUndefined()
		expect(content.role.onPath).toBeUndefined()
		expect(content.role.hopFromPayer).toBeUndefined() // isolated ⇒ no hop
		expect(content.events).toEqual([])
		expect(content.tallies).toEqual([]) // holds no tallies
	})

	it('lists what happened to the entity, time-ordered, in the narration wording', () => {
		const content = asEntity({
			selection: { kind: 'entity', entity: 0 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.events.map((e) => e.time)).toEqual([0, 1, 10, 15])
		expect(content.events.map((e) => e.text)).toEqual([
			'Entity 0 receives a request to find a path (1 hop from the payer).',
			'Entity 0 asks its 1 partner for a path (1 hop from the payer).',
			'Entity 0 sends its signed promise to entity 1 (1 promise).',
			'Committed: every tally on the path is settled.',
		])
	})

	it('counts a pushed record as touching its recipient too (the `to` endpoint)', () => {
		// Entity 1 is the `to` of the record-pushed from entity 0, so the push shows in entity 1's history.
		const content = asEntity({
			selection: { kind: 'entity', entity: 1 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.events.map((e) => e.time)).toEqual([2, 3, 10, 12])
		expect(content.events.map((e) => e.text)).toContain('Entity 0 sends its signed promise to entity 1 (1 promise).')
		expect(content.events.map((e) => e.text)).toContain('Voter 1 votes commit.')
	})

	it('re-derives the history at currentTime: a scrub back shortens it and never shows future events (pin survives scrub)', () => {
		const at = (currentTime: number) =>
			asEntity({
				selection: { kind: 'entity', entity: 0 },
				index: indexA,
				sessionCode: 'S1',
				active: activeWith({ consensus: consensusWith() }),
				hops: hopsA,
				resolver: resolverA,
				currentTime,
			}).events.map((e) => e.time)
		expect(at(20)).toEqual([0, 1, 10, 15])
		expect(at(5)).toEqual([0, 1]) // scrubbed back before the consensus events
		expect(at(0)).toEqual([0]) // only the first event
	})

	it('emits one selectable balances row per held tally (partner, side, credit limits, tally index)', () => {
		// Entity 2 holds t1 (1—2, as foil) and t2 (2—3, as stock).
		const content = asEntity({
			selection: { kind: 'entity', entity: 2 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.tallies).toEqual([
			{ tally: 1, partner: 1, side: 'foil', stockCreditLimit: 100, foilCreditLimit: 20 },
			{ tally: 2, partner: 3, side: 'stock', stockCreditLimit: 30, foilCreditLimit: 40 },
		])
	})

	it('omits fields the trace does not carry (profile, properties, net balance, per-row balance/holds)', () => {
		const content = asEntity({
			selection: { kind: 'entity', entity: 0 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect('profile' in content).toBe(false)
		expect('properties' in content).toBe(false)
		expect('netBalance' in content).toBe(false)
		for (const row of content.tallies) {
			expect('balance' in row).toBe(false)
			expect('pendingHolds' in row).toBe(false)
		}
	})
})

describe('deriveInspector — tally', () => {
	it('describes a path tally: partners, credit limits, asked-at-hop, and promised→settled with the amount moved', () => {
		const content = asTally({
			selection: { kind: 'tally', tally: 1 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith({ edges: [{ tally: 1, phase: 'committed' }] }) }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.facts).toEqual({ tally: 1, stockHolder: 1, foilHolder: 2, stockCreditLimit: 100, foilCreditLimit: 20 })
		expect(content.inPayment.onPath).toBe(true)
		expect(content.inPayment.askedAtHop).toBe(1)
		expect(content.inPayment.settlement).toBe('committed')
		expect(content.inPayment.amountMoved).toBe(10)
	})

	it('reports a rejected tally with its prune reason in words', () => {
		const content = asTally({
			selection: { kind: 'tally', tally: 3 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ pruned: [{ tally: 3, reason: 'cycle' }] }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.inPayment.rejected).toBe(true)
		expect(content.inPayment.rejectedReason).toBe('a loop back on itself')
		expect(content.inPayment.onPath).toBeUndefined() // the branch tally is off the route
	})

	it('reports a received hop that dropped a loop-back as a soft note, never as rejected', () => {
		// tally 3 received a query (received:true) but also dropped a loop-back candidate on its nonce. active.pruned
		// is empty (it is NOT a discarded track), so the inspector surfaces a soft note and leaves `rejected` unset.
		const content = asTally({
			selection: { kind: 'tally', tally: 3 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({
				edges: [{ tally: 3, round: 0, depth: 0, lastEventKind: 'candidate-pruned', received: true, pruneReasons: ['cycle'] }],
			}),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.inPayment.rejected).toBeUndefined() // a received hop is never rejected
		expect('rejectedReason' in content.inPayment).toBe(false)
		expect(content.inPayment.droppedCandidateNote).toBe('a candidate here was dropped during the search (a loop back on itself)')
	})

	it('omits the reason for a rejected tally whose reason it cannot word — never surfaces a raw code', () => {
		const content = asTally({
			selection: { kind: 'tally', tally: 3 },
			index: indexA,
			sessionCode: 'S1',
			// An unknown/future prune reason the viewer has no wording for.
			active: activeWith({ pruned: [{ tally: 3, reason: 'some-future-reason' as PruneReason }] }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect(content.inPayment.rejected).toBe(true)
		expect('rejectedReason' in content.inPayment).toBe(false)
	})

	it('omits dynamic tally fields the trace does not carry (balance, capacity-now)', () => {
		const content = asTally({
			selection: { kind: 'tally', tally: 1 },
			index: indexA,
			sessionCode: 'S1',
			active: activeWith({ consensus: consensusWith() }),
			hops: hopsA,
			resolver: resolverA,
			currentTime: 20,
		})
		expect('balance' in content.facts).toBe(false)
		expect('capacityStockToFoil' in content.facts).toBe(false)
		expect('capacityFoilToStock' in content.facts).toBe(false)
	})

	it('pins a tally by its exact index, so two tallies between the same pair stay distinct', () => {
		const networkB: Network = {
			entityCount: 3,
			tallies: [tally(1, 2, 100, 20), tally(1, 2, 7, 3)], // two 1—2 edges, different limits
			meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
		}
		const indexB = indexOf(networkB, [{ sessionCode: 'S1', from: 1, to: 2, amount: 1, depth: 2 }], [])
		const first = asTally({ selection: { kind: 'tally', tally: 0 }, index: indexB, sessionCode: 'S1', active: activeWith(), currentTime: 0 })
		const second = asTally({ selection: { kind: 'tally', tally: 1 }, index: indexB, sessionCode: 'S1', active: activeWith(), currentTime: 0 })
		expect(first.facts.stockCreditLimit).toBe(100)
		expect(second.facts.stockCreditLimit).toBe(7)
		// Same partners, distinct edge keys.
		expect(first.facts.stockHolder).toBe(second.facts.stockHolder)
		expect(first.facts.tally).not.toBe(second.facts.tally)
	})
})
