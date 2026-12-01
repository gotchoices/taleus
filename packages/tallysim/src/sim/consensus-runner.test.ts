/**
 * Behavioural tests for the sequential consensus sweep runner. Each case builds a {@link SimSweepSpec} over a
 * hand-built **materialised** line/ring network (predictable routes), pins the seeds, and asserts on the single
 * run's `ConsensusRunMetrics`.
 *
 * Scope note (tallysim-fast-entity): `runOne` gates every scenario through the fast entity's capability set
 * (`assertScenarioRunnable(resolveEntity(), scenario)`) before any network is built, and the fast entity declares
 * only cooperative capabilities. So the sweeps exercised here are cooperative — all-commit, capacity depletion
 * projected forward into discovery, and a deadline void driven purely by network-conditions (a sleeping, cut-off
 * target). The bad-actor and voter-nomination sweeps (refuser / non-relayer / stacked voters / well-known
 * nomination) are now refused by the gate on the fast entity — a dedicated describe block asserts that refusal —
 * and the detailed metric aggregation those sweeps exercise (`recoveredTotal`, `cooperatingCompletion`, the
 * hostile `voidReasons` breakdowns) now runs on the real entity in the sibling `real-entity bad-actor + voter
 * sweeps` block below.
 *
 * ── The pinned seeds (how they were chosen) ─────────────────────────────────────────────────────────────
 * - deadline void: `line(6)`, `sleepingFraction 1/6` ⇒ exactly one sleeping node; `conditionsSeed 0` +
 *   `workload.seed 200` + run seed 1 yields ≥ 1 query that targets the sleeping, cut-off node — discoverable
 *   via its awake neighbour's peerMatch but un-pushable (both its links drop), so its promise set never
 *   completes. The originator self-votes via discovery (wired per query in `runConsensusQueries`) and IS
 *   reachable, so it votes `NC` at its own deadline on the incomplete set and the lift VOIDS (`voted-no-commit`), not `pending` — the
 *   behaviour this ticket adds. (A lift stays pending only in the dead-voter case — a voter majority that never
 *   hears the record — which a self-voting originator structurally cannot produce.) A sleeping node also cuts
 *   the line, so straddling queries just don't route (no lift).
 */

import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { SimScenario, SimSweepSpec } from '../scenario.js'
import { consensusConfigFor, runConsensusSweepToArray } from './consensus-runner.js'
import { compileConsensusConditions } from './conditions.js'
import { drawPaymentQueries } from './harness.js'
import { registerRealEntity } from './register-real.js'
import { resolveEntity } from './entity.js'
import { assertScenarioRunnable } from '../world/capability.js'

/** A line `0 - 1 - … - (n-1)`, one tally per consecutive pair, with finite symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A ring `0 - 1 - … - (n-1) - 0`: tally `i` joins `i` to `(i + 1) mod n`, so every node has degree 2. */
function ring(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n; i++) {
		tallies.push({ stock: i, foil: (i + 1) % n, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** Wrap a base scenario in a one-cell sweep at one run seed (a trivial 1-value `workload.depth` vary). */
function specFor(base: SimScenario, seed: number): SimSweepSpec {
	return { base, vary: [{ path: 'workload.depth', values: [base.workload.depth] }], seeds: [seed] }
}

describe('runConsensusSweep — all cooperative', () => {
	it('every found route commits (pCommitGivenFound === 1, no voids, no pending)', async () => {
		const base: SimScenario = {
			network: { materialized: line(5) },
			workload: { kind: 'payment', queries: 10, amount: { dist: 'constant', params: { value: 5 } }, depth: 5, seed: 200 },
			consensus: {},
		}
		const records = await runConsensusSweepToArray(specFor(base, 1))
		expect(records).toHaveLength(1)
		const m = records[0].metrics
		expect(m.liftCount).toBeGreaterThanOrEqual(1)
		expect(m.commitCount).toBe(m.liftCount)
		expect(m.pCommitGivenFound).toBe(1)
		expect(m.voidCount).toBe(0)
		expect(m.pendingCount).toBe(0)
		// Provenance for a materialised network: baked generator id, capacity labelled 'materialized'.
		expect(records[0].generator).toBe('test')
		expect(records[0].capacity).toBe('materialized')
		expect(records[0].seed).toBe(1)
		expect(m.queryCount).toBe(10)
		// End-to-end lock on creditHeldMs: a cooperative commit settles and releases, so the per-lift credit-held
		// span populates on the real trace. Guards against a future engine change that stops emitting
		// `resources-released` and silently zeroes the metric (the hand-trace unit tests cannot catch that).
		// Re-homed here from the deleted principle-3 sweep, which was the fast entity's old carrier of this lock.
		expect(m.creditHeldMsPerLift.count).toBeGreaterThan(0)
		// End-to-end lock on the Records aggregates through the live booker chain (bookCommittedLift → bookingReport →
		// analyzeLift → summarizeConsensusMetrics), which the isolated unit tests exercise only with fabricated reports.
		// Every cooperative commit books all of its tallies, so the run records a positive total with zero pends — and
		// crucially zero `pendingProtocolFailureTotal`, the bug-surface red flag part 2 will drive non-zero and back.
		expect(m.recordedTotal).toBeGreaterThan(0)
		expect(m.pendingTotal).toBe(0)
		expect(m.pendingProtocolFailureTotal).toBe(0)
		expect(m.pendingBothAbsentTotal).toBe(0)
	})
})

describe('consensusConfigFor — deadbeats fold into silentAfterPromiseFor but NOT nonCooperating', () => {
	it('a deadbeatFraction scenario marks the deadbeat set silent-after-promise yet keeps it out of nonCooperating', () => {
		const network = line(10)
		const base: SimScenario = {
			network: { materialized: network },
			workload: { kind: 'payment', queries: 1, amount: { dist: 'constant', params: { value: 5 } }, depth: 10, seed: 1 },
			consensus: { deadbeatFraction: 0.3 },
		}
		const config = consensusConfigFor(base, network, 0)
		const compiled = compileConsensusConditions(network, base.consensus!, (base.consensusSeed ?? 0) + 0)
		expect(compiled.deadbeats.size).toBe(3)
		// Every deadbeat reads silent-after-promise (it is mechanically offline for the commit phase)…
		for (const id of compiled.deadbeats) {
			expect(config.silentAfterPromiseFor?.(id)).toBe(true)
		}
		// …yet the separately-derived nonCooperating (nonRelayers + silent, NOT deadbeats) excludes every one of them,
		// so a deadbeat stays IN the cooperating-completion denominator (it is expected to return).
		const nonCooperating = new Set<number>([...compiled.nonRelayers, ...compiled.silent])
		for (const id of compiled.deadbeats) {
			expect(nonCooperating.has(id)).toBe(false)
		}
	})
})

describe('runConsensusSweep — committed lifts deplete capacity for the next query (store → discovery projection)', () => {
	// The load-bearing claim of the persistent-nodes work: a committed lift books the shared tally store and the
	// NEXT query's discovery sees the changed capacity (via `bookCommittedLift` → `store.project` →
	// `updateLinkTerms`). Proven end-to-end on the smallest network that depletes — a single asymmetric tally so
	// the outcome turns entirely on whether depletion reaches discovery, with no reliance on route-choice luck.
	it('a committed lift\'s depletion is projected into discovery, so a later query over the same tally is refused', async () => {
		// One tally, stock 0 / foil 1, zeroed, with room ONLY toward the stock: cap(1→0) = stockLimit − b = 5,
		// cap(0→1) = b + foilLimit = 0. So a 0→1 query never routes at b = 0, and a 1→0 lift of 3 is the only
		// move; it raises b to 3 (cap(1→0) → 2, cap(0→1) → 3) and projects that back into the link terms.
		const asymLine2: Network = {
			entityCount: 2,
			tallies: [{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 5, foilCreditLimit: 0 }],
			meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION },
		}
		const workload = { kind: 'payment' as const, queries: 8, amount: { dist: 'constant' as const, params: { value: 3 } }, depth: 4, seed: 200 }
		const base: SimScenario = { network: { materialized: asymLine2 }, workload, consensus: {} }
		// runSeed 2 draws the sequence 0→1,0→1,1→0,1→0,1→0,0→1,0→1,0→1 (re-derived in-test from the same
		// workload stream the runner uses). Walked in order against the projected capacity:
		//   q1,q2 (0→1): cap(0→1) = 0 → no route, no lift.
		//   q3   (1→0): cap(1→0) = 5 ≥ 3 → COMMIT; b → 3, projected: cap(1→0) → 2, cap(0→1) → 3.
		//   q4,q5 (1→0): cap(1→0) = 2 < 3 → no route — THIS is the depletion the projection carries forward.
		//   q6   (0→1): cap(0→1) = 3 ≥ 3 → COMMIT (the first lift's booking opened the reverse); b → 0.
		//   q7,q8 (0→1): cap(0→1) = 0 again → no route.
		// So exactly 2 lifts commit. Were depletion NOT projected into discovery, all three 1→0 queries (q3–q5)
		// would each see the pristine cap 5 and commit (3 commits), and q6 would see the pristine cap 0 and not —
		// a different, wrong count. commitCount === 2 is the discriminator.
		const drawn = drawPaymentQueries(workload, 2, new SeededRandom(workload.seed + 2))
		expect(drawn.filter((q) => q.to === 0).length).toBe(3) // three 1→0 queries are offered…
		const spec: SimSweepSpec = { base, vary: [{ path: 'workload.depth', values: [4] }], seeds: [2] }
		const m = (await runConsensusSweepToArray(spec))[0].metrics
		expect(m.queryCount).toBe(8)
		expect(m.liftCount).toBe(2) // …but only two queries ever route once depletion is projected forward
		expect(m.commitCount).toBe(2) // q4/q5 are refused for lack of capacity — the projection worked
		expect(m.voidCount).toBe(0)
		expect(m.pendingCount).toBe(0)
	})
})

describe('runConsensusSweep — the fast entity refuses bad-actor and voter-nomination sweeps', () => {
	// `runOne` gates every scenario through `resolveEntity()` (the fast entity) before building a network, so a
	// sweep that needs a capability the fast entity does not declare throws the capability refusal — naming the
	// entity, the missing capability and the knob — rather than silently producing a wrong answer. These sweeps
	// (and their detailed metric aggregation) run on the real entity in the sibling block below.
	const sweep = (consensus: SimScenario['consensus']): SimSweepSpec => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus,
			consensusSeed: 0,
		}
		return specFor(base, 1)
	}

	it('refuses a refuser sweep (bad-actors), naming fast + the knob', async () => {
		await expect(runConsensusSweepToArray(sweep({ refuserFraction: 1 / 6 }))).rejects.toThrow(/fast.*bad-actors/s)
		await expect(runConsensusSweepToArray(sweep({ refuserFraction: 1 / 6 }))).rejects.toThrow(/consensus\.refuserFraction/)
	})

	it('refuses a non-relayer sweep (bad-actors)', async () => {
		await expect(runConsensusSweepToArray(sweep({ nonRelayerFraction: 1 / 6 }))).rejects.toThrow(/fast.*bad-actors/s)
		await expect(runConsensusSweepToArray(sweep({ nonRelayerFraction: 1 / 6 }))).rejects.toThrow(/consensus\.nonRelayerFraction/)
	})

	it('refuses a stacked-voters sweep (bad-actors)', async () => {
		await expect(runConsensusSweepToArray(sweep({ stackedVoters: 2 }))).rejects.toThrow(/fast.*bad-actors/s)
		await expect(runConsensusSweepToArray(sweep({ stackedVoters: 2 }))).rejects.toThrow(/consensus\.stackedVoters/)
	})

	it('refuses a well-known voter-nomination sweep (voter-nomination)', async () => {
		await expect(runConsensusSweepToArray(sweep({ voterNomination: 'well-known' }))).rejects.toThrow(/fast.*voter-nomination/s)
		await expect(runConsensusSweepToArray(sweep({ voterNomination: 'well-known' }))).rejects.toThrow(/consensus\.voterNomination/)
	})
})

describe('runConsensusSweep — real-entity bad-actor + voter sweeps', () => {
	// The sibling of the fast-entity refusal block above: the fast entity REFUSES these sweeps (the gate pins that),
	// so the detailed-metric aggregation they exercise (`recoveredTotal`, `cooperatingCompletion`, the hostile
	// `voidReasons` breakdowns, the Records totals) runs on the REAL entity here. `registerRealEntity()` makes
	// `resolveEntity('real')` resolve; it is idempotent, so a `beforeAll` per suite is safe across files.
	// Asserts are robust aggregate PROPERTIES, not hand-computed seed-specific counts: the exact refuser / non-relayer
	// id sets come from `compileConsensusConditions`'s seeded partial shuffle and are fragile to pin.
	beforeAll(registerRealEntity)

	/** A one-cell sweep (run seed 1) over a materialised `line(6)` on the REAL entity, with the given consensus knobs. */
	const sweep = (consensus: SimScenario['consensus']): SimSweepSpec => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus,
			consensusSeed: 0,
			entity: 'real',
		}
		return specFor(base, 1)
	}

	it('refuser sweep: a refuser on a taken route signs NP ⇒ a refused-promise void; completion aggregates populate', async () => {
		// Observed at this seed (robustness floors, not pins): refused-promise 8, cooperatingMemberTotal 40,
		// cooperatingCompletion 0.275, recoveredTotal 0 — read live during implement, asserted as properties.
		const m = (await runConsensusSweepToArray(sweep({ refuserFraction: 1 / 6 })))[0].metrics
		expect(m.voidReasons['refused-promise']).toBeGreaterThanOrEqual(1)
		expect(m.cooperatingMemberTotal).toBeGreaterThan(0)
		expect(Number.isFinite(m.cooperatingCompletion)).toBe(true)
		expect(m.cooperatingCompletion).toBeGreaterThanOrEqual(0)
		expect(m.cooperatingCompletion).toBeLessThanOrEqual(1)
		expect(m.recoveredTotal).toBeGreaterThanOrEqual(0)
		expect(Number.isNaN(m.recoveredTotal)).toBe(false)
	})

	it('non-relayer sweep: a stranded cooperating member recovers by pull; the void-reason tally is well-formed', async () => {
		// Observed at this seed: cooperatingMemberTotal 32, cooperatingCompletion 0.625, recoveredTotal 7 (the pull
		// recovery ran), all-commit — read live during implement, asserted as properties.
		const m = (await runConsensusSweepToArray(sweep({ nonRelayerFraction: 1 / 6 })))[0].metrics
		expect(m.cooperatingMemberTotal).toBeGreaterThan(0)
		expect(Number.isFinite(m.cooperatingCompletion)).toBe(true)
		expect(m.cooperatingCompletion).toBeGreaterThanOrEqual(0)
		expect(m.cooperatingCompletion).toBeLessThanOrEqual(1)
		// The pull recovery actually ran — what this case's name promises. A floor (`> 0`), not the pinned 7, so it
		// stays robust to the seeded shuffle while still biting if non-relay recovery ever stops happening.
		expect(m.recoveredTotal).toBeGreaterThan(0)
		// Every VoidReason key present and numeric (the aggregation stays well-formed under the non-relayer injection).
		for (const key of ['refused-promise', 'voted-no-commit', 'stalled', 'expired'] as const) {
			expect(typeof m.voidReasons[key]).toBe('number')
		}
	})

	it('stacked-voter sweep: the discovery-time scorer refuses stacked plans ⇒ planRefusalCount / Share populate', async () => {
		// Observed at this seed: planRefusalCount 12 over queryCount 12 ⇒ share 1 (every plan stapled + refused) —
		// read live during implement, asserted as properties (share === count/queryCount, in (0,1]).
		const m = (await runConsensusSweepToArray(sweep({ stackedVoters: 2 })))[0].metrics
		expect(m.planRefusalCount).toBeGreaterThanOrEqual(1)
		expect(m.planRefusalShare).toBe(m.planRefusalCount / m.queryCount)
		expect(m.planRefusalShare).toBeGreaterThan(0)
		expect(m.planRefusalShare).toBeLessThanOrEqual(1)
	})

	it('non-relayer WITH contact points: a reachable partner always completes (red flag down) and tallies book', async () => {
		// Observed at this seed: pendingProtocolFailureTotal 0 (red flag down), recordedTotal 28 (tallies booked by the
		// real store through the full booker chain) — read live during implement, asserted as properties.
		const m = (await runConsensusSweepToArray(sweep({ nonRelayerFraction: 1 / 6, contactPoints: true })))[0].metrics
		expect(m.pendingProtocolFailureTotal).toBe(0)
		expect(m.recordedTotal).toBeGreaterThan(0)
	})

	it('still refuses a capability even the real entity lacks (the gate keys on the RESOLVED entity, not hard-coded fast)', () => {
		// The real entity declares bad-actors / deadbeat / voter-nomination but NOT `trading` (the long-run balance
		// model, backlog). A trading-needing scenario has no scenario knob yet, so drive the gate directly: a scenario
		// requiring `trading` must still be refused on 'real', proving the gate is not hard-coded to the fast entity.
		// (There is no SimScenario field that maps to `trading`, so this is asserted through the capability module.)
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 1, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus: {},
			entity: 'real',
		}
		expect(() =>
			assertScenarioRunnable(resolveEntity('real'), base, [{ capability: 'trading', knob: 'a long-run trading scenario' }]),
		).toThrow(/real.*trading/s)
	})
})

describe('runConsensusSweep — deadline void (sleeping target, incomplete promise set)', () => {
	it('a lift to a sleeping, cut-off target voids by the reachable voter deadline (voted-no-commit)', async () => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 16, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { sleepingFraction: 1 / 6 },
			conditionsSeed: 0,
			consensus: {},
		}
		const records = await runConsensusSweepToArray(specFor(base, 1))
		const m = records[0].metrics
		// The sleeping node is discoverable (its awake neighbour peer-matches it) but un-pushable (both its links
		// drop), so a lift targeting it never completes its promise set. The originator self-votes via discovery
		// (wired per query in `runConsensusQueries`) and IS reachable, so at its own deadline it votes `NC` on the incomplete set and
		// the lift voids — the behaviour this ticket adds. No lift stays pending: the only pending case left is a
		// dead voter (a voter majority that never hears the record), which the self-voting runner cannot produce.
		expect(m.voidCount).toBeGreaterThanOrEqual(1)
		expect(m.voidReasons['voted-no-commit']).toBeGreaterThanOrEqual(1)
		expect(m.pendingCount).toBe(0) // a reachable voter never leaves an incomplete set pending
		expect(m.voidReasons.stalled).toBe(0)
		// A deadline void is a settled lift, so it contributes a settle-time sample: the settle distribution
		// covers every settled (committed/voided) lift, and here there are no pending lifts to exclude.
		expect(m.timeToSettleMs.count).toBe(m.commitCount + m.voidCount)
		expect(m.commitCount + m.voidCount + m.pendingCount).toBe(m.liftCount)
	})
})

describe('runConsensusSweep — determinism (cooperative)', () => {
	it('replays byte-for-byte: two cooperative runs of the same spec yield identical records', async () => {
		// Circular route + contact points — both in the fast entity's declared scope (no bad actors, a default
		// self-voting originator) — so the whole cooperative wiring, including `cloneConsensus`, replays
		// deterministically. The bad-actor / voter-nomination determinism knobs move to the real entity (9.4).
		const base: SimScenario = {
			network: { materialized: ring(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus: { routeShape: 'circular', contactPoints: true, identitySeed: 7 },
			consensusSeed: 0,
		}
		const a = await runConsensusSweepToArray(specFor(base, 1))
		const b = await runConsensusSweepToArray(specFor(base, 1))
		expect(a).toEqual(b)
	})
})

describe('runConsensusSweep — degenerate network (entityCount < 2)', () => {
	it('emits a single fully-zeroed record (no query, no lift, no throw)', async () => {
		const base: SimScenario = {
			network: { materialized: line(1) }, // one entity, no tally ⇒ no payment pair exists
			workload: { kind: 'payment', queries: 10, amount: { dist: 'constant', params: { value: 5 } }, depth: 4, seed: 200 },
			consensus: {},
		}
		const records = await runConsensusSweepToArray(specFor(base, 1))
		expect(records).toHaveLength(1)
		const m = records[0].metrics
		expect(m.queryCount).toBe(0)
		expect(m.liftCount).toBe(0)
		expect(m.commitCount).toBe(0)
		expect(m.voidCount).toBe(0)
		expect(m.pendingCount).toBe(0)
		expect(m.pCommitGivenFound).toBe(0) // 0/0 guarded to 0, never NaN
		expect(m.timeToSettleMs.count).toBe(0)
		expect(m.messagesPerLift.count).toBe(0)
	})
})

describe('runConsensusSweep — spec validation', () => {
	const base = (): SimScenario => ({
		network: { materialized: line(4) },
		workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 5 } }, depth: 4, seed: 200 },
		conditions: { dropFraction: 0 }, // present so a `conditions.dropFraction` vary path can be set
		consensus: { refuserFraction: 0 }, // 0 does NOT trip the bad-actors gate (threshold is > 0)
	})

	it('rejects an empty seeds array', async () => {
		const spec: SimSweepSpec = { base: base(), vary: [{ path: 'workload.depth', values: [4] }], seeds: [] }
		await expect(runConsensusSweepToArray(spec)).rejects.toThrow(/seeds/)
	})

	it('rejects a vary dimension with no values', async () => {
		const spec: SimSweepSpec = { base: base(), vary: [{ path: 'workload.depth', values: [] }], seeds: [1] }
		await expect(runConsensusSweepToArray(spec)).rejects.toThrow(/non-empty values array/)
	})

	it('rejects a structural vary path on a materialised network', async () => {
		// The widened guard still forbids reaching into the shared-by-reference network (only workload./
		// conditions./consensus.* are cloned one level deep and safe to vary).
		const spec: SimSweepSpec = { base: base(), vary: [{ path: 'network.params.meanDegree', values: [2, 3] }], seeds: [1] }
		await expect(runConsensusSweepToArray(spec)).rejects.toThrow(/must target workload\.\/conditions\.\/consensus\.\* for a materialized network/)
	})

	it('allows a conditions.* vary path on a materialised network (the widening)', async () => {
		// `conditions.dropFraction` is a consensus CSV x-axis — the whole reason the materialised-network guard
		// is widened past `workload.*`. Both cells stay in the fast entity's scope (network-conditions), so this
		// must run, not throw. (The bad-actor x-axis `consensus.refuserFraction` now refuses on the fast entity,
		// so the widening is proven here with a cooperative knob instead.)
		const spec: SimSweepSpec = { base: base(), vary: [{ path: 'conditions.dropFraction', values: [0, 0.5] }], seeds: [1] }
		const records = await runConsensusSweepToArray(spec)
		expect(records).toHaveLength(2) // 2 cells × 1 seed
		expect(records.map((r) => r.params['conditions.dropFraction'])).toEqual([0, 0.5])
	})
})
