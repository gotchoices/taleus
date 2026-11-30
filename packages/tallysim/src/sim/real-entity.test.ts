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

import type { TrxRecord } from 'tallynet'
import { FORMAT_VERSION, cloneNetwork, type Network, type Tally } from '../model.js'
import { bookCommittedLift } from './consensus-runner.js'
import { runLiftForOutcome } from './consensus-harness.js'
import { fastEntity } from './fast-entity.js'
import { realEntity } from './real-entity.js'
import { registerRealEntity } from './register-real.js'
import { resolveEntity, type SimEntity } from './entity.js'
import { buildSimNetwork, runQuery, type ConsensusConfig, type QueryOutcome, type QuerySpec } from './harness.js'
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
