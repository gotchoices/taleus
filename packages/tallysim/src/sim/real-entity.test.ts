/**
 * The real entity's acceptance test: it records a cooperative payment exactly as the fast stand-in does. Each
 * test drives BOTH entities ({@link fastEntity} and {@link realEntity}) over the SAME network and SAME queries
 * through its own small loop (discover → drive the lift → book the commit) and asserts they agree — the route
 * found, the commit/void outcome, and, the crux, every tally's booked balance. The real entity runs taleus-core's
 * real `applyResolution` finalize per hop onto one shared {@link RealStrand} per tally; the fast entity decrements
 * a plain record. That they land on the SAME per-tally balances is the proof the real path is correct.
 *
 * Why drive both directly, not through the sweep runner: nothing selects the `'real'` entity through the sweep /
 * World / scenario yet (that, and the sweep-level cross-check, is a later ticket). Both entities use identical
 * discovery hooks and the fixed base code seed, so discovery — including the session code — is byte-identical
 * between them; only the booking differs, which is exactly what these tests compare.
 *
 * Capacity bounds are asserted here at the test level (option (ii) in the plan): the shared strand itself keeps
 * taleus-core parity and carries no credit-limit guard, so this test — not the strand — pins the
 * `[-foilCreditLimit, stockCreditLimit]` invariant, and that a lift past a bound is refused at discovery (a
 * capacity refusal: no route found), not an error.
 */

import type { TraceEvent, TrxRecord } from 'tallynet'
import { FORMAT_VERSION, cloneNetwork, type Network, type Tally } from '../model.js'
import { bookCommittedLift } from './consensus-runner.js'
import { runLiftForOutcome, type LiftResult } from './consensus-harness.js'
import { analyzeLift, summarizeConsensusMetrics, type BookingReport, type ConsensusLiftMetrics } from './consensus-metrics.js'
import { fastEntity } from './fast-entity.js'
import { realEntity } from './real-entity.js'
import { registerRealEntity } from './register-real.js'
import { resolveEntity, type SimEntity, type TallyStore } from './entity.js'
import { buildSimNetwork, runQuery, type ConsensusConfig, type QueryOutcome, type QuerySpec, type SimNetwork } from './harness.js'
import { entityName } from './naming.js'
import { buildCircularOutcome } from './route.js'

/** Build a bare Network from a tally list (balances all finite; meta is a test stub). */
function network(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A line `0 — 1 — … — (n-1)`, one tally per consecutive pair, symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A ring `0 — 1 — … — (n-1) — 0`, one tally per consecutive pair plus the closing edge; symmetric limits. */
function ring(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n; i++) {
		tallies.push({ stock: i, foil: (i + 1) % n, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/**
 * A small MESH with multiple routes between a pair (a hand-built stand-in for a scale-free topology, exercising
 * multi-path discovery deterministically). Nodes 0..3; two 0→3 paths (0-1-3, 0-2-3) plus a 1—2 bridge.
 */
function mesh(limit = 1000): Network {
	const t = (stock: number, foil: number): Tally => ({ stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	return network(4, [t(0, 1), t(0, 2), t(1, 3), t(2, 3), t(1, 2)])
}

/** A node's net credit position computed from a store's live balances: `Σ(stock-side b) − Σ(foil-side b)`. */
function storeNetPosition(net: Network, balances: number[], entity: number): number {
	let pos = 0
	net.tallies.forEach((tally, index) => {
		if (tally.stock === entity) {
			pos += balances[index]
		}
		if (tally.foil === entity) {
			pos -= balances[index]
		}
	})
	return pos
}

/** Every tally's store balance stays within `[-foilCreditLimit, stockCreditLimit]`. */
function withinBounds(net: Network, balances: number[]): boolean {
	return net.tallies.every((tally, i) => balances[i] >= -tally.foilCreditLimit && balances[i] <= tally.stockCreditLimit)
}

/** One query's settled shape (the dimensions parity is asserted on). */
interface QueryResult {
	found: boolean
	outcome?: 'commit' | 'void' | 'pending'
	route?: number[]
	tallyPath?: number[]
}

/** What one entity produced over a run: the per-query results and the final per-tally store balances. */
interface EntityRun {
	results: QueryResult[]
	balances: number[]
}

/**
 * Drive one entity over `queries` against a fresh clone of `net`, through the core of the consensus runner's loop
 * (set the self-voting originator → discover → drive the lift → book a commit). `circular` swaps real discovery
 * for the clearing-route stand-in ({@link buildCircularOutcome}) over the session discovery minted. Returns the
 * per-query results and the final per-tally store balances (the store holds the live balances; the model does not).
 */
async function runEntity(entity: SimEntity, net: Network, queries: QuerySpec[], circular = false): Promise<EntityRun> {
	const scenarioNet = cloneNetwork(net)
	let currentOrigin = -1
	// The originator self-votes per query (the voter-set-of-one default, folded by discovery) — exactly how the
	// sweep runner wires it. Re-read per query because `selfVotes` closes over `currentOrigin`.
	const consensus: ConsensusConfig = { identitySeed: 7, selfVotesFor: (id) => id === currentOrigin }
	const population = entity.instantiate({ network: scenarioNet, consensus })
	const sim = buildSimNetwork(scenarioNet, {}, 0, population.hooks, population.consensusPorts, () => {})
	const liftOptions = population.buildPayload ? { buildPayload: population.buildPayload } : {}

	const results: QueryResult[] = []
	for (const q of queries) {
		currentOrigin = q.from
		let outcome: QueryOutcome | undefined
		if (circular) {
			const base = await runQuery(sim, q) // mints a real session code (its own plans may be empty)
			outcome = buildCircularOutcome(scenarioNet, base.sessionCode, q.from)
		} else {
			outcome = await runQuery(sim, q)
		}
		if (!outcome || !outcome.found) {
			results.push({ found: false })
			continue
		}
		const result = await runLiftForOutcome(sim, scenarioNet, outcome, q, liftOptions)
		if (!result) {
			results.push({ found: false })
			continue
		}
		if (result.outcome === 'commit') {
			await bookCommittedLift(sim, scenarioNet, population.store, result)
		}
		results.push({ found: true, outcome: result.outcome, route: result.route, tallyPath: result.tallyPath })
	}
	const balances = scenarioNet.tallies.map((_, t) => population.store.record(t).balance)
	return { results, balances }
}

/** Assert the two entity runs agree on found/outcome/route/tallyPath for every query, and on every tally balance. */
function expectParity(fast: EntityRun, real: EntityRun): void {
	expect(real.results).toEqual(fast.results)
	expect(real.balances).toEqual(fast.balances)
}

describe('real entity — parity with the fast entity (cooperative lifts record identically)', () => {
	it('a line commits and both entities book the same per-tally balances', async () => {
		const net = line(3)
		const queries: QuerySpec[] = [{ from: 0, to: 2, amount: 5, depth: 3 }]
		const fast = await runEntity(fastEntity, net, queries)
		const real = await runEntity(realEntity, net, queries)

		expect(real.results[0]).toEqual({ found: true, outcome: 'commit', route: [0, 1, 2], tallyPath: [0, 1] })
		// Value flows 0 → 1 → 2; the stock (lower id) pays each line tally, so each balance falls by 5.
		expect(real.balances).toEqual([-5, -5])
		expectParity(fast, real)
	})

	it('a longer line: a sequence of payments books identically hop by hop', async () => {
		const net = line(4)
		const queries: QuerySpec[] = [
			{ from: 0, to: 3, amount: 4, depth: 4 },
			{ from: 3, to: 0, amount: 1, depth: 4 }, // a reverse payment nets some capacity back
		]
		const fast = await runEntity(fastEntity, net, queries)
		const real = await runEntity(realEntity, net, queries)
		expect(real.results.every((r) => r.outcome === 'commit')).toBe(true)
		expectParity(fast, real)
		expect(withinBounds(net, real.balances)).toBe(true)
	})

	it('a mesh (multiple routes between the pair) books identically', async () => {
		const net = mesh()
		const queries: QuerySpec[] = [
			{ from: 0, to: 3, amount: 7, depth: 4 },
			{ from: 3, to: 0, amount: 2, depth: 4 },
		]
		const fast = await runEntity(fastEntity, net, queries)
		const real = await runEntity(realEntity, net, queries)
		expect(real.results[0].found).toBe(true)
		expectParity(fast, real)
		expect(withinBounds(net, real.balances)).toBe(true)
	})
})

describe('real entity — circular (clearing) conservation', () => {
	it('a ring circular lift commits and each entity nets zero around the cycle', async () => {
		const net = ring(3)
		const queries: QuerySpec[] = [{ from: 0, to: 0, amount: 5, depth: 3 }]
		const fast = await runEntity(fastEntity, net, queries, true)
		const real = await runEntity(realEntity, net, queries, true)

		expect(real.results[0].outcome).toBe('commit')
		expect(real.results[0].route).toEqual([0, 1, 2, 0]) // a closed loop
		expectParity(fast, real)
		// Conservation: every entity's net position (from the real store's live balances) is zero around the loop.
		for (const e of [0, 1, 2]) {
			expect(storeNetPosition(net, real.balances, e)).toBe(0)
		}
	})

	it('a 4-ring circular lift conserves too', async () => {
		const net = ring(4)
		const queries: QuerySpec[] = [{ from: 0, to: 0, amount: 3, depth: 4 }]
		const fast = await runEntity(fastEntity, net, queries, true)
		const real = await runEntity(realEntity, net, queries, true)
		expect(real.results[0].outcome).toBe('commit')
		expectParity(fast, real)
		for (const e of [0, 1, 2, 3]) {
			expect(storeNetPosition(net, real.balances, e)).toBe(0)
		}
	})
})

describe('real entity — capacity bounds (option ii: asserted at the test level, not in the strand)', () => {
	it('a lift with capacity finalizes; a second over the now-depleted edge is refused at discovery (not an error)', async () => {
		const net = line(3, 10) // symmetric credit limits of 10
		// Two identical 0→2 payments of 10: the first fills tally 0 to its bound (−10); the second finds no route,
		// because the persistent sim's link terms now show cap(0→1) = 0 (projected back after the first commit).
		const queries: QuerySpec[] = [
			{ from: 0, to: 2, amount: 10, depth: 3 },
			{ from: 0, to: 2, amount: 10, depth: 3 },
		]
		const fast = await runEntity(fastEntity, net, queries)
		const real = await runEntity(realEntity, net, queries)

		expect(real.results[0].outcome).toBe('commit')
		expect(real.results[1].found).toBe(false) // a capacity refusal at discovery — no plan, no lift, no error
		expect(real.balances).toEqual([-10, -10]) // the first lift filled both line tallies to their bound
		expect(withinBounds(net, real.balances)).toBe(true) // exactly at −foilCreditLimit, still in bounds
		expectParity(fast, real)
	})
})

describe('real entity — registration and the pledge-carrying seam', () => {
	it('registerRealEntity makes resolveEntity("real") resolve to the real entity', () => {
		registerRealEntity()
		expect(resolveEntity('real')).toBe(realEntity)
		expect(resolveEntity('real').name).toBe('real')
	})

	it("a committed lift's served record carries each issuer's pledge on its promise (the 9.43 deadbeat seam)", async () => {
		// The cooperative book() does not consume the carried pledge, but the resource port wires it so the next
		// ticket's deadbeat path can. Prove it is live: after a line lift commits, the originator's served record
		// carries a `taleus-pledge` attachment on at least one promise.
		const net = line(3)
		const q: QuerySpec = { from: 0, to: 2, amount: 5, depth: 3 }
		let currentOrigin = -1
		const consensus: ConsensusConfig = { identitySeed: 7, selfVotesFor: (id) => id === currentOrigin }
		const population = realEntity.instantiate({ network: net, consensus })
		const sim = buildSimNetwork(net, {}, 0, population.hooks, population.consensusPorts, () => {})
		currentOrigin = q.from
		const outcome = await runQuery(sim, q)
		const result = await runLiftForOutcome(sim, net, outcome, q, population.buildPayload ? { buildPayload: population.buildPayload } : {})
		expect(result?.outcome).toBe('commit')

		const served = (await sim.net.consensusNode('0').serveRecord(result!.transactionCode)) as TrxRecord<unknown, unknown> | undefined
		expect(served).toBeDefined()
		const attachments = served!.promises.map((p) => p.attachment).filter((a): a is { kind: string } => typeof a === 'object' && a !== null && 'kind' in a)
		expect(attachments.some((a) => a.kind === 'taleus-pledge')).toBe(true)
	})
})

/** What one fault-injected run produced: the sim/net/store for post-hoc queries, plus the per-query results and totals. */
interface FaultRun {
	/** The cloned scenario's running sim — for per-node `outcome(transactionCode)` queries after the fact. */
	sim: SimNetwork
	/** The cloned scenario network the run drove against (the live balances live in {@link FaultRun.store}). */
	net: Network
	/** The real tally store — for the idempotent re-book test (its strands hold the settled balances). */
	store: TallyStore
	/** Per-query settled lift results, aligned to `queries` (`undefined` for a query that found no route / no plan). */
	results: (LiftResult | undefined)[]
	/** Per-query booking reports, aligned to `queries` (`undefined` for a non-commit, which books nothing). */
	reports: (BookingReport | undefined)[]
	/** The per-lift consensus metrics (one per lift that ran), for `summarizeConsensusMetrics` assertions. */
	liftMetrics: ConsensusLiftMetrics[]
	/** The final per-tally store balances (read back from the shared strands). */
	balances: number[]
}

/**
 * Drive the REAL entity over `queries` against a fresh clone of `net` with a chosen `silent` set wired into the
 * `silentAfterPromiseFor` port — the deadbeat/partial-commit fault harness (a sibling to {@link runEntity}). Each
 * silent id promises in phase 1 (which still propagates, keeping the voter set complete) then goes offline for the
 * commit phase: it neither sends nor receives a commit-phase record and serves no pulls. `contactPoints` / the
 * `nonCooperating` exclusion are threaded into `runLiftForOutcome`, and `circular` swaps real discovery for the
 * clearing-route stand-in ({@link buildCircularOutcome}) exactly as {@link runEntity}'s circular branch does.
 * Returns enough to assert per-tally balances, the {@link BookingReport}, per-node outcomes, and the run metrics.
 */
async function runFaultEntity(
	net: Network,
	queries: QuerySpec[],
	opts: { silent: Set<number>; contactPoints: boolean; circular?: boolean },
): Promise<FaultRun> {
	const scenarioNet = cloneNetwork(net)
	let currentOrigin = -1
	// The originator self-votes per query (the voter-set-of-one default); each silent id is silent-after-promise.
	const consensus: ConsensusConfig = {
		identitySeed: 7,
		selfVotesFor: (id) => id === currentOrigin,
		silentAfterPromiseFor: (id) => opts.silent.has(id),
	}
	const population = realEntity.instantiate({ network: scenarioNet, consensus })
	// One events array for the whole run, reset in place per query (the sink closes over this reference).
	const events: TraceEvent[] = []
	const sim = buildSimNetwork(scenarioNet, {}, 0, population.hooks, population.consensusPorts, (event) => events.push(event))
	// `nonCooperating` MUST match the injected silent set so the completion count skips the members that go dark;
	// it does not affect balances/reports (the booker classifies from REAL outcomes, independent of this list).
	const liftOptions = {
		contactPoints: opts.contactPoints,
		nonCooperating: [...opts.silent],
		...(population.buildPayload ? { buildPayload: population.buildPayload } : {}),
	}

	const results: (LiftResult | undefined)[] = []
	const reports: (BookingReport | undefined)[] = []
	const liftMetrics: ConsensusLiftMetrics[] = []
	for (const q of queries) {
		events.length = 0 // reset in place — do NOT reassign (the sink holds this reference)
		currentOrigin = q.from
		let outcome: QueryOutcome | undefined
		if (opts.circular) {
			const base = await runQuery(sim, q) // mints a real session code (its own plans may be empty)
			outcome = buildCircularOutcome(scenarioNet, base.sessionCode, q.from)
		} else {
			outcome = await runQuery(sim, q)
		}
		if (!outcome || !outcome.found) {
			results.push(undefined)
			reports.push(undefined)
			continue
		}
		const result = await runLiftForOutcome(sim, scenarioNet, outcome, q, liftOptions)
		if (!result) {
			results.push(undefined)
			reports.push(undefined)
			continue
		}
		let report: BookingReport | undefined
		if (result.outcome === 'commit') {
			report = await bookCommittedLift(sim, scenarioNet, population.store, result)
		}
		results.push(result)
		reports.push(report)
		liftMetrics.push(analyzeLift(events, result, report))
	}
	const balances = scenarioNet.tallies.map((_, t) => population.store.record(t).balance)
	return { sim, net: scenarioNet, store: population.store, results, reports, liftMetrics, balances }
}

/** Each distinct route entity's settled tallynet outcome, aligned to `[...new Set(result.route)]`. */
function nodeOutcomes(run: FaultRun, result: LiftResult): Promise<Array<'commit' | 'void' | 'pending'>> {
	return Promise.all([...new Set(result.route)].map((e) => run.sim.net.consensusNode(entityName(e)).outcome(result.transactionCode)))
}

describe('real entity — deadbeat / partial-commit behaviour (promise, then silent until past the deadline)', () => {
	const A = 5 // a small payment amount; the stock (lower id) pays each line/ring tally, so each booked balance falls by A

	it('a deadbeat silent with one cooperating partner per tally still records every tally (contact points)', async () => {
		// line(3), pay 0 → 2, node 1 the deadbeat. Node 2 (cooperating payee) pulls node 0's record (a contact point),
		// which carries node 1's phase-1 pledge for tally 1 — so BOTH tallies finalise though node 1 is dark.
		const run = await runFaultEntity(line(3), [{ from: 0, to: 2, amount: A, depth: 3 }], { silent: new Set([1]), contactPoints: true })
		expect(await nodeOutcomes(run, run.results[0]!)).toEqual(['commit', 'pending', 'commit'])
		expect(run.balances).toEqual([-A, -A])
		expect(run.reports[0]).toEqual({ recordedCount: 2, pendingCount: 0, pendingProtocolFailure: 0, pendingBothAbsent: 0 })
	})

	it('both ends silent: the tally between two deadbeats stays unrecorded, harm contained between them (principle 5)', async () => {
		// line(4), pay 0 → 3, nodes 1 AND 2 the deadbeats. Node 3 (cooperating payee) pulls node 0 and commits; nodes
		// 1,2 serve no pulls → pending. Tally 1—2 has NO cooperating endpoint, so it alone stays unrecorded (contained).
		const run = await runFaultEntity(line(4), [{ from: 0, to: 3, amount: A, depth: 4 }], { silent: new Set([1, 2]), contactPoints: true })
		expect(await nodeOutcomes(run, run.results[0]!)).toEqual(['commit', 'pending', 'pending', 'commit'])
		// tally 0—1 and 2—3 booked (−A each); tally 1—2 (both parties silent) unchanged — the only un-finalised edge.
		expect(run.balances).toEqual([-A, 0, -A])
		expect(run.reports[0]).toEqual({ recordedCount: 2, pendingCount: 1, pendingProtocolFailure: 0, pendingBothAbsent: 1 })
	})

	it('alternating deadbeats WITH contact points — every tally records, zero protocol failures', async () => {
		// line(5), pay 0 → 4, nodes 1 AND 3 the deadbeats. Nodes 2,4 (cooperating) pull node 0; the deadbeats' issued
		// edges finalise from a partner's carried pledge — so every tally records despite two dark nodes on the route.
		const run = await runFaultEntity(line(5), [{ from: 0, to: 4, amount: A, depth: 5 }], { silent: new Set([1, 3]), contactPoints: true })
		expect(run.reports[0]).toEqual({ recordedCount: 4, pendingCount: 0, pendingProtocolFailure: 0, pendingBothAbsent: 0 })
		expect(run.balances).toEqual([-A, -A, -A, -A])
		expect(run.reports[0]!.pendingProtocolFailure).toBe(0)
		// And the run-level red flag stays at 0 through the whole booker → analyzeLift → summarize chain.
		const summary = summarizeConsensusMetrics(run.liftMetrics, { meanDegree: 0, largestComponentFraction: 0 }, run.liftMetrics.length)
		expect(summary.pendingProtocolFailureTotal).toBe(0)
	})

	it('alternating deadbeats WITHOUT contact points — only the origin-incident tally records (the contact-point measurement)', async () => {
		// Same line(5) / 0 → 4 / deadbeats {1,3}, but NO contact points. Nodes 2,4 have no physical member and only
		// silent link-neighbours, so they cannot pull → pending; only tally 0—1 (the origin's own leg) finalises.
		const run = await runFaultEntity(line(5), [{ from: 0, to: 4, amount: A, depth: 5 }], { silent: new Set([1, 3]), contactPoints: false })
		expect(run.results[0]!.outcome).toBe('commit') // node 0 is the sole voter and votes its own leg, so the lift commits
		expect(run.reports[0]).toEqual({ recordedCount: 1, pendingCount: 3, pendingProtocolFailure: 0, pendingBothAbsent: 3 })
		expect(run.balances).toEqual([-A, 0, 0, 0])
	})

	it('a deadbeat that returns before the deadline behaves as a normal member — everything commits and records', async () => {
		// The sim models a deadbeat as silent-until-past-deadline; a deadbeat that returned in time == not silent, so
		// an empty silent set is exactly that case. The record propagates 0 → 1 → 2 normally; every node commits.
		const run = await runFaultEntity(line(3), [{ from: 0, to: 2, amount: A, depth: 3 }], { silent: new Set(), contactPoints: false })
		expect(await nodeOutcomes(run, run.results[0]!)).toEqual(['commit', 'commit', 'commit'])
		expect(run.balances).toEqual([-A, -A])
		expect(run.reports[0]).toEqual({ recordedCount: 2, pendingCount: 0, pendingProtocolFailure: 0, pendingBothAbsent: 0 })
	})

	it('re-booking a committed lift is idempotent through the public API — balances invariant, both tallies still recorded', async () => {
		// Run the one-deadbeat scenario, then re-book the SAME result through bookCommittedLift again (as a returning
		// deadbeat re-applying its record would). The re-book goes through `skipped-idempotent`, counted as booked, so
		// the balances do not move a second time and both tallies still count as recorded. (Via the PUBLIC booker —
		// strand-level length-1 idempotency is already pinned by taleus-core's deadbeat.test.ts.)
		const run = await runFaultEntity(line(3), [{ from: 0, to: 2, amount: A, depth: 3 }], { silent: new Set([1]), contactPoints: true })
		expect(run.balances).toEqual([-A, -A])
		const report2 = await bookCommittedLift(run.sim, run.net, run.store, run.results[0]!)
		expect(run.net.tallies.map((_, t) => run.store.record(t).balance)).toEqual([-A, -A])
		expect(report2.recordedCount).toBe(2)
	})

	it('a partial circular lift conserves per entity — the both-silent edge stays unrecorded, the other three clear', async () => {
		// ring(4) clearing lift from 0, nodes 1 AND 2 the deadbeats. Route [0,1,2,3,0] over tallies [0,1,2,3]; tally
		// 1—2 (both parties silent) cannot finalise and stays unchanged, the other three record. Every entity whose
		// BOTH incident edges finalised nets zero (nodes 1,2 are incident to the unfinalised tally 1, so are skipped).
		const run = await runFaultEntity(ring(4), [{ from: 0, to: 0, amount: A, depth: 4 }], { silent: new Set([1, 2]), contactPoints: true, circular: true })
		expect(run.results[0]!.route).toEqual([0, 1, 2, 3, 0])
		expect(run.results[0]!.tallyPath).toEqual([0, 1, 2, 3])
		expect(run.balances).toEqual([-A, 0, -A, -A])
		expect(run.reports[0]).toEqual({ recordedCount: 3, pendingCount: 1, pendingProtocolFailure: 0, pendingBothAbsent: 1 })
		expect(run.balances[1]).toBe(0) // the un-finalised edge's parties are unchanged on it
		expect(storeNetPosition(run.net, run.balances, 0)).toBe(0)
		expect(storeNetPosition(run.net, run.balances, 3)).toBe(0)
	})
})

describe('RealStore.settle — direct chits onto the shared strand', () => {
	/** A fresh real store over `line(2)` (one tally, symmetric limits), no discovery wiring needed. */
	function realStore(limit = 10): { net: Network; store: TallyStore } {
		const net = line(2, limit)
		const population = realEntity.instantiate({ network: net, consensus: { identitySeed: 7 } })
		return { net, store: population.store }
	}

	it('books the chit with the fast store\'s signed arithmetic: from = stock ⇒ balance falls, from = foil ⇒ rises', async () => {
		const { net, store } = realStore()
		await store.settle(net, 0, 0, 3) // stock pays foil
		expect(store.record(0).balance).toBe(-3)
		await store.settle(net, 0, 1, 5) // foil pays stock
		expect(store.record(0).balance).toBe(2)
	})

	it('refuses a fractional amount in plain language (strand balances are bigint)', () => {
		const { net, store } = realStore()
		expect(() => store.settle(net, 0, 0, 2.5)).toThrow(/integer/)
	})

	it('throws when the payer is not an endpoint, and when the settle would leave the balance out of bounds', () => {
		const { net, store } = realStore()
		expect(() => store.settle(net, 0, 2, 1)).toThrow(/not an endpoint/)
		expect(() => store.settle(net, 0, 0, 11)).toThrow(/out of bounds/)
	})
})
