import {
	CLUSTERED_ID,
	SCALE_FREE_ID,
	SMALL_WORLD_ID,
	UNIFORM_ID,
	type CapacityDistribution,
	type ConditionsSpec,
	type NetworkSource,
	type SerializedNetwork,
} from 'tallysim'
import {
	DEFAULT_CONDITIONS_LATENCY_MS,
	DEFAULT_LATE_LATENCY_MS,
	DEFAULT_RUN_SEED,
	buildConditions,
	buildLiveRun,
	buildNetworkSource,
	buildQuery,
	buildScenario,
	buildWorkload,
	conditionsFragment,
	generatorIdOf,
	rebuildCommand,
	type ConditionsInputs,
	type LiveRunParams,
} from './build-scenario.js'

const UNLIMITED: CapacityDistribution = { kind: 'unlimited' }

/** A complete, runnable set of form values (scale-free, unlimited capacity); override any field per test. */
function baseParams(overrides: Partial<LiveRunParams> = {}): LiveRunParams {
	return {
		generator: 'scale-free',
		entityCount: 50,
		generatorParams: { edgesPerNode: 3 },
		capacity: UNLIMITED,
		seed: 7,
		amount: 100,
		depth: 6,
		...overrides,
	}
}

describe('buildNetworkSource', () => {
	it('folds entityCount into params beside the generator numeric (scale-free)', () => {
		const source = buildNetworkSource(baseParams())
		expect(source).toEqual({
			generator: 'scale-free',
			params: { entityCount: 50, edgesPerNode: 3 },
			capacity: UNLIMITED,
			seed: 7,
		})
	})

	it('passes an unlimited capacity through verbatim (the ∞ case)', () => {
		expect(buildNetworkSource(baseParams({ capacity: { kind: 'unlimited' } }))).toEqual({
			generator: 'scale-free',
			params: { entityCount: 50, edgesPerNode: 3 },
			capacity: { kind: 'unlimited' },
			seed: 7,
		})
	})

	it('passes a finite (lognormal) capacity through verbatim', () => {
		const capacity: CapacityDistribution = { kind: 'lognormal', mu: 4, sigma: 1 }
		expect(buildNetworkSource(baseParams({ capacity }))).toEqual({
			generator: 'scale-free',
			params: { entityCount: 50, edgesPerNode: 3 },
			capacity,
			seed: 7,
		})
	})
})

describe('buildWorkload', () => {
	it('builds the nominal single-query constant-amount payment workload at run seed 0', () => {
		const workload = buildWorkload(baseParams({ amount: 100, depth: 6 }))
		expect(workload).toEqual({
			kind: 'payment',
			queries: 1,
			amount: { dist: 'constant', params: { value: 100 } },
			depth: 6,
			seed: 0,
		})
	})
})

describe('buildScenario', () => {
	it('omits conditions, conditionsSeed and budget when absent', () => {
		const params = baseParams()
		const scenario = buildScenario(params)
		expect(scenario).toEqual({
			network: buildNetworkSource(params),
			workload: buildWorkload(params),
		})
		// Guard the optional keys are truly absent (not present-and-undefined), so a trace header stays clean.
		expect('conditions' in scenario).toBe(false)
		expect('conditionsSeed' in scenario).toBe(false)
		expect('budget' in scenario).toBe(false)
	})

	it('includes conditions, conditionsSeed and budget when present (ConditionsSpec round-trips)', () => {
		const conditions: ConditionsSpec = {
			latency: { kind: 'constant', value: 50 },
			dropFraction: 0.1,
			sleepingFraction: 0.05,
			lateFraction: 0.02,
			lateLatencyMs: 2000,
		}
		const scenario = buildScenario(
			baseParams({ conditions, conditionsSeed: 9, budget: { initialBudgetMs: 1000, perHopBudgetMs: 200 } }),
		)
		expect(scenario.conditions).toEqual(conditions)
		expect(scenario.conditionsSeed).toBe(9)
		expect(scenario.budget).toEqual({ initialBudgetMs: 1000, perHopBudgetMs: 200 })
	})

	it('stamps the participant kind when present (so the header round-trips Real/Fast), omits it when absent', () => {
		expect(buildScenario(baseParams({ entity: 'fast' })).entity).toBe('fast')
		expect('entity' in buildScenario(baseParams())).toBe(false)
	})
})

describe('buildQuery', () => {
	it('throws until both a payer and a payee are picked', () => {
		expect(() => buildQuery(baseParams())).toThrow()
		expect(() => buildQuery(baseParams({ from: 1 }))).toThrow()
		expect(() => buildQuery(baseParams({ to: 2 }))).toThrow()
	})

	it('returns { from, to, amount, depth } once both are picked', () => {
		const query = buildQuery(baseParams({ from: 1, to: 2, amount: 100, depth: 6 }))
		expect(query).toEqual({ from: 1, to: 2, amount: 100, depth: 6 })
	})

	it('allows from === to (a self-payment / closed clearing loop)', () => {
		const query = buildQuery(baseParams({ from: 3, to: 3 }))
		expect(query).toEqual({ from: 3, to: 3, amount: 100, depth: 6 })
	})
})

describe('generatorIdOf', () => {
	it('maps each form generator id to its canonical tallysim constant', () => {
		expect(generatorIdOf('uniform')).toBe(UNIFORM_ID)
		expect(generatorIdOf('scale-free')).toBe(SCALE_FREE_ID)
		expect(generatorIdOf('clustered')).toBe(CLUSTERED_ID)
		expect(generatorIdOf('small-world')).toBe(SMALL_WORLD_ID)
	})

	it('keeps the form id strings in lock-step with the tallysim constants', () => {
		// The form's GeneratorId strings ARE the tallysim ids; this guard fails loudly if either side drifts.
		expect(UNIFORM_ID).toBe('uniform')
		expect(SCALE_FREE_ID).toBe('scale-free')
		expect(CLUSTERED_ID).toBe('clustered')
		expect(SMALL_WORLD_ID).toBe('small-world')
	})
})

describe('buildConditions', () => {
	/** The raw conditions form at its no-op defaults (latency 200, every fraction 0, blank budget); override per test. */
	function baseConditionsInputs(overrides: Partial<ConditionsInputs> = {}): ConditionsInputs {
		return {
			latencyMs: DEFAULT_CONDITIONS_LATENCY_MS,
			dropFraction: 0,
			sleepingFraction: 0,
			lateFraction: 0,
			lateLatencyMs: DEFAULT_LATE_LATENCY_MS,
			conditionsSeed: 0,
			...overrides,
		}
	}

	it('emits no conditions, no seed and no budget when every knob is at its no-op default (default-omission)', () => {
		const result = buildConditions(baseConditionsInputs())
		expect(result).toEqual({})
		// Guard the keys are truly absent (not present-and-undefined), so a plain run stays byte-identical.
		expect('conditions' in result).toBe(false)
		expect('conditionsSeed' in result).toBe(false)
		expect('budget' in result).toBe(false)
	})

	it('a non-default latency alone emits a constant-latency block and no fractions', () => {
		const result = buildConditions(baseConditionsInputs({ latencyMs: 50 }))
		expect(result.conditions).toEqual({ latency: { kind: 'constant', value: 50 } })
	})

	it('always carries the (default 200) constant latency the moment any knob turns on (always-latency)', () => {
		// The latency is LEFT at its 200 default, but a sleeping fraction turns the block on — so it must still carry
		// the constant latency, or the awake links would collapse onto t = 0.
		const result = buildConditions(baseConditionsInputs({ sleepingFraction: 0.1 }))
		expect(result.conditions?.latency).toEqual({ kind: 'constant', value: DEFAULT_CONDITIONS_LATENCY_MS })
		expect(result.conditions?.sleepingFraction).toBe(0.1)
	})

	it('adds lateLatencyMs with a lateFraction, and dropFraction only when > 0, alongside the constant latency', () => {
		const result = buildConditions(baseConditionsInputs({ lateFraction: 0.2, dropFraction: 0.3 }))
		expect(result.conditions).toEqual({
			latency: { kind: 'constant', value: DEFAULT_CONDITIONS_LATENCY_MS },
			dropFraction: 0.3,
			lateFraction: 0.2,
			lateLatencyMs: DEFAULT_LATE_LATENCY_MS,
		})
	})

	it('honours an overridden lateLatencyMs', () => {
		expect(buildConditions(baseConditionsInputs({ lateFraction: 0.2, lateLatencyMs: 1234 })).conditions?.lateLatencyMs).toBe(1234)
	})

	it('emits conditionsSeed only when non-zero AND a conditions block is on', () => {
		// A seed alone is not a condition, so no block turns on ⇒ the seed is NOT emitted.
		const seedAlone = buildConditions(baseConditionsInputs({ conditionsSeed: 5 }))
		expect('conditions' in seedAlone).toBe(false)
		expect('conditionsSeed' in seedAlone).toBe(false)
		// A non-zero seed with a condition on ⇒ carried.
		expect(buildConditions(baseConditionsInputs({ sleepingFraction: 0.1, conditionsSeed: 5 })).conditionsSeed).toBe(5)
		// A zero seed with a condition on ⇒ omitted (the engine defaults an omitted seed to 0).
		expect('conditionsSeed' in buildConditions(baseConditionsInputs({ sleepingFraction: 0.1, conditionsSeed: 0 }))).toBe(false)
	})

	it('emits budget independently of conditions (either budget input alone, both blank ⇒ none)', () => {
		const initialOnly = buildConditions(baseConditionsInputs({ initialBudgetMs: 1000 }))
		expect('conditions' in initialOnly).toBe(false)
		expect(initialOnly.budget).toEqual({ initialBudgetMs: 1000 })

		expect(buildConditions(baseConditionsInputs({ perHopBudgetMs: 200 })).budget).toEqual({ perHopBudgetMs: 200 })

		expect('budget' in buildConditions(baseConditionsInputs())).toBe(false)
	})
})

describe('conditionsFragment', () => {
	it('picks only the present keys (conditions without a seed/budget)', () => {
		const spec: ConditionsSpec = { latency: { kind: 'constant', value: 50 } }
		const fragment = conditionsFragment({ conditions: spec })
		expect(fragment).toEqual({ conditions: spec })
		expect('conditionsSeed' in fragment).toBe(false)
		expect('budget' in fragment).toBe(false)
	})

	it('returns an empty fragment for an empty source', () => {
		expect(conditionsFragment({})).toEqual({})
	})

	it('carries all three keys when all are present', () => {
		const spec: ConditionsSpec = { latency: { kind: 'constant', value: 50 }, sleepingFraction: 0.1 }
		expect(conditionsFragment({ conditions: spec, conditionsSeed: 9, budget: { initialBudgetMs: 1000 } })).toEqual({
			conditions: spec,
			conditionsSeed: 9,
			budget: { initialBudgetMs: 1000 },
		})
	})
})

describe('rebuildCommand', () => {
	const serialized: SerializedNetwork = {
		entityCount: 2,
		// An unlimited-credit tally: the `null` sentinel is exactly what must reach the `load` command verbatim.
		tallies: [{ stock: 0, foil: 1, balance: 0, stockCreditLimit: null, foilCreditLimit: null }],
		meta: { generator: 'test', params: { entityCount: 2 }, seed: 3, formatVersion: 1 },
	}

	it('re-generates a bare generator recipe (keeps provenance; the serialised bytes are ignored)', () => {
		const source: NetworkSource = { generator: 'scale-free', params: { entityCount: 50, edgesPerNode: 3 }, capacity: UNLIMITED, seed: 7 }
		expect(rebuildCommand(source, serialized)).toEqual({
			cmd: 'generate',
			generator: 'scale-free',
			params: { entityCount: 50, edgesPerNode: 3 },
			capacity: UNLIMITED,
			seed: 7,
		})
	})

	it('loads the serialised network line for a materialized scenario (never sends the materialized network)', () => {
		const source: NetworkSource = { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } }
		expect(rebuildCommand(source, serialized)).toEqual({ cmd: 'load', network: serialized })
	})

	it('carries the `null`-sentinel (unlimited-credit) bytes through the load command unchanged', () => {
		const source: NetworkSource = { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } }
		const command = rebuildCommand(source, serialized)
		expect(command.cmd).toBe('load')
		// The null sentinel (Infinity on disk) must survive verbatim — the server's `load` turns it back into Infinity.
		expect(command.cmd === 'load' && command.network.tallies[0].stockCreditLimit).toBe(null)
	})

	it('threads the participant kind through BOTH the generate and the load branch', () => {
		const genSource: NetworkSource = { generator: 'scale-free', params: { entityCount: 50, edgesPerNode: 3 }, capacity: UNLIMITED, seed: 7 }
		const generate = rebuildCommand(genSource, serialized, 'fast')
		expect(generate.cmd === 'generate' && generate.entity).toBe('fast')

		const loadSource: NetworkSource = { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } }
		const load = rebuildCommand(loadSource, serialized, 'real')
		expect(load.cmd === 'load' && load.entity).toBe('real')
	})

	it('leaves entity undefined on both branches when none is given (the service default)', () => {
		const genSource: NetworkSource = { generator: 'scale-free', params: { entityCount: 50, edgesPerNode: 3 }, capacity: UNLIMITED, seed: 7 }
		expect((rebuildCommand(genSource, serialized) as { entity?: string }).entity).toBeUndefined()
	})

	it('threads the 4th build arg (conditions/conditionsSeed/budget) onto BOTH the generate and the load branch', () => {
		const spec: ConditionsSpec = { latency: { kind: 'constant', value: 200 }, sleepingFraction: 0.1 }
		const build = { conditions: spec, conditionsSeed: 9, budget: { initialBudgetMs: 1000 } }

		const genSource: NetworkSource = { generator: 'scale-free', params: { entityCount: 50, edgesPerNode: 3 }, capacity: UNLIMITED, seed: 7 }
		expect(rebuildCommand(genSource, serialized, 'fast', build)).toMatchObject({
			cmd: 'generate',
			conditions: spec,
			conditionsSeed: 9,
			budget: { initialBudgetMs: 1000 },
		})

		const loadSource: NetworkSource = { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } }
		expect(rebuildCommand(loadSource, serialized, 'real', build)).toMatchObject({
			cmd: 'load',
			conditions: spec,
			conditionsSeed: 9,
			budget: { initialBudgetMs: 1000 },
		})
	})

	it('omits the conditions fields entirely when no build arg is given (a plain run stays byte-identical)', () => {
		const genSource: NetworkSource = { generator: 'scale-free', params: { entityCount: 50, edgesPerNode: 3 }, capacity: UNLIMITED, seed: 7 }
		const generate = rebuildCommand(genSource, serialized)
		expect('conditions' in generate).toBe(false)
		expect('conditionsSeed' in generate).toBe(false)
		expect('budget' in generate).toBe(false)
	})
})

describe('buildLiveRun', () => {
	it('bundles the scenario, the query, and the fixed run seed (0)', () => {
		const params = baseParams({ from: 1, to: 2 })
		const run = buildLiveRun(params)
		expect(run.scenario).toEqual(buildScenario(params))
		expect(run.query).toEqual(buildQuery(params))
		expect(run.runSeed).toBe(DEFAULT_RUN_SEED)
		expect(run.runSeed).toBe(0)
	})
})
