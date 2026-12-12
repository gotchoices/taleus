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
import { DEADLINE_STEP_MULTIPLES, runLateCommitSweepToArray } from './late-commit-runner.js'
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
		// The formal floor is the last bySetting row; every position's late count is 0.
		const atFloorRow = m.bySetting[m.bySetting.length - 1]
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
