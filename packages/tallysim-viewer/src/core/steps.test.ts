import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TraceLiftEntry, TraceQueryEntry } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import { deriveSteps, findRefuser, type DeriveStepsInput } from './steps.js'
import { createTimeline, type ResolveTally } from './timeline.js'
import { createLiftResolver, indexTrace } from './trace-index.js'

// ── Sample-trace end states (real data) ─────────────────────────────────────────────────────────────
// The bundled samples are used here ONLY for the final end-state (the step model seeked to bounds.max). The
// step-transition sequence is tested with hand fixtures (below) that carry controlled per-event times.

const here = path.dirname(fileURLToPath(import.meta.url))

/** Load a bundled sample, build its session timeline, and derive the step model at the run's end. */
function stepsAtEndOfSample(file: string): ReturnType<typeof deriveSteps> {
	const text = readFileSync(path.resolve(here, '../../public/samples/', file), 'utf8')
	const index = indexTrace(text.split('\n'))
	const query = index.sessions()[0]
	const lift = index.liftFor(query.sessionCode)
	const resolver = lift !== undefined ? createLiftResolver(lift) : undefined
	const timeline = createTimeline({
		sessionCode: query.sessionCode,
		events: index.eventsForSession(query.sessionCode),
		resolveTally: () => undefined, // steps.ts reads only node counts / consensus, never decoded edges
		consensus: lift !== undefined && resolver !== undefined ? { lift, resolver } : undefined,
	})
	const bounds = index.timeBounds()
	const active = timeline.deriveActiveSet(bounds ? bounds.max : 0)
	const refuserEntity =
		lift !== undefined && resolver !== undefined ? findRefuser(index.eventsForSession(query.sessionCode), lift, resolver) : undefined
	return deriveSteps({
		mode: 'recorded',
		query,
		lift,
		active,
		entityCount: index.network.entityCount,
		atEnd: true,
		startTime: bounds?.min,
		refuserEntity,
	})
}

describe('deriveSteps — sample end states', () => {
	it('a committed run reaches step 5 Committed, with the chosen route and settle checklist', () => {
		const model = stepsAtEndOfSample('commit.trace.ndjson')
		expect(model.current).toBe(5)
		// Four numbered steps (Search…Outcome): step 1 Payment is the heading, not a row.
		expect(model.steps.map((s) => s.id)).toEqual([2, 3, 4, 5])
		expect(model.steps.map((s) => s.displayNumber)).toEqual([1, 2, 3, 4])
		expect(model.steps.map((s) => s.phase)).toEqual(['done', 'done', 'done', 'current'])
		expect(model.heading).toBe('29 pays 6, 10: committed')
		expect(model.paths.route).toMatchObject({ kind: 'path', nodes: [29, 19, 10, 6], tallies: [55, 35, 17], hops: 3 })
		// One plan was found (the single committed route). (Before the plan-found over-count fix this sample recorded
		// two `plan-found` events for its one route, which would read here as 2.)
		expect(model.paths.foundCount).toBe(1)
		expect(model.settle).toEqual({
			recordGoesOut: 'reached 4 of 4',
			promises: '3 of 3 promised',
			votes: 'commit 2, no-commit 0',
			outcomeSpreads: 'settled on 3 of 3 tallies',
		})
		// `timeToSettle` is the commit sample's settle time in modelled ms — it tracks the scenario's constant
		// per-link latency (200 ms), so a change to that latency updates this value (see public/samples/README.md).
		expect(model.outcome).toEqual({ outcome: 'committed', text: 'Committed', cost: { entitiesReached: 3, timeToSettle: 2000 } })
		expect(model.noPath).toBeUndefined()
	})

	it('a voided run reaches step 5 Voided, naming the entity that refused', () => {
		const model = stepsAtEndOfSample('void.trace.ndjson')
		expect(model.current).toBe(5)
		expect(model.heading).toBe('19 pays 18, 10: voided')
		// No voter cast a vote in the void run (the refusal path), so both tallies read zero — never fabricated.
		expect(model.settle?.votes).toBe('commit 0, no-commit 0')
		expect(model.settle?.outcomeSpreads).toBe('holds released')
		expect(model.outcome?.outcome).toBe('voided')
		expect(model.outcome?.text).toBe('Voided: entity 4 refused to promise')
	})

	it('a no-path run stops at step 2, terminal, with the searched depth', () => {
		const model = stepsAtEndOfSample('no-path.trace.ndjson')
		expect(model.current).toBe(2)
		// Search is now the first numbered row (index 0), already current; the payment is the heading.
		expect(model.steps.map((s) => s.phase)).toEqual(['current', 'unreached', 'unreached', 'unreached'])
		expect(model.steps[0].summary).toBe('No path found.')
		expect(model.noPath).toEqual({ searchedDepth: 3 })
		// The whole-network comparison is a phase-2 oracle job; this module never fills it.
		expect(model.noPath?.comparison).toBeUndefined()
		expect(model.paths.route).toBeUndefined()
		expect(model.settle).toBeUndefined()
		expect(model.outcome).toBeUndefined()
	})
})

// ── Step transitions over time (hand fixtures with real per-event times) ─────────────────────────────

const QUERY: TraceQueryEntry = { sessionCode: 'S1', from: 0, to: 2, amount: 100, depth: 3 }
/** A path lift 0→1→2: hop 0 is tally 0 (0↔1), hop 1 is tally 1 (1↔2). */
const LIFT: TraceLiftEntry = {
	sessionCode: 'S1',
	transactionCode: 'TX1',
	route: [0, 1, 2],
	tallyPath: [0, 1],
	memberKeys: { m0: 0, m1: 1, m2: 2 },
	amount: 100,
}
const resolveTally: ResolveTally = (nonce) => new Map([['n0', 0], ['n1', 1]]).get(nonce)
const resolver = createLiftResolver(LIFT)

/** A committing run: search finds a plan (t5), promises flow 0→1→2, a voter commits, the lift settles (t40). */
const commitEvents: TraceEvent[] = [
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 2, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
	{ time: 3, nodeId: '1', sessionCode: 'S1', type: 'query-sent', nonce: 'n1', depth: 2, round: 2 },
	{ time: 4, nodeId: '2', sessionCode: 'S1', type: 'query-received', nonce: 'n1', depth: 2, round: 2 },
	{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
	{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
	{ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm2', promiseCount: 2, commitCount: 0, ok: true },
	{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'P' },
	{ time: 20, nodeId: 'm2', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX1', decision: 'C' },
	{ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'commit' },
]
const LAST = 40

/** Build the step model at `t` for the committing hand fixture (lift always known from the header). */
function commitStepsAt(t: number): ReturnType<typeof deriveSteps> {
	const timeline = createTimeline({ sessionCode: 'S1', events: commitEvents, resolveTally, consensus: { lift: LIFT, resolver } })
	return deriveSteps({ mode: 'recorded', query: QUERY, lift: LIFT, active: timeline.deriveActiveSet(t), entityCount: 10, atEnd: t >= LAST, startTime: 1 })
}

describe('deriveSteps — step transitions over a timed run', () => {
	it('step 2 Search while nothing has been reached yet', () => {
		const model = commitStepsAt(0)
		expect(model.current).toBe(2)
		// Search is the first numbered row (index 0) in the recorded panel.
		expect(model.steps[0].summary).toBe('reached 0 of 10 entities, 0 paths so far')
		expect(model.noPath).toBeUndefined() // not at end: an empty search is "still searching", not "no path"
	})

	it('step 3 Paths once a plan is found', () => {
		const model = commitStepsAt(5)
		expect(model.current).toBe(3)
		// Paths (id 3) is now index 1 of the four numbered rows.
		expect(model.steps[1].phase).toBe('current')
		// At t5 one plan has been found (the chosen route). The clickable per-route rows are built in the DOM tier,
		// so the pure model carries only the chosen route and the head-relative found count.
		expect(model.paths).toEqual({
			route: { kind: 'path', nodes: [0, 1, 2], tallies: [0, 1], hops: 2, transactionCode: 'TX1' },
			foundCount: 1,
		})
		expect(model.steps[1].summary).toBe('1 route found')
	})

	it('step 4 Settle once a promise is in flight, counts climbing hop by hop', () => {
		expect(commitStepsAt(10).current).toBe(4)
		expect(commitStepsAt(10).settle).toEqual({
			// Edge-derived: hop 0 (tally 0, endpoints nodes 0 and 1) is promised at t10, so the record has reached
			// node 1 too — not just node 0 that pushed it. (Was 'reached 1 of 3' under the old node-phase count.)
			recordGoesOut: 'reached 2 of 3',
			promises: '1 of 2 promised',
			votes: 'commit 0, no-commit 0',
			outcomeSpreads: 'awaiting outcome',
		})
		// After both pushes + the sign, the record has reached all three nodes and both hops are promised.
		expect(commitStepsAt(14).settle).toMatchObject({ recordGoesOut: 'reached 3 of 3', promises: '2 of 2 promised' })
		// The vote lands.
		expect(commitStepsAt(20).settle?.votes).toBe('commit 1, no-commit 0')
	})

	it('step 5 Outcome once the lift settles', () => {
		const model = commitStepsAt(40)
		expect(model.current).toBe(5)
		expect(model.settle?.outcomeSpreads).toBe('settled on 2 of 2 tallies')
		expect(model.outcome).toEqual({ outcome: 'committed', text: 'Committed', cost: { entitiesReached: 3, timeToSettle: 39 } })
	})

	it('derives the same model scrubbing backward as deriving it fresh (never replays)', () => {
		const timeline = createTimeline({ sessionCode: 'S1', events: commitEvents, resolveTally, consensus: { lift: LIFT, resolver } })
		const at = (t: number) => deriveSteps({ mode: 'recorded', query: QUERY, lift: LIFT, active: timeline.deriveActiveSet(t), entityCount: 10, atEnd: t >= LAST, startTime: 1 })
		const early = at(5)
		at(40) // advance past settle...
		const backToEarly = at(5) // ...then scrub back
		expect(backToEarly).toEqual(early)
		// ...and it matches a model derived on a brand-new timeline at the same time.
		expect(backToEarly).toEqual(commitStepsAt(5))
	})
})

// ── The live model keeps step 1 (forward groundwork for the ux.md Phase 2 live/recorded merge) ───────

describe('deriveSteps — mode: live keeps an actionable step 1', () => {
	it('carries no heading, keeps all five numbered steps, and renames step 1 to the action', () => {
		const timeline = createTimeline({ sessionCode: 'S1', events: commitEvents, resolveTally, consensus: { lift: LIFT, resolver } })
		const model = deriveSteps({
			mode: 'live',
			query: QUERY,
			lift: LIFT,
			active: timeline.deriveActiveSet(0),
			entityCount: 10,
			atEnd: false,
			startTime: 1,
		})
		// The recorded panel splits the payment out as a heading; the live panel keeps it as numbered step 1.
		expect(model.heading).toBeUndefined()
		expect(model.steps.map((s) => s.id)).toEqual([1, 2, 3, 4, 5])
		expect(model.steps.map((s) => s.displayNumber)).toEqual([1, 2, 3, 4, 5])
		expect(model.steps[0].title).toBe('Choose payer and recipient')
		// Only the title word changes; the summary (the chosen payment) is the same text in both modes.
		expect(model.steps[0].summary).toBe('0 pays 2, 100')
	})
})

// ── Terminal / edge states ──────────────────────────────────────────────────────────────────────────

describe('deriveSteps — a stalled lift at the end of the run', () => {
	// Promises go out but no `settled` event ever arrives (a tie / unreachable voters).
	const stalledEvents: TraceEvent[] = [
		{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
		{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
		{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
		{ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm2', promiseCount: 2, commitCount: 0, ok: true },
	]
	const timeline = createTimeline({ sessionCode: 'S1', events: stalledEvents, resolveTally, consensus: { lift: LIFT, resolver } })
	const base = { mode: 'recorded', query: QUERY, lift: LIFT, entityCount: 10, startTime: 1 } satisfies Partial<DeriveStepsInput>

	it('mid-scrub it reads as step 4 (settling), not yet an outcome', () => {
		const model = deriveSteps({ ...base, active: timeline.deriveActiveSet(50), atEnd: false })
		expect(model.current).toBe(4)
		expect(model.outcome).toBeUndefined()
	})

	it('at the end it reads as step 5 Unsettled (never a spinner), with no time-to-settle', () => {
		const model = deriveSteps({ ...base, active: timeline.deriveActiveSet(100), atEnd: true })
		expect(model.current).toBe(5)
		expect(model.outcome).toEqual({ outcome: 'stalled', text: 'Unsettled: voters could not be reached', cost: { entitiesReached: 2 } })
		expect(model.settle?.outcomeSpreads).toBe('awaiting outcome')
	})
})

describe('deriveSteps — a discovery-only run (no lift)', () => {
	const discoveryEvents: TraceEvent[] = [
		{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
		{ time: 2, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
		{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
	]
	const timeline = createTimeline({ sessionCode: 'S1', events: discoveryEvents, resolveTally })

	it('stops at step 3 and counts the found routes when a plan is found but no lift is recorded', () => {
		const model = deriveSteps({ mode: 'recorded', query: QUERY, lift: undefined, active: timeline.deriveActiveSet(5), entityCount: 10, atEnd: true })
		expect(model.current).toBe(3)
		expect(model.paths).toEqual({ foundCount: 1 }) // no settled route; one found plan (its row is built in the DOM tier)
		// Paths (id 3) is index 1 of the four numbered rows.
		expect(model.steps[1].summary).toBe('1 route found')
		expect(model.noPath).toBeUndefined() // a plan WAS found, so this is not the terminal no-path state
	})
})

describe('findRefuser', () => {
	it('resolves the entity of the first NP (refusal) signer for the lift', () => {
		const events: TraceEvent[] = [
			{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'NP' },
		]
		expect(findRefuser(events, LIFT, resolver)).toBe(2)
	})

	it('returns undefined when no refusal is recorded (so the caller shows a generic reason)', () => {
		const events: TraceEvent[] = [
			{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'P' },
		]
		expect(findRefuser(events, LIFT, resolver)).toBeUndefined()
	})

	it('ignores a refusal belonging to a different lift', () => {
		const events: TraceEvent[] = [
			{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'OTHER', signatureType: 'NP' },
		]
		expect(findRefuser(events, LIFT, resolver)).toBeUndefined()
	})
})

describe('deriveSteps — the void reason falls back when the refuser is unknown', () => {
	// A voided lift but no resolvable refuser passed in: the reason is generic, not fabricated.
	const voidEvents: TraceEvent[] = [
		{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
		{ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'void' },
	]
	const timeline = createTimeline({ sessionCode: 'S1', events: voidEvents, resolveTally, consensus: { lift: LIFT, resolver } })

	it('says "a partner refused to promise" with no refuserEntity', () => {
		const model = deriveSteps({ mode: 'recorded', query: QUERY, lift: LIFT, active: timeline.deriveActiveSet(40), entityCount: 10, atEnd: true, startTime: 1 })
		expect(model.outcome?.text).toBe('Voided: a partner refused to promise')
	})
})

// ── "reached N of M" is edge-derived: a void only ever reached as far as the released edges (debt-tallysim-viewer-settle-reach-void) ──

/** A 4-node path lift 0→1→2→3: hop 0 tally 0 (0↔1), hop 1 tally 1 (1↔2), hop 2 tally 2 (2↔3). */
const LIFT4: TraceLiftEntry = {
	sessionCode: 'S1',
	transactionCode: 'TX1',
	route: [0, 1, 2, 3],
	tallyPath: [0, 1, 2],
	memberKeys: { m0: 0, m1: 1, m2: 2, m3: 3 },
	amount: 100,
}
const resolver4 = createLiftResolver(LIFT4)

describe('deriveSteps — recordGoesOut on a void only counts the nodes the record actually reached', () => {
	it('a partial-reach void: refused after hop 0, so only 2 of 4 nodes were reached (not the full route)', () => {
		const partialVoidEvents: TraceEvent[] = [
			{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
			{ time: 5, nodeId: '3', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
			{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
			{ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'NP' },
			{ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'void' },
		]
		const timeline = createTimeline({ sessionCode: 'S1', events: partialVoidEvents, resolveTally: () => undefined, consensus: { lift: LIFT4, resolver: resolver4 } })
		const model = deriveSteps({ mode: 'recorded', query: QUERY, lift: LIFT4, active: timeline.deriveActiveSet(40), entityCount: 10, atEnd: true, startTime: 1 })
		// Before the fix, every route node is settled-bumped on any decision, so this would have read 'reached 4 of 4'
		// — the overcount this ticket removes. Only hop 0's edge was ever promised/released, so only its endpoints
		// (nodes 0 and 1) were reached.
		expect(model.settle).toMatchObject({ recordGoesOut: 'reached 2 of 4', promises: '1 of 3 promised' })
	})

	it('a full-reach void: every hop was pushed before the refusal, so all 4 of 4 nodes were reached', () => {
		const fullReachVoidEvents: TraceEvent[] = [
			{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
			{ time: 5, nodeId: '3', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
			{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
			{ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm2', promiseCount: 2, commitCount: 0, ok: true },
			{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm3', promiseCount: 3, commitCount: 0, ok: true },
			{ time: 16, nodeId: 'm3', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'NP' },
			{ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'void' },
		]
		const timeline = createTimeline({ sessionCode: 'S1', events: fullReachVoidEvents, resolveTally: () => undefined, consensus: { lift: LIFT4, resolver: resolver4 } })
		const model = deriveSteps({ mode: 'recorded', query: QUERY, lift: LIFT4, active: timeline.deriveActiveSet(40), entityCount: 10, atEnd: true, startTime: 1 })
		// Guards against the fix under-counting: a void that reached the whole route before the refusal still
		// reads as the full node count, same as the old node-phase count did (just for the right reason now).
		expect(model.settle).toMatchObject({ recordGoesOut: 'reached 4 of 4', promises: '3 of 3 promised' })
	})
})
