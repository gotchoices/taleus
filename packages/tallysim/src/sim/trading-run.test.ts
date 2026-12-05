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
