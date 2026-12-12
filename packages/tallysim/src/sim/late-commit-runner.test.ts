/**
 * Behavioural tests for the sequential late-commit sweep runner. Each case builds a {@link SimSweepSpec} over a
 * hand-built **materialised line** network (predictable, strictly increasing-position routes), pins the seeds,
 * and asserts on the single run's `LateCommitRunMetrics` / raw `timings`.
 *
 * ── The load-bearing anchor: position direction on the clean latency sweep ──────────────────────────────────
 * The runner maps `routeMemberKeys[i] = route[i]` and assumes position 0 is the deciding self-voting originator
 * (`route[0]`), with the commit proof walking one hop per delivery toward `route[last]` — so seat `i`'s delay is
 * `≈ i · deliveryBound`. That direction is the one thing a wrong mapping would silently invert, so the clean
 * constant-latency case pins it empirically: at the strict formal floor `step = deliveryBound + 1` NO seat is
 * late (`atFloor.* === 0`), while at the sub-floor `step = deliveryBound` every *waiting* seat (position ≥ 1) is
 * late and the decider (position 0, delay 0) never is. Were the mapping reversed, `atFloor` would light up at
 * position 0 instead. Verified live during implement: `deliveryBound = 100`, per-hop delay exactly 100,
 * `atFloor.lateParticipantFraction = 0`, `subFloor.lateLiftFraction = 1`.
 */

import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { SimScenario, SimSweepSpec } from '../scenario.js'
import {
	DEADLINE_STEP_MULTIPLES,
	REFERENCE_STEP_MULTIPLES,
	percentileNearestRank,
	runLateCommitSweepToArray,
} from './late-commit-runner.js'
import { registerRealEntity } from './register-real.js'

/** A line `0 - 1 - … - (n-1)`, one tally per consecutive pair, with finite symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** Wrap a base scenario in a one-cell sweep at one run seed (a trivial 1-value `workload.depth` vary). */
function specFor(base: SimScenario, seed: number): SimSweepSpec {
	return { base, vary: [{ path: 'workload.depth', values: [base.workload.depth] }], seeds: [seed] }
}

/** The constant per-link latency the clean-anchor cases use; `deliveryBound` is exactly this value. */
const LATENCY = 100

describe('runLateCommitSweep — the clean latency anchor pins position direction', () => {
	const base: SimScenario = {
		network: { materialized: line(6) },
		workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
		conditions: { latency: { kind: 'constant', value: LATENCY } },
		conditionsSeed: 0,
		consensus: { voterNomination: 'self' },
		consensusSeed: 0,
	}

	it('deliveryBound is the constant latency, and a clean network commits every attempted lift', async () => {
		const records = await runLateCommitSweepToArray(specFor(base, 1))
		expect(records).toHaveLength(1)
		const m = records[0].metrics
		expect(m.deliveryBound).toBe(LATENCY) // constant latency ⇒ exactly that value (the only committed path)
		expect(m.attemptedLiftCount).toBeGreaterThanOrEqual(1)
		// A reliable network (no drops/sleeping/bad actors) commits every route it finds — so the committed count
		// equals the attempted count and there is no dark seat anywhere.
		expect(m.committedLiftCount).toBe(m.attemptedLiftCount)
		expect(m.darkParticipantFraction).toBe(0)
		expect(m.darkLiftFraction).toBe(0)
		// Provenance for a materialised network: baked generator id, capacity labelled 'materialized'.
		expect(records[0].generator).toBe('test')
		expect(records[0].capacity).toBe('materialized')
		expect(records[0].seed).toBe(1)
		expect(m.queryCount).toBe(12)
	})

	it('above the floor (step = deliveryBound + 1) NO seat is late; the decider is never late', async () => {
		const m = (await runLateCommitSweepToArray(specFor(base, 1)))[0].metrics
		// THE direction lock: one tick above the per-hop bound, seat i's delay (i·100) is strictly below its
		// deadline (i·101), so nothing is late. A reversed mapping would show lateness at position 0 here.
		expect(m.atFloor.step).toBe(LATENCY + 1)
		expect(m.atFloor.lateLiftFraction).toBe(0)
		expect(m.atFloor.lateParticipantFraction).toBe(0)
		// The formal floor is the bySetting row right after the DEADLINE_STEP_MULTIPLES block (the reference grid is
		// appended AFTER it, so it is no longer the last row); every position's late count is 0.
		const atFloorRow = m.bySetting[DEADLINE_STEP_MULTIPLES.length]
		expect(atFloorRow.setting.step).toBe(LATENCY + 1)
		for (const pos of atFloorRow.lateByPosition) {
			expect(pos.late).toBe(0)
		}
	})

	it('at the floor (step = deliveryBound) every waiting seat is late, the decider (position 0) is not', async () => {
		const m = (await runLateCommitSweepToArray(specFor(base, 1)))[0].metrics
		expect(m.subFloor.step).toBe(LATENCY)
		// Every committed lift has ≥ 1 waiting seat (a line route is ≥ 2 participants), so each commits late here.
		expect(m.subFloor.lateLiftFraction).toBe(1)
		// The sub-floor row is bySetting index 1 (the 1.0 multiple). Position 0 (the decider, delay 0) never late;
		// every position ≥ 1 (a genuine hop, delay = position·100 ≥ deadline position·100) entirely late.
		const subFloorIndex = DEADLINE_STEP_MULTIPLES.indexOf(1.0)
		const subFloorRow = m.bySetting[subFloorIndex]
		expect(subFloorRow.setting.step).toBe(LATENCY)
		for (const pos of subFloorRow.lateByPosition) {
			if (pos.position === 0) {
				expect(pos.late).toBe(0)
			} else {
				expect(pos.late).toBe(pos.total) // every waiting seat at this position is late
			}
		}
	})

	it('carries one raw timing per attempted lift, each hop delayed by exactly deliveryBound from the decider', async () => {
		const record = (await runLateCommitSweepToArray(specFor(base, 1)))[0]
		expect(record.timings).toHaveLength(record.metrics.attemptedLiftCount)
		for (const timing of record.timings) {
			expect(timing.committed).toBe(true)
			expect(timing.decisionMs).not.toBeNull()
			const decisionMs = timing.decisionMs as number
			for (const seat of timing.perParticipant) {
				expect(seat.recvMs).not.toBeNull() // no dark seats on a reliable network
				// The commit proof walks one hop per delivery from the decider: seat i's delay is exactly i·latency.
				expect((seat.recvMs as number) - decisionMs).toBe(seat.position * LATENCY)
			}
		}
	})
})

describe('runLateCommitSweep — determinism', () => {
	it('replays byte-for-byte: two runs of the same spec yield identical records', async () => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY } },
			conditionsSeed: 0,
			consensus: { voterNomination: 'self' },
			consensusSeed: 0,
		}
		const a = await runLateCommitSweepToArray(specFor(base, 1))
		const b = await runLateCommitSweepToArray(specFor(base, 1))
		expect(a).toEqual(b)
	})
})

describe('runLateCommitSweep — circular routes are out of scope', () => {
	it('refuses a circular routeShape (position is ambiguous when the origin sits at both ends)', async () => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY } },
			consensus: { routeShape: 'circular' },
		}
		await expect(runLateCommitSweepToArray(specFor(base, 1))).rejects.toThrow(/circular/)
	})
})

describe('runLateCommitSweep — the fast entity refuses a dark-party (bad-actors) sweep', () => {
	it('refuses a nonRelayerFraction sweep, naming fast + the capability', async () => {
		// `nonRelayerFraction` is a `bad-actors` knob the fast entity does not declare; a dark-party spec MUST set
		// `entity: "real"`. The gate throws up front rather than silently producing a wrong answer.
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 6, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY } },
			consensus: { nonRelayerFraction: 1 / 6 },
			consensusSeed: 0,
		}
		await expect(runLateCommitSweepToArray(specFor(base, 1))).rejects.toThrow(/fast.*bad-actors/s)
		await expect(runLateCommitSweepToArray(specFor(base, 1))).rejects.toThrow(/consensus\.nonRelayerFraction/)
	})
})

describe('runLateCommitSweep — real-entity dark parties (interior non-relayer strands downstream seats)', () => {
	// The dark-party mechanism: a `bad-actors` knob, so it MUST run on the real entity (the fast entity refuses it,
	// pinned above). A non-relayer on a line route drops every commit-phase record it forwards, so the seats BEHIND
	// it never receive the commit — they go dark. With contact points, a stranded seat can PULL the settled record
	// from a reachable record-holder, so it arrives (late), not never (dark). Asserted as robust properties, not
	// seed-pinned counts (the non-relayer id set comes from a seeded shuffle and is fragile to pin).
	beforeAll(registerRealEntity)

	const darkSpec = (consensus: SimScenario['consensus']): SimSweepSpec => {
		const base: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY } },
			conditionsSeed: 0,
			consensus,
			consensusSeed: 0,
			entity: 'real',
		}
		return specFor(base, 1)
	}

	it('an interior non-relayer leaves downstream seats dark when there are no contact points', async () => {
		const m = (await runLateCommitSweepToArray(darkSpec({ nonRelayerFraction: 1 / 6, voterNomination: 'self' })))[0].metrics
		// At least one committed lift whose commit proof could not reach a downstream seat ⇒ a dark participant.
		expect(m.committedLiftCount).toBeGreaterThanOrEqual(1)
		expect(m.darkParticipantFraction).toBeGreaterThan(0)
		// Darkness is a delivery fact, independent of the deadline schedule: the same dark fraction holds at the
		// formal floor as below it (only the LATE rate moves with `step`).
		expect(m.darkLiftFraction).toBeGreaterThan(0)
	})

	it('contact points convert most dark seats into (merely late) ones: a stranded seat pulls the record', async () => {
		const withoutContact = (
			await runLateCommitSweepToArray(darkSpec({ nonRelayerFraction: 1 / 6, voterNomination: 'self' }))
		)[0].metrics
		const withContact = (
			await runLateCommitSweepToArray(darkSpec({ nonRelayerFraction: 1 / 6, voterNomination: 'self', contactPoints: true }))
		)[0].metrics
		expect(withContact.committedLiftCount).toBeGreaterThanOrEqual(1)
		// With a contact point every record-holder is reachable, so a seat the forward push missed can PULL the
		// settled record instead of staying dark — the pulled arrival shows up as lateness, not as a dark seat.
		// Darkness therefore drops sharply (though a residual can remain where even the pull path is cut), and the
		// converted seats re-appear as lateness at/above the sub-floor. A strict reduction, not full elimination.
		expect(withContact.darkParticipantFraction).toBeLessThan(withoutContact.darkParticipantFraction)
	})
})

describe('percentileNearestRank (the reference-latency percentile helper)', () => {
	it('is nearest-rank with no interpolation (the worked example)', () => {
		const values = [10, 20, 30, 40]
		expect(percentileNearestRank(values, 0.5)).toBe(20) // ceil(2)-1 = 1 → sorted[1]
		expect(percentileNearestRank(values, 0.95)).toBe(40) // ceil(3.8)-1 = 3 → sorted[3]
		expect(percentileNearestRank(values, 1)).toBe(40) // p = 1 is the maximum
	})

	it('does NOT average the middle two on an even population (nearest-rank, not linear)', () => {
		expect(percentileNearestRank([10, 20, 30, 40], 0.5)).toBe(20) // not 25
	})

	it('handles an odd population', () => {
		expect(percentileNearestRank([5, 15, 25], 0.5)).toBe(15) // ceil(1.5)-1 = 1 → sorted[1]
		expect(percentileNearestRank([5, 15, 25], 0.95)).toBe(25)
	})

	it('sorts before selecting (input order does not matter)', () => {
		expect(percentileNearestRank([40, 10, 30, 20], 0.5)).toBe(20)
	})

	it('returns the one value for every p when n = 1 (median = p95 = max)', () => {
		expect(percentileNearestRank([42], 0.5)).toBe(42)
		expect(percentileNearestRank([42], 0.95)).toBe(42)
		expect(percentileNearestRank([42], 1)).toBe(42)
	})

	it('returns 0 for an empty population (guarded, never NaN)', () => {
		expect(percentileNearestRank([], 0.5)).toBe(0)
		expect(percentileNearestRank([], 0.95)).toBe(0)
		expect(percentileNearestRank([], 1)).toBe(0)
	})
})

describe('runLateCommitSweep — reference latencies and the reference deadline grid', () => {
	const constantBase: SimScenario = {
		network: { materialized: line(6) },
		workload: { kind: 'payment', queries: 12, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
		conditions: { latency: { kind: 'constant', value: LATENCY } },
		conditionsSeed: 0,
		consensus: { voterNomination: 'self' },
		consensusSeed: 0,
	}

	it('a constant latency makes all three references coincide at that value (max === deliveryBound)', async () => {
		const m = (await runLateCommitSweepToArray(specFor(constantBase, 1)))[0].metrics
		expect(m.references).toEqual({ max: LATENCY, median: LATENCY, p95: LATENCY })
		expect(m.references.max).toBe(m.deliveryBound) // max view IS the classic deliveryBound
	})

	it('builds one referenceGrid row per (reference × multiple), step = multiple · referenceMs', async () => {
		const m = (await runLateCommitSweepToArray(specFor(constantBase, 1)))[0].metrics
		// Two references (median, p95) × the multiples, median block first, multiples ascending.
		expect(m.referenceGrid).toHaveLength(2 * REFERENCE_STEP_MULTIPLES.length)
		const medianRows = m.referenceGrid.filter((r) => r.reference === 'median')
		const p95Rows = m.referenceGrid.filter((r) => r.reference === 'p95')
		expect(medianRows.map((r) => r.multiple)).toEqual([...REFERENCE_STEP_MULTIPLES])
		expect(p95Rows.map((r) => r.multiple)).toEqual([...REFERENCE_STEP_MULTIPLES])
		// The median block comes first (fixed row order), then p95.
		expect(m.referenceGrid.slice(0, REFERENCE_STEP_MULTIPLES.length).every((r) => r.reference === 'median')).toBe(true)
		for (const row of m.referenceGrid) {
			expect(row.step).toBe(row.multiple * row.referenceMs)
			expect(row.referenceMs).toBe(LATENCY) // constant latency ⇒ every reference is the latency
		}
	})

	it('a hand-built spread is late at multiple 1 (strict same-tick) and on-time at a larger multiple', async () => {
		// On a clean constant-latency line, seat i's delay is exactly i·latency and the median reference is the
		// latency. So at multiple 1 the deadline (i·latency) exactly meets the delay — strict `>=` ⇒ every waiting
		// seat late; at multiple 1.5 the deadline (1.5·i·latency) strictly exceeds it ⇒ nobody late.
		const m = (await runLateCommitSweepToArray(specFor(constantBase, 1)))[0].metrics
		const atMultiple = (reference: 'median' | 'p95', multiple: number) =>
			m.referenceGrid.find((r) => r.reference === reference && r.multiple === multiple)
		expect(atMultiple('median', 1)?.lateLiftFraction).toBe(1) // every committed lift has a waiting seat → late
		expect(atMultiple('median', 1.5)?.lateLiftFraction).toBe(0) // one-and-a-half hops of slack → nobody late
		expect(atMultiple('p95', 1.5)?.lateLiftFraction).toBe(0)
	})

	it('a heavy-tail (late-node) spread pulls p95 above the median, with max at the late latency', async () => {
		// A late node's incident links carry lateLatencyMs; the base links stay at the constant latency. With one
		// late entity out of six on a line, at most two of five links are slow, so the median stays at the base
		// latency while p95 (and max) ride up to the late latency — the heavy tail the reference grid exists to show.
		const LATE = 1000
		const spreadBase: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 6, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY }, lateFraction: 1 / 6, lateLatencyMs: LATE },
			conditionsSeed: 0,
			consensus: { voterNomination: 'self' },
			consensusSeed: 0,
		}
		const m = (await runLateCommitSweepToArray(specFor(spreadBase, 1)))[0].metrics
		expect(m.references.median).toBe(LATENCY) // ≤ 2 of 5 links slow ⇒ the median stays at the base latency
		expect(m.references.p95).toBe(LATE) // the slow tail lifts p95 to the late latency
		expect(m.references.max).toBe(LATE)
		expect(m.references.p95).toBeGreaterThan(m.references.median)
	})

	it('dropped links are EXCLUDED from the reference population (not counted as latency 0)', async () => {
		// A line(6) has 5 links; dropFraction 0.8 ⇒ round(4.0) = 4 dropped, exactly one left at the base latency.
		// A dropped link never delivers, so it has no observable delay and is excluded. Were it instead counted as
		// 0 (a latency it does not have), the population would be [0,0,0,0,100] and the median would collapse to 0;
		// excluding the drops leaves [100], so every reference stays at the base latency. This pins the exclusion.
		const droppedBase: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 6, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY }, dropFraction: 0.8 },
			conditionsSeed: 0,
			consensus: { voterNomination: 'self' },
			consensusSeed: 0,
		}
		const m = (await runLateCommitSweepToArray(specFor(droppedBase, 1)))[0].metrics
		expect(m.references).toEqual({ max: LATENCY, median: LATENCY, p95: LATENCY })
	})

	it('every link dropped ⇒ an empty population ⇒ all references 0, every step collapses to 0 (guarded, no NaN)', async () => {
		// dropFraction 1 drops all 5 links ⇒ no delivering link ⇒ the empty-population guard returns 0 for every
		// reference (never NaN), and the reference grid's every `step = multiple · 0` is 0 — the degenerate cell the
		// committed specs never hit, kept from crashing.
		const allDropped: SimScenario = {
			network: { materialized: line(6) },
			workload: { kind: 'payment', queries: 6, amount: { dist: 'constant', params: { value: 5 } }, depth: 6, seed: 200 },
			conditions: { latency: { kind: 'constant', value: LATENCY }, dropFraction: 1 },
			conditionsSeed: 0,
			consensus: { voterNomination: 'self' },
			consensusSeed: 0,
		}
		const m = (await runLateCommitSweepToArray(specFor(allDropped, 1)))[0].metrics
		expect(m.references).toEqual({ max: 0, median: 0, p95: 0 })
		expect(m.deliveryBound).toBe(0)
		for (const row of m.referenceGrid) {
			expect(row.referenceMs).toBe(0)
			expect(row.step).toBe(0)
			expect(Number.isNaN(row.step)).toBe(false)
		}
	})
})
