/**
 * Behavioural tests for the sequential consensus sweep runner. Each case builds a {@link SimSweepSpec} over a
 * hand-built **materialised** line network (predictable routes), pins the seeds, and asserts on the single
 * run's `ConsensusRunMetrics`. The three failure outcomes — all-commit, one refuser voiding, a sleeping
 * target voiding by deadline — are each driven by a pinned seed whose outcome is verified (and re-derivable):
 * the selected refuser / sleeping node is computed from the same compiler the runner uses, so a reviewer can
 * see exactly which node the seed picks.
 *
 * ── The pinned seeds (how they were chosen) ─────────────────────────────────────────────────────────────
 * - one refuser: `line(6)`, `refuserFraction 1/6` ⇒ exactly one refuser; `consensusSeed 0` + run seed 1
 *   selects entity **3** (an interior node of the line), so every query straddling it voids with
 *   `refused-promise`. Verified in-test via `compileConsensusConditions`.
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
import type { ConsensusSpec, SimScenario, SimSweepSpec } from '../scenario.js'
import { compileConsensusConditions } from './conditions.js'
import { runConsensusSweepToArray } from './consensus-runner.js'
import { drawCircularOrigins, drawPaymentQueries } from './harness.js'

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

describe('runConsensusSweep — one refuser', () => {
	it('a refuser on an interior node voids every lift that routes through it', async () => {
		const consensus: ConsensusSpec = { refuserFraction: 1 / 6, identitySeed: 7 }
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus,
			consensusSeed: 0,
		}
		// Re-derive the refuser the runner will pick (refuserSeed = consensusSeed + runSeed): entity 3, interior.
		const refusers = compileConsensusConditions(line(6), consensus, (base.consensusSeed ?? 0) + 1).refusers
		expect([...refusers]).toEqual([3])

		const records = await runConsensusSweepToArray(specFor(base, 1))
		const m = records[0].metrics
		expect(m.voidCount).toBeGreaterThanOrEqual(1)
		expect(m.voidReasons['refused-promise']).toBeGreaterThanOrEqual(1)
		// Every non-commit here is a refusal — no stalls, no no-commit votes, no expiries.
		expect(m.pendingCount).toBe(0)
		expect(m.voidReasons.stalled).toBe(0)
		expect(m.voidReasons['voted-no-commit']).toBe(0)
		expect(m.voidReasons.expired).toBe(0)
		expect(m.commitCount + m.voidCount + m.pendingCount).toBe(m.liftCount)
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

describe('runConsensusSweep — principle 3 completion curve (linear route)', () => {
	// The single non-relayer the 1/6 cell selects on `line(6)` is node 3 (interior): with refuserFraction
	// unset the nonRelayer draw is the first to consume the stream, so it lands on the same node the refuser
	// test's node-3 draw does (consensusSeed 0 + runSeed 1). Re-derived in-test so the pinned seed is visible.
	const nonRelayerConsensus = (contactPoints: boolean): ConsensusSpec => ({ nonRelayerFraction: 1 / 6, contactPoints, identitySeed: 7 })

	it('with contact points, cooperating completion holds at 1.0 while ≤ 1 node is a non-relayer', async () => {
		const consensus = nonRelayerConsensus(true)
		// workload.seed 1: its 12 queries straddle node 3 (so recovery is exercised) but never originate AT
		// node 3 — a non-relayer that is itself the sole-voter originator serves no pull, so a lift it starts
		// would strand its own members and is outside the principle-3 "pull routes around an interior node"
		// claim. Pinned + re-derivable; see the determinism test for the knobs' byte-stability.
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 1 },
			consensus,
			consensusSeed: 0,
		}
		const nonRelayers = compileConsensusConditions(line(6), consensus, (base.consensusSeed ?? 0) + 1).nonRelayers
		expect([...nonRelayers]).toEqual([3]) // interior node, re-derived from the pinned seed

		// Sweep the non-relayer fraction over {0, 1/6} — both cells select ≤ 1 non-relayer. With a published
		// contact point, every member an interior non-relayer strands pulls the settled record from the
		// originator's contact point and commits, so completion stays pinned at 1.0 across the curve.
		const spec: SimSweepSpec = { base, vary: [{ path: 'consensus.nonRelayerFraction', values: [0, 1 / 6] }], seeds: [1] }
		const records = await runConsensusSweepToArray(spec)
		expect(records).toHaveLength(2)
		for (const r of records) {
			expect(r.metrics.cooperatingCompletion).toBe(1)
		}
		// Completion holding at 1.0 WITH a non-relayer present is itself the proof recovery happened: without
		// it the stranded members would never commit. `recoveredTotal` now counts the settled lifts whose
		// protocol recovery loop ran (a `record-pulled` / `recovery-tick` fired), re-homed from the deleted
		// manual-pull counter onto the loop's own trace events (tallysim-timeout-harness-metrics). The
		// no-non-relayer cell commits cleanly so the loop never runs (0); the 1/6 cell strands node 3's members,
		// whose loop runs and heals them, so its total is positive — the honest count of lifts that needed
		// recovery. (That value went stale in the committed experiment CSVs; tallysim-timeout-scenarios
		// regenerates and validates them.)
		expect(records[0].metrics.recoveredTotal).toBe(0) // nonRelayerFraction 0 ⇒ clean commits, the loop never runs
		expect(records[1].metrics.recoveredTotal).toBeGreaterThan(0) // the loop ran to heal the members node 3 strands
		// End-to-end lock on creditHeldMs: a committing sweep settles and releases, so the per-lift credit-held
		// span populates on the real trace. Guards against a future engine change that stops emitting
		// `resources-released` silently zeroing the metric (the hand-trace unit tests alone cannot catch that).
		expect(records[0].metrics.creditHeldMsPerLift.count).toBeGreaterThan(0)
	})

	it('without contact points, a straight line shows the completion cliff (the documented gap)', async () => {
		const consensus = nonRelayerConsensus(false)
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 1 },
			consensus,
			consensusSeed: 0,
		}
		expect([...compileConsensusConditions(line(6), consensus, 1).nonRelayers]).toEqual([3])

		const records = await runConsensusSweepToArray(specFor(base, 1))
		const m = records[0].metrics
		// The expected gap (not a failure): members beyond the interior non-relayer have no pull path to the
		// evidence on a straight line, so they stay pending and completion falls below 1.0 — this is the real
		// success differentiator between the two scenarios now.
		expect(m.cooperatingCompletion).toBeLessThan(1)
		expect(m.cooperatingCompletion).toBeGreaterThan(0) // lifts not straddling node 3 still fully complete
		// `recoveredTotal` counts settled lifts whose recovery loop RAN, not lifts it healed: a straddling lift
		// still fires the loop (its stranded members tick/pull), it just cannot reach the evidence with no
		// contact point. So the total is positive here too — completion (above), not recoveredTotal, is what
		// separates the healed case from this one.
		expect(m.recoveredTotal).toBeGreaterThan(0) // the loop ran on the straddling lifts, though it could not heal them
	})
})

describe('runConsensusSweep — circular route (no completion cliff around a non-relayer)', () => {
	// A ring routes around an interior non-relayer by pushing BOTH ways from the origin, so completion holds at
	// 1.0 even with NO contact points — the hard case a straight line cannot do (voter-harness.test § record
	// availability). The seeds are tuned so the single non-relayer the 1/RING cell selects is NEVER a drawn
	// origin: a non-relayer that is itself the sole-voter originator serves no pushes/pulls and would strand its
	// own ring, which is outside the "a ring routes around an INTERIOR non-relayer" claim. The disjointness is
	// re-derived in-test (below) so the pinned seed is visible, mirroring the linear curve's node-3 re-derivation.
	const RING = 6
	const RUN_SEED = 1

	it('a ring commits every cooperating member with no contact points while ≤ 1 node is a non-relayer', async () => {
		const consensus: ConsensusSpec = { routeShape: 'circular', nonRelayerFraction: 1 / RING, contactPoints: false, identitySeed: 7 }
		const base: SimScenario = {
			network: { materialized: ring(RING) },
			// workload.seed 20: its 12 drawn origins are {1,2,4,5} — node 3 (the sole non-relayer the 1/RING cell
			// selects at consensusSeed 0 + runSeed 1) is never an origin, so every lift strands it as an interior
			// node the ring routes around. Pinned + re-derived below; adjust the seed if the compiler's pick moves.
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: RING, seed: 20 },
			consensus,
			consensusSeed: 0,
		}
		// Re-derive the pinned disjointness: the non-relayer the 1/RING cell selects must not be a drawn origin.
		const nonRelayers = compileConsensusConditions(ring(RING), consensus, (base.consensusSeed ?? 0) + RUN_SEED).nonRelayers
		const origins = new Set(drawCircularOrigins(base.workload, RING, new SeededRandom(base.workload.seed + RUN_SEED)).map((q) => q.from))
		for (const nr of nonRelayers) {
			expect(origins.has(nr)).toBe(false) // the non-relayer is never a sole-voter originator in this workload
		}

		// Sweep the non-relayer fraction over {0, 1/RING}: both cells keep completion at 1.0 — at 0 trivially, at
		// 1/RING because the ring's two-way push reaches every cooperating member without crossing the non-relayer.
		const spec: SimSweepSpec = { base, vary: [{ path: 'consensus.nonRelayerFraction', values: [0, 1 / RING] }], seeds: [RUN_SEED] }
		const records = await runConsensusSweepToArray(spec)
		expect(records).toHaveLength(2)
		for (const r of records) {
			expect(r.metrics.liftCount).toBeGreaterThanOrEqual(1) // circular origins all lie on the ring ⇒ real lifts
			expect(r.metrics.cooperatingCompletion).toBe(1) // no cliff — the ring routed around the non-relayer
		}
		expect(records[1].metrics.recoveredTotal).toBe(0) // the two-way push delivered directly; nobody needed a pull
	})
})

describe('runConsensusSweep — stacked voter sets are refused at discovery', () => {
	it('every line route is stapled with obscure referees, dropped by the scorer ⇒ refusals, no lifts', async () => {
		// `stackedVoters: 2` staples two obscure (non-well-known) referees onto every plan EVERY node folds into
		// (the originator always processes its own plan, so even a single-hop route is stapled); every route is
		// thus stacked and the counting scorer drops it (returns -Infinity, which the originator filters out) —
		// leaving no plan to lift. Each drop is counted.
		const base: SimScenario = {
			network: { materialized: line(5) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 5, seed: 200 },
			consensus: { stackedVoters: 2, identitySeed: 7 },
			consensusSeed: 0,
		}
		const records = await runConsensusSweepToArray(specFor(base, 1))
		const m = records[0].metrics
		expect(m.planRefusalCount).toBeGreaterThan(0) // the scorer dropped stacked plans
		expect(m.planRefusalShare).toBeGreaterThan(0)
		expect(m.liftCount).toBe(0) // every route's only plan was refused ⇒ no lift ever formed
		expect(m.commitCount).toBe(0)
	})
})

describe('runConsensusSweep — determinism', () => {
	it('replays byte-for-byte: two runs of the same spec yield identical records', async () => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus: { refuserFraction: 1 / 6, identitySeed: 7 },
			consensusSeed: 0,
		}
		const a = await runConsensusSweepToArray(specFor(base, 1))
		const b = await runConsensusSweepToArray(specFor(base, 1))
		expect(a).toEqual(b)
	})

	it('replays byte-for-byte with the voter-model knobs set (contact points + non-relayer + silent)', async () => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus: { nonRelayerFraction: 1 / 6, silentAfterPromiseFraction: 1 / 6, contactPoints: true, identitySeed: 7 },
			consensusSeed: 0,
		}
		const a = await runConsensusSweepToArray(specFor(base, 1))
		const b = await runConsensusSweepToArray(specFor(base, 1))
		expect(a).toEqual(b)
	})

	it('replays byte-for-byte with circular route + well-known nomination + stacked voters + a raised threshold', async () => {
		// Exercises every voter-model knob at once — including `cloneConsensus`'s deep-clone of `consensusMethod`
		// and the circular dummy-discovery-to-self (whose empty plans make nomination/stacked no-ops here). The
		// point is byte-stability of the whole wiring, not the behaviour of any one knob.
		const base: SimScenario = {
			network: { materialized: ring(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			consensus: {
				routeShape: 'circular',
				voterNomination: 'well-known',
				wellKnownFraction: 0.3,
				stackedVoters: 2,
				consensusMethod: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 },
				identitySeed: 7,
			},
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
		consensus: { refuserFraction: 0 },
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

	it('allows a consensus.* vary path on a materialised network (the widening)', async () => {
		// `consensus.refuserFraction` / `conditions.dropFraction` are the consensus CSV x-axis — the whole
		// reason the materialised-network guard is widened past `workload.*`. This must run, not throw.
		const spec: SimSweepSpec = { base: base(), vary: [{ path: 'consensus.refuserFraction', values: [0, 0.5] }], seeds: [1] }
		const records = await runConsensusSweepToArray(spec)
		expect(records).toHaveLength(2) // 2 cells × 1 seed
		expect(records.map((r) => r.params['consensus.refuserFraction'])).toEqual([0, 0.5])
	})
})
