/**
 * Tests for the period-stepped trading driver (`trading-run.ts`): determinism (byte-identical records, the
 * trading-seed sensitivity, the run-seed fold across every stream), the earn/budget/save arithmetic, the
 * repeat (direct, no-discovery) vs one-off (discovered) split, settle-outside vs failed classification,
 * capacity feeding forward period to period through the persistent store, fast↔real agreement on a tiny
 * cooperative economy, and the degenerate guards (one entity, zero economy, the three eager throws).
 */

import type { TraceEvent, TraceSink } from 'tallynet'
import type { Population, Profile, ProfileProperties, Range } from '../population/model.js'
import type { NetworkSource, SimScenario, TradingSpec } from '../scenario.js'
import { materializeProfiledNetwork } from '../workload.js'
import { compileConsensusConditions } from './conditions.js'
import { registerRealEntity } from './register-real.js'
import { runTradingRun } from './trading-run.js'
import type { TradingPeriodRecord } from './trading-metrics.js'

type PopSource = Extract<NetworkSource, { population: Population }>

/** A fixed (single-value) range. */
const fixed = (v: number): Range => ({ min: v, max: v })

/** Symmetric ample credit, both ways (sidesteps stock/foil orientation in capacity assertions). */
const CREDIT: ProfileProperties = { creditGiven: fixed(100), creditTaken: fixed(100) }

/** A steady worker: earns 10, spends up to 5 in single payments of 5, always to an existing partner. */
function workerProps(overrides: ProfileProperties = {}): ProfileProperties {
	return {
		...CREDIT,
		incomePerPeriod: fixed(10),
		spendPerPeriod: fixed(5),
		paymentSizeMean: fixed(5),
		repeatShare: fixed(1),
		...overrides,
	}
}

/**
 * A two-profile population: profile `a` **gives** one tally to `b`, `b` **takes** one from `a` — directed
 * preferences, so the wired tally's orientation is deterministic (stock = the `a` entity, foil = the `b`
 * entity; no `both` orientation coin). `link: false` wires nothing (isolated entities). With the default
 * `size: 2`, entity 0 is `a` and entity 1 is `b` (interleaved placement).
 */
function pairSource(opts: { a?: ProfileProperties; b?: ProfileProperties; size?: number; seed?: number; link?: boolean } = {}): PopSource {
	const link = opts.link ?? true
	const a: Profile = {
		name: 'a',
		properties: opts.a ?? {},
		partners: link ? [{ withProfile: 'b', count: fixed(1), direction: 'give' }] : [],
	}
	const b: Profile = {
		name: 'b',
		properties: opts.b ?? {},
		partners: link ? [{ withProfile: 'a', count: fixed(1), direction: 'take' }] : [],
	}
	return {
		population: { size: opts.size ?? 2, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] },
		profiles: { a, b },
		seed: opts.seed ?? 3,
	}
}

/** A trading scenario around a source: the workload block carries only the one-off discovery depth. */
function tradingScenario(source: NetworkSource, trading: TradingSpec, extra: Partial<SimScenario> = {}): SimScenario {
	return {
		network: source,
		workload: { kind: 'payment', queries: 0, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 1 },
		trading,
		...extra,
	}
}

/** Collect a whole run into an array. */
async function collect(scenario: SimScenario, runSeed = 0, trace?: TraceSink): Promise<TradingPeriodRecord[]> {
	const records: TradingPeriodRecord[] = []
	for await (const record of runTradingRun(scenario, runSeed, trace)) {
		records.push(record)
	}
	return records
}

/** JSON view for byte-comparison (trading records are plain data; limits in these fixtures are finite). */
function bytes(records: TradingPeriodRecord[]): string {
	return JSON.stringify(records)
}

/** A 6-entity closed economy where both profiles earn and spend, half repeat / half one-off, sizes spread. */
function closedEconomySource(seed = 3): PopSource {
	const trader = workerProps({ spendPerPeriod: fixed(8), paymentSizeMean: fixed(4), paymentSizeSpread: fixed(2), repeatShare: fixed(0.5) })
	return pairSource({ a: trader, b: trader, size: 6, seed })
}

describe('runTradingRun — determinism', () => {
	it('same population + seeds ⇒ byte-identical records', async () => {
		const spec = { periods: 3, seed: 5 }
		const first = await collect(tradingScenario(closedEconomySource(), spec), 0)
		const second = await collect(tradingScenario(closedEconomySource(), spec), 0)
		expect(first).toHaveLength(3)
		expect(bytes(first)).toBe(bytes(second))
	})

	it('a different trading seed changes the run (sizes spread, so balances actually move differently)', async () => {
		const first = await collect(tradingScenario(closedEconomySource(), { periods: 3, seed: 5 }), 0)
		const second = await collect(tradingScenario(closedEconomySource(), { periods: 3, seed: 6 }), 0)
		expect(bytes(first)).not.toBe(bytes(second))
	})

	it('the run seed folds across EVERY stream: run (base, r) equals run (all seeds shifted by r, 0)', async () => {
		const r = 7
		const base = tradingScenario(closedEconomySource(3), { periods: 3, seed: 5 }, { conditionsSeed: 0, consensusSeed: 0, consensus: { identitySeed: 1 } })
		const shifted = tradingScenario(closedEconomySource(3 + r), { periods: 3, seed: 5 + r }, { conditionsSeed: r, consensusSeed: r, consensus: { identitySeed: 1 + r } })
		expect(bytes(await collect(base, r))).toBe(bytes(await collect(shifted, 0)))
	})
})

describe('runTradingRun — earn / budget / save', () => {
	it('a debit worker spends at most its post-saving budget: income 10, saving 0.5, mean 5 ⇒ exactly one committed payment per period', async () => {
		const source = pairSource({ a: workerProps({ savingShare: fixed(0.5) }), b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 3, seed: 1 }))
		for (const record of records) {
			expect(record.metrics.paymentsAttempted).toBe(1)
			expect(record.metrics.paymentsCommitted).toBe(1)
			expect(record.metrics.paymentsRepeat).toBe(1)
		}
		// Each period moves 5 across the one tally, one way — capacity in use accrues 5 per period.
		expect(records.map((r) => r.metrics.capacityInUse)).toEqual([5, 10, 15])
	})

	it('a credit-timing entity with zero income still originates spend in period 0 (spend ahead of income)', async () => {
		const source = pairSource({ a: workerProps({ incomePerPeriod: fixed(0), timing: 'credit' }), b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 1, seed: 1 }))
		expect(records[0].metrics.paymentsCommitted).toBe(1)
	})
})

describe('runTradingRun — repeat vs one-off', () => {
	it('repeatShare = 1 ⇒ every payment is a direct lift: no discovery events at all, all counted repeat', async () => {
		const events: TraceEvent[] = []
		const source = pairSource({ a: workerProps(), b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 2, seed: 1 }), 0, (event) => events.push(event))
		for (const record of records) {
			expect(record.metrics.paymentsCommitted).toBe(1)
			expect(record.metrics.paymentsRepeat).toBe(1)
			expect(record.metrics.paymentsOneOff).toBe(0)
		}
		// The direct path builds its outcome from topology (`buildDirectOutcome`) and never calls `runQuery`, so
		// NO discovery event fires — not `plan-found` (the originator's own discovery-loop event), not
		// `query-received`, not `query-sent`. Consensus events still flow (the lift executes), proving the tee works.
		expect(events.filter((event) => event.type === 'plan-found')).toHaveLength(0)
		expect(events.filter((event) => event.type === 'query-received')).toHaveLength(0)
		expect(events.length).toBeGreaterThan(0) // the tee itself works (consensus events flowed)
	})

	it('repeatShare = 0 ⇒ every payment runs real discovery: `plan-found` events present, all counted one-off', async () => {
		const events: TraceEvent[] = []
		const source = pairSource({ a: workerProps({ repeatShare: fixed(0) }), b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 2, seed: 1 }), 0, (event) => events.push(event))
		for (const record of records) {
			expect(record.metrics.paymentsCommitted).toBe(1)
			expect(record.metrics.paymentsOneOff).toBe(1)
			expect(record.metrics.paymentsRepeat).toBe(0)
		}
		// The one-off path runs real discovery (`runQuery`), which the direct/repeat path never does. In THIS
		// 2-entity network the payee is the payer's SOLE neighbour, so the originator peer-matches it in round 0
		// and never fans a `query-sent` out over a hop — but it still emits `plan-found` (the originator's own
		// discovery-loop event). That is the honest discriminator here: `plan-found` present ⇒ discovery ran;
		// `query-sent` stays 0 because there is no intermediate hop to query (it only fires on multi-hop fan-out).
		expect(events.filter((event) => event.type === 'plan-found').length).toBeGreaterThan(0)
		expect(events.filter((event) => event.type === 'query-sent')).toHaveLength(0)
	})
})

describe('runTradingRun — settle-outside vs failed', () => {
	it('an isolated spender (no partners wired) settles outside, never fails — the no-partner fall-through', async () => {
		const source = pairSource({ a: workerProps(), b: CREDIT, link: false })
		const records = await collect(tradingScenario(source, { periods: 1, seed: 1 }))
		expect(records[0].metrics.paymentsSettledOutside).toBe(1)
		expect(records[0].metrics.paymentsFailed).toBe(0)
		// The repeat coin said repeat, but with no partner the attempt took (and is counted as) the one-off path.
		expect(records[0].metrics.paymentsOneOff).toBe(1)
	})

	it('capacity feeds forward: payments exhaust the one tally, then later periods settle outside', async () => {
		// Credit 10 each way; 5 per period one-way ⇒ periods 0–1 commit, the directed capacity hits 0, and
		// periods 2–3 find the repeat partner ineligible AND discovery capacity-pruned ⇒ settled outside.
		const tight: ProfileProperties = { creditGiven: fixed(10), creditTaken: fixed(10) }
		const source = pairSource({ a: workerProps({ ...tight, savingShare: fixed(0.5) }), b: tight })
		const records = await collect(tradingScenario(source, { periods: 4, seed: 1 }))
		expect(records.map((r) => r.metrics.paymentsCommitted)).toEqual([1, 1, 0, 0])
		expect(records.map((r) => r.metrics.paymentsSettledOutside)).toEqual([0, 0, 1, 1])
		expect(records.map((r) => r.metrics.paymentsFailed)).toEqual([0, 0, 0, 0])
		expect(records.map((r) => r.metrics.capacityInUse)).toEqual([5, 10, 10, 10])
	})
})

describe('runTradingRun — real entity', () => {
	beforeAll(registerRealEntity)

	it(
		'a refuser on the only route fails the payment (void ⇒ paymentsFailed), on the real entity',
		async () => {
			const source = pairSource({ a: workerProps(), b: CREDIT })
			const scenario = tradingScenario(source, { periods: 1, seed: 1 }, { entity: 'real', consensus: { refuserFraction: 1 } })
			const records = await collect(scenario)
			expect(records[0].metrics.paymentsFailed).toBe(1)
			expect(records[0].metrics.paymentsCommitted).toBe(0)
		},
		60_000,
	)

	it(
		'fast and real agree on a tiny closed cooperative economy (byte-identical records)',
		async () => {
			const trader = workerProps({ spendPerPeriod: fixed(6), paymentSizeMean: fixed(3), paymentSizeSpread: fixed(1), repeatShare: fixed(0.5) })
			const source = (): PopSource => pairSource({ a: trader, b: trader })
			const spec = { periods: 2, seed: 4 }
			const fast = await collect(tradingScenario(source(), spec))
			const real = await collect(tradingScenario(source(), spec, { entity: 'real' }))
			expect(fast.some((r) => r.metrics.paymentsCommitted > 0)).toBe(true) // the comparison is not vacuous
			expect(bytes(fast)).toBe(bytes(real))
		},
		120_000,
	)
})

describe('runTradingRun — degenerates and eager throws', () => {
	it('a one-entity population yields fully-zeroed records for every period (report still carried)', async () => {
		const source: PopSource = {
			population: { size: 1, mix: [{ profile: 'a', share: 1 }] },
			profiles: { a: { name: 'a', properties: workerProps(), partners: [] } },
			seed: 3,
		}
		const records = await collect(tradingScenario(source, { periods: 3, seed: 1 }))
		expect(records).toHaveLength(3)
		for (const record of records) {
			expect(record.metrics.paymentsAttempted).toBe(0)
			expect(record.metrics.capacityInUse).toBe(0)
			expect(record.report).toBeDefined()
		}
	})

	it('zero-income / zero-spend profiles yield zeroed payment metrics and never NaN', async () => {
		const source = pairSource({ a: CREDIT, b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 2, seed: 1 }))
		for (const record of records) {
			expect(record.metrics.paymentsAttempted).toBe(0)
			for (const value of Object.values(record.metrics)) {
				expect(Number.isNaN(value)).toBe(false)
			}
		}
	})

	it('throws eagerly, in plain language, on a missing trading block', () => {
		const scenario = tradingScenario(pairSource(), { periods: 1, seed: 1 })
		delete scenario.trading
		expect(() => runTradingRun(scenario, 0)).toThrow(/no `trading` block/)
	})

	it('throws eagerly on a non-population network source (no profiles to trade on)', () => {
		const generator: NetworkSource = { generator: 'uniform', params: { entityCount: 4, meanDegree: 2 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 }
		expect(() => runTradingRun(tradingScenario(generator, { periods: 1, seed: 1 }), 0)).toThrow(/not a population recipe/)
	})

	it('throws eagerly through the capability gate: fast entity + refusers is refused (bad-actors)', () => {
		const scenario = tradingScenario(pairSource(), { periods: 1, seed: 1 }, { consensus: { refuserFraction: 1 } })
		expect(() => runTradingRun(scenario, 0)).toThrow(/bad-actors/)
	})
})

// ── Clearing + call-due (the self-clearing tier) ─────────────────────────────────────────────────────────

/**
 * A 3-entity directed triangle for the clearing tier: profiles `a`, `b`, `c` placed at ids 0, 1, 2 (equal
 * thirds, round-robin). Each profile TAKES one tally from its predecessor and GIVES one to its successor —
 * the wirer needs demand on BOTH sides of a canonical edge — so exactly three tallies wire, deterministic
 * orientation and order:
 *
 *   T0 { stock: b(1), foil: a(0) }   — a pays b in the canonical foil→stock direction
 *   T1 { stock: a(0), foil: c(2) }
 *   T2 { stock: c(2), foil: b(1) }
 *
 * Only `a` earns and spends: income 20, ONE payment of 20 per period, always repeat. `c.creditGiven = 19`
 * caps T1's foil limit at 19, so T1 is never an eligible payee for a 20-unit payment — every payment lands
 * deterministically on `b` (over T0), and 19 is still ≥ the 18-unit clearing hop. `b` accumulates on T0 and
 * is the only entity whose trigger can fire (`a`/`c` carry target 1000): target 2 ⇒ excess 18, loop
 * b→a (T0), a→c (T1), c→b (T2), closing room from `b.bound = 100`. `b.creditGiven` caps T0's stock limit
 * (default 20 ⇒ the first payment pins T0 exactly) and T2's foil limit (the closing hop's capacity).
 * Every rng draw lands on a singleton or a fixed-value range, so the walk-through is draw-value-independent.
 */
function triangleSource(opts: { bCreditGiven?: number; bTarget?: number; aJoins?: boolean; cJoins?: boolean } = {}): PopSource {
	const base: ProfileProperties = { creditGiven: fixed(100), creditTaken: fixed(100) }
	const a: Profile = {
		name: 'a',
		properties: {
			...base,
			incomePerPeriod: fixed(20),
			spendPerPeriod: fixed(20),
			paymentSizeMean: fixed(20),
			repeatShare: fixed(1),
			clearing: { target: fixed(1000), joinsOthers: opts.aJoins ?? true },
		},
		partners: [
			{ withProfile: 'b', count: fixed(1), direction: 'take' },
			{ withProfile: 'c', count: fixed(1), direction: 'give' },
		],
	}
	const b: Profile = {
		name: 'b',
		properties: {
			...base,
			creditGiven: fixed(opts.bCreditGiven ?? 20),
			clearing: { target: fixed(opts.bTarget ?? 2), bound: fixed(100) },
		},
		partners: [
			{ withProfile: 'c', count: fixed(1), direction: 'take' },
			{ withProfile: 'a', count: fixed(1), direction: 'give' },
		],
	}
	const c: Profile = {
		name: 'c',
		properties: {
			...base,
			creditGiven: fixed(19),
			clearing: { target: fixed(1000), joinsOthers: opts.cJoins ?? true },
		},
		partners: [
			{ withProfile: 'a', count: fixed(1), direction: 'take' },
			{ withProfile: 'b', count: fixed(1), direction: 'give' },
		],
	}
	return {
		population: { size: 3, mix: [{ profile: 'a', share: 1 / 3 }, { profile: 'b', share: 1 / 3 }, { profile: 'c', share: 1 / 3 }] },
		profiles: { a, b, c },
		seed: 3,
	}
}

describe('runTradingRun — clearing', () => {
	it('the trigger fires, the loop commits, and the pinned tally\'s stranded capacity is recovered', async () => {
		// Period 0, worked by hand: a pays b 20 ⇒ T0 pins at its stock limit 20 (stranded = 20 + foilLimit 100
		// = 120). b: position 20 > target 2 ⇒ amount 18; loop b→a→c→b has capacity 120/19/20 ≥ 18 and closing
		// room 100 ⇒ commit. Balances: T0 +2, T1 −18, T2 −18 (the default relay margin rounds to fee 0 on 18).
		const records = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1 }))
		const m = records[0].metrics
		expect(m.paymentsAttempted).toBe(1)
		expect(m.paymentsCommitted).toBe(1)
		expect(m.paymentsRepeat).toBe(1)
		expect(m.clearingLiftsStarted).toBe(1)
		expect(m.clearingLiftsCommitted).toBe(1)
		expect(m.clearingLiftsNoLoop).toBe(0)
		expect(m.clearingLiftsRefused).toBe(0)
		expect(m.capacityRecoveredByClearing).toBe(120)
		expect(m.capacityInUse).toBe(2 + 18 + 18)
		expect(m.capacityStranded).toBe(0) // the period-end snapshot is after the clear
		expect(m.debtsCalledDue).toBe(0)
	})

	it('the trigger does not fire below target: a high target leaves the pinned balance in place, no draw spent', async () => {
		const records = await collect(tradingScenario(triangleSource({ bTarget: 1000 }), { periods: 1, seed: 1 }))
		const m = records[0].metrics
		expect(m.clearingLiftsStarted).toBe(0)
		expect(m.capacityStranded).toBe(120) // T0 pinned at 20, wrong-side spare 20 + 100
		expect(m.capacityInUse).toBe(20)
	})

	it('no viable loop is COUNTED no-loop, never failed — whether the first hop\'s partner or an interior entity refuses to relay', async () => {
		for (const opts of [{ aJoins: false }, { cJoins: false }]) {
			const records = await collect(tradingScenario(triangleSource(opts), { periods: 1, seed: 1 }))
			const m = records[0].metrics
			expect(m.clearingLiftsStarted).toBe(1)
			expect(m.clearingLiftsNoLoop).toBe(1)
			expect(m.clearingLiftsCommitted).toBe(0)
			expect(m.capacityRecoveredByClearing).toBe(0)
			expect(m.capacityStranded).toBe(120)
			expect(m.capacityInUse).toBe(20)
			expect(m.paymentsFailed).toBe(0)
		}
	})

	it('a committed clear restores payment capacity: the next period commits where the no-loop variant settles outside', async () => {
		// Stock limit 25 (no pin): the cleared run's period-1 payment fits (25 − 2 residual ≥ 20); the
		// uncleared run's does not (25 − 20 < 20), and discovery finds no alternative ⇒ settled outside.
		const spec = { periods: 2, seed: 1 }
		const cleared = await collect(tradingScenario(triangleSource({ bCreditGiven: 25 }), spec))
		const blocked = await collect(tradingScenario(triangleSource({ bCreditGiven: 25, cJoins: false }), spec))
		expect(cleared.map((r) => r.metrics.clearingLiftsCommitted)).toEqual([1, 0])
		expect(cleared.map((r) => r.metrics.paymentsCommitted)).toEqual([1, 1])
		expect(blocked.map((r) => r.metrics.clearingLiftsNoLoop)).toEqual([1, 1])
		expect(blocked.map((r) => r.metrics.paymentsCommitted)).toEqual([1, 0])
		expect(blocked.map((r) => r.metrics.paymentsSettledOutside)).toEqual([0, 1])
		expect(blocked.map((r) => r.metrics.paymentsFailed)).toEqual([0, 0])
	})
})

describe('runTradingRun — relay margin', () => {
	it('each relayer nets the flat fee via reverse settles; money is conserved and in-use capacity shrinks by the fees', async () => {
		// fee = round(0.25 · 18) = 5. Booked uniformly at 18, then hop 1 (T1) refunds 1·5 and hop 2 (T2)
		// refunds 2·5: balances T0 +2, T1 −13, T2 −8 ⇒ capacityInUse 23 (vs 38 at margin 0); relayers a and c
		// each net +5, the origin b pays 10. The recovered measure is taken after the margin settles.
		const margin = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1, relayMargin: 0.25 }))
		const none = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1, relayMargin: 0 }))
		expect(margin[0].metrics.clearingLiftsCommitted).toBe(1)
		expect(margin[0].metrics.capacityRecoveredByClearing).toBe(120)
		expect(margin[0].metrics.capacityInUse).toBe(2 + 13 + 8)
		expect(none[0].metrics.capacityInUse).toBe(2 + 18 + 18)
	})

	it('the default margin on a small amount rounds to fee 0 — byte-identical to an explicit margin of 0', async () => {
		// round(0.001 · 18) = 0: the default-margin run settles nothing extra.
		const defaulted = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1 }))
		const zero = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1, relayMargin: 0 }))
		expect(bytes(defaulted)).toBe(bytes(zero))
	})

	it('the margin never touches ordinary payments: a payments-only run is byte-identical under any margin', async () => {
		const source = (): PopSource => pairSource({ a: workerProps(), b: CREDIT })
		const margin = await collect(tradingScenario(source(), { periods: 2, seed: 1, relayMargin: 0.25 }))
		const none = await collect(tradingScenario(source(), { periods: 2, seed: 1, relayMargin: 0 }))
		expect(bytes(margin)).toBe(bytes(none))
	})
})

describe('runTradingRun — call due', () => {
	/** Tight symmetric credit (limits 10 both ways on the one pair tally). */
	const tight: ProfileProperties = { creditGiven: fixed(10), creditTaken: fixed(10) }

	it('a debt above the threshold for the configured consecutive periods is called due AFTER that period\'s lifts booked', async () => {
		// Limits 10, threshold 0.4·10 = 4, periods 2. a (stock) pays 5/period ⇒ the FOIL side is the creditor.
		// P0: balance −5, debt 5 > 4, counter 1. P1: the payment books FIRST (−10), THEN the sweep sees debt 10
		// ⇒ counter 2 ⇒ called at period 1 for the WHOLE debt: value 10, not 5 — the ordering assertion.
		const source = pairSource({ a: workerProps({ ...tight }), b: tight })
		const records = await collect(tradingScenario(source, { periods: 3, seed: 1, callDue: { balanceFraction: 0.4, periods: 2 } }))
		expect(records.map((r) => r.metrics.debtsCalledDue)).toEqual([0, 1, 0])
		expect(records.map((r) => r.metrics.valueCalledDue)).toEqual([0, 10, 0])
		expect(records.map((r) => r.metrics.capacityInUse)).toEqual([5, 0, 5])
		// Period 2 commits again — the called debt restored the capacity (and the counter restarted at 1).
		expect(records.map((r) => r.metrics.paymentsCommitted)).toEqual([1, 1, 1])
		expect(records.map((r) => r.metrics.paymentsFailed)).toEqual([0, 0, 0])
	})

	it('off by one: with periods 3 the same debt is NOT called within 2 periods', async () => {
		const source = pairSource({ a: workerProps({ ...tight }), b: tight })
		const records = await collect(tradingScenario(source, { periods: 2, seed: 1, callDue: { balanceFraction: 0.4, periods: 3 } }))
		expect(records.map((r) => r.metrics.debtsCalledDue)).toEqual([0, 0])
	})

	it('the counter resets on a period-end dip below the threshold — an oscillating debt is never called', async () => {
		// a pays 2×5 per period; b pays 6 back on earn periods only (income 6 every 2 periods, spend capped by
		// the accumulator). Period-end debts run 4, 9, 3, 8, 2 against threshold 4 — above only on alternating
		// periods, so the counter hits 1 and resets, never 2. The control (b never pays back) calls at period 1.
		const payer = workerProps({ ...tight, spendPerPeriod: fixed(10) })
		const repayer: ProfileProperties = {
			...tight,
			incomePerPeriod: fixed(6),
			incomePeriod: fixed(2),
			spendPerPeriod: fixed(12),
			paymentSizeMean: fixed(6),
			repeatShare: fixed(1),
		}
		const callDue = { balanceFraction: 0.4, periods: 2 }
		const oscillating = await collect(tradingScenario(pairSource({ a: payer, b: repayer }), { periods: 5, seed: 1, callDue }))
		expect(oscillating.map((r) => r.metrics.debtsCalledDue)).toEqual([0, 0, 0, 0, 0])
		expect(oscillating.map((r) => r.metrics.valueCalledDue)).toEqual([0, 0, 0, 0, 0])
		const control = await collect(tradingScenario(pairSource({ a: payer, b: tight }), { periods: 2, seed: 1, callDue }))
		expect(control.map((r) => r.metrics.debtsCalledDue)).toEqual([0, 1])
		expect(control.map((r) => r.metrics.valueCalledDue)).toEqual([0, 10])
	})
})

describe('runTradingRun — clearing/call-due determinism and eager throws', () => {
	it('clearing, margin and call-due draws are all on the trading stream: two identical runs are byte-identical', async () => {
		const spec: TradingSpec = { periods: 3, seed: 5, relayMargin: 0.25, callDue: { balanceFraction: 0.4, periods: 2 } }
		const first = await collect(tradingScenario(triangleSource(), spec))
		const second = await collect(tradingScenario(triangleSource(), spec))
		expect(bytes(first)).toBe(bytes(second))
	})

	it('throws eagerly on a relay margin outside [0, 1)', () => {
		expect(() => runTradingRun(tradingScenario(pairSource(), { periods: 1, seed: 1, relayMargin: 1 }), 0)).toThrow(/relayMargin/)
		expect(() => runTradingRun(tradingScenario(pairSource(), { periods: 1, seed: 1, relayMargin: -0.1 }), 0)).toThrow(/relayMargin/)
	})

	it('throws eagerly on a bad call-due spec: non-finite balanceFraction, non-positive periods', () => {
		expect(() =>
			runTradingRun(tradingScenario(pairSource(), { periods: 1, seed: 1, callDue: { balanceFraction: Number.NaN, periods: 2 } }), 0),
		).toThrow(/balanceFraction/)
		expect(() =>
			runTradingRun(tradingScenario(pairSource(), { periods: 1, seed: 1, callDue: { balanceFraction: 0.5, periods: 0 } }), 0),
		).toThrow(/periods/)
	})
})

// ── Observability (the oracle snapshot, by-profile split, clogs, bad-actor hop buckets) ──────────────────

describe('runTradingRun — oracle route-existence counts', () => {
	it('the period-START snapshot gates one-off attempts: a draining tally reports a route until it is full, then none', async () => {
		// The "capacity feeds forward" fixture, but repeatShare 0 so EVERY payment is a one-off (discovery) and so
		// consults the oracle. Tight credit 10 both ways, 5/period one-way: periods 0–1 the snapshot sees capacity
		// (route exists, and the lift commits ⇒ success-given-route), periods 2–3 the drained tally's period-start
		// snapshot reports NO route (capacity 0) and the payment settles outside.
		const tight: ProfileProperties = { creditGiven: fixed(10), creditTaken: fixed(10) }
		const source = pairSource({ a: workerProps({ ...tight, savingShare: fixed(0.5), repeatShare: fixed(0) }), b: tight })
		const records = await collect(tradingScenario(source, { periods: 4, seed: 1 }))
		expect(records.map((r) => r.metrics.paymentsOneOff)).toEqual([1, 1, 1, 1]) // all one-off (repeatShare 0)
		expect(records.map((r) => r.metrics.paymentsCommitted)).toEqual([1, 1, 0, 0])
		expect(records.map((r) => r.metrics.paymentsSettledOutside)).toEqual([0, 0, 1, 1])
		expect(records.map((r) => r.metrics.paymentsRouteExisted)).toEqual([1, 1, 0, 0])
		expect(records.map((r) => r.metrics.paymentsSuccessGivenRoute)).toEqual([1, 1, 0, 0])
		expect(records.map((r) => r.metrics.paymentsFailed)).toEqual([0, 0, 0, 0])
	})
})

describe('runTradingRun — by-profile attribution', () => {
	it('an isolated spender\'s settle-outside is booked to ITS profile only; the idle partner\'s bucket stays zero', async () => {
		const source = pairSource({ a: workerProps(), b: CREDIT, link: false })
		const records = await collect(tradingScenario(source, { periods: 1, seed: 1 }))
		const byProfile = records[0].metrics.byProfile
		expect(byProfile.a.paymentsAttempted).toBe(1)
		expect(byProfile.a.paymentsSettledOutside).toBe(1)
		expect(byProfile.a.paymentsFailed).toBe(0)
		expect(byProfile.b.paymentsAttempted).toBe(0)
		expect(byProfile.b.paymentsSettledOutside).toBe(0)
	})

	it('balanceHeld tracks each profile\'s signed position: the worker runs −5·k, its payee +5·k after k periods', async () => {
		const source = pairSource({ a: workerProps(), b: CREDIT })
		const records = await collect(tradingScenario(source, { periods: 3, seed: 1 }))
		expect(records.map((r) => r.metrics.byProfile.a.balanceHeld)).toEqual([-5, -10, -15])
		expect(records.map((r) => r.metrics.byProfile.b.balanceHeld)).toEqual([5, 10, 15])
	})
})

describe('runTradingRun — bad-actor hop attribution', () => {
	beforeAll(registerRealEntity)

	it(
		'a payment the originator-refuser voids attributes to hop distance 0 (and routeExisted gates its success)',
		async () => {
			// repeatShare 0 ⇒ the one-off path consults the oracle (routeExisted 1); refuserFraction 1 ⇒ BOTH
			// entities refuse, so the originator is itself a bad actor (distance 0) and the lift voids (failed, not
			// committed ⇒ successGivenRoute 0).
			const source = pairSource({ a: workerProps({ repeatShare: fixed(0) }), b: CREDIT })
			const scenario = tradingScenario(source, { periods: 1, seed: 1 }, { entity: 'real', consensus: { refuserFraction: 1 } })
			const m = (await collect(scenario))[0].metrics
			expect(m.paymentsRouteExisted).toBe(1)
			expect(m.paymentsSuccessGivenRoute).toBe(0)
			expect(m.paymentsFailed).toBe(1)
			expect(m.paymentsCommitted).toBe(0)
			expect(m.failedAtDistance0).toBe(1)
			expect(m.failedAtDistance1 + m.failedAtDistance2Plus + m.failedUnattributed).toBe(0)
		},
		60_000,
	)

	it(
		'a payment a direct partner (not the originator) voids attributes to hop distance 1',
		async () => {
			// refuserFraction 0.5 over 2 entities selects exactly one. Self-check: consensusSeed 1 makes it entity 1
			// (profile b, the payee) — so the originator a (entity 0, NOT a bad actor) sits one hop from the refuser.
			const source = pairSource({ a: workerProps(), b: CREDIT })
			const { network } = materializeProfiledNetwork(source, 0)
			expect([...compileConsensusConditions(network, { refuserFraction: 0.5 }, 1).refusers]).toEqual([1])
			const scenario = tradingScenario(source, { periods: 1, seed: 1 }, { entity: 'real', consensus: { refuserFraction: 0.5 }, consensusSeed: 1 })
			const m = (await collect(scenario))[0].metrics
			expect(m.paymentsFailed).toBe(1)
			expect(m.failedAtDistance1).toBe(1)
			expect(m.failedAtDistance0).toBe(0)
			expect(m.failedAtDistance2Plus).toBe(0)
			expect(m.failedUnattributed).toBe(0)
		},
		60_000,
	)
})

describe('runTradingRun — clog counting', () => {
	it('a tally pinned at every period end is clogged; one that clears by period end is not', async () => {
		// bTarget 1000 ⇒ b never clears, so T0 pins at its stock limit from period 0 and stays pinned every period.
		const clogged = await collect(tradingScenario(triangleSource({ bTarget: 1000 }), { periods: 2, seed: 1 }))
		expect(clogged.map((r) => r.metrics.clearingLiftsStarted)).toEqual([0, 0]) // no clearing fires at all
		expect(clogged.map((r) => r.metrics.talliesClogged)).toEqual([1, 1])
		// The default triangle clears the pin within period 0, so by the period-end snapshot nothing is pinned.
		const cleared = await collect(tradingScenario(triangleSource(), { periods: 1, seed: 1 }))
		expect(cleared[0].metrics.clearingLiftsCommitted).toBe(1)
		expect(cleared[0].metrics.talliesClogged).toBe(0)
	})
})
