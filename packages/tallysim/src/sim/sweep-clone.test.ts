/**
 * Direct unit tests for the shared sweep plumbing (`sweep-clone.ts`). This is the going-forward guard against
 * two regressions the extraction is meant to prevent:
 *
 *   1. the "a new SimScenario field is dropped in the clone" hazard — a swept cell must carry EVERY optional
 *      field forward, or the field silently reverts to its default for every cell;
 *   2. the discovery runner's historical `entity`-drop — the clone now carries `entity` unconditionally, so a
 *      discovery (or consensus) sweep whose base names a non-default entity keeps it on every cell.
 *
 * The validation-message tests pin the EXACT strings the two runner test suites assert by regex, so the
 * prefix→message derivation is locked at the unit level too (a wrong derivation is the most likely silent break).
 */

import type { ConsensusMethod } from 'tallynet'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { SimScenario, SimSweepSpec, WorkloadSpec } from '../scenario.js'
import { applyVary, cloneSimScenario, validateSweepSpec } from './sweep-clone.js'

/** A line `0 - 1 - … - (n-1)`: one tally per consecutive pair, ample symmetric credit, square balance. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A payment workload with sensible defaults, overridable per field. */
function payment(over: Partial<WorkloadSpec> = {}): WorkloadSpec {
	return { kind: 'payment', queries: 10, amount: { dist: 'constant', params: { value: 1 } }, depth: 3, seed: 7, ...over }
}

/** A {@link ConsensusMethod} with its one nested shape, to exercise the `consensusMethod` deep-clone path. */
const METHOD: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3, equivocation: 'neither' }

/**
 * A SimScenario carrying EVERY optional field, each with a nested leaf, so the clone's full depth is exercised:
 * a generator network (params + capacity cloned), a workload with `metrics`, conditions with nested `latency`,
 * a budget, a consensus block with nested `consensusMethod`, an `entity`, and a trading block with nested
 * `callDue`.
 */
function fullScenario(): SimScenario {
	return {
		network: { generator: 'uniform', params: { entityCount: 10, meanDegree: 3 }, capacity: { kind: 'uniform', min: 1, max: 10 }, seed: 5 },
		workload: { kind: 'payment', queries: 10, amount: { dist: 'uniform', params: { min: 1, max: 5 } }, depth: 4, seed: 7, metrics: ['max-flow'] },
		conditions: { latency: { kind: 'uniform', min: 50, max: 400 }, dropFraction: 0.1 },
		budget: { initialBudgetMs: 1000, perHopBudgetMs: 500 },
		conditionsSeed: 3,
		consensus: { refuserFraction: 0.2, consensusMethod: METHOD },
		consensusSeed: 9,
		entity: 'real',
		trading: { periods: 30, seed: 11, relayMargin: 0.002, callDue: { balanceFraction: 0.8, periods: 30 } },
	}
}

describe('cloneSimScenario — every optional field survives, deep and non-aliasing', () => {
	it('clones a scenario carrying every optional field: deep-equal to the base', () => {
		const base = fullScenario()
		expect(cloneSimScenario(base)).toEqual(base)
	})

	it('carries `entity` through the clone (the discovery-runner latent-bug fix)', () => {
		expect(cloneSimScenario(fullScenario()).entity).toBe('real')
	})

	it('every nested leaf is a distinct reference (so a varied leaf cannot reach the base)', () => {
		const base = fullScenario()
		const clone = cloneSimScenario(base)
		expect(clone.network).not.toBe(base.network) // generator recipe: cloned
		expect(clone.workload).not.toBe(base.workload)
		expect(clone.workload.amount.params).not.toBe(base.workload.amount.params)
		expect(clone.workload.metrics).not.toBe(base.workload.metrics)
		expect(clone.conditions).not.toBe(base.conditions)
		expect(clone.conditions!.latency).not.toBe(base.conditions!.latency)
		expect(clone.budget).not.toBe(base.budget)
		expect(clone.consensus).not.toBe(base.consensus)
		expect(clone.consensus!.consensusMethod).not.toBe(base.consensus!.consensusMethod)
		expect(clone.trading).not.toBe(base.trading)
		expect(clone.trading!.callDue).not.toBe(base.trading!.callDue)
	})

	it('mutating each nested leaf on the clone does not touch the base', () => {
		const base = fullScenario()
		const clone = cloneSimScenario(base)
		clone.workload.amount.params.max = 999
		clone.workload.metrics!.push('junk')
		clone.workload.depth = 99
		;(clone.conditions!.latency as { min: number }).min = 999
		clone.conditions!.dropFraction = 0.99
		clone.budget!.initialBudgetMs = 999
		clone.consensus!.refuserFraction = 0.99
		;(clone.consensus!.consensusMethod as { thresholdNum: number }).thresholdNum = 99
		clone.consensusSeed = 999
		clone.entity = 'mutated'
		clone.trading!.relayMargin = 0.99
		clone.trading!.callDue!.balanceFraction = 0.99
		// A freshly-built identical scenario is the pristine reference: the base must still equal it.
		expect(base).toEqual(fullScenario())
	})

	it('keeps a materialised network BY REFERENCE (not deep-cloned)', () => {
		const network = line(4)
		const clone = cloneSimScenario({ network: { materialized: network }, workload: payment() })
		expect('materialized' in clone.network).toBe(true)
		expect((clone.network as { materialized: Network }).materialized).toBe(network)
	})
})

describe('applyVary — sets the varied leaf on the clone, leaves the base untouched', () => {
	it('sets the leaf on the resolved clone without mutating the base', () => {
		const base: SimScenario = { network: { materialized: line(3) }, workload: payment({ depth: 3 }) }
		const resolved = applyVary(base, [{ path: 'workload.depth', value: 7 }])
		expect(resolved.workload.depth).toBe(7)
		expect(base.workload.depth).toBe(3)
	})

	it('a discovery-style scenario (network + workload + entity only) keeps `entity` after applyVary', () => {
		// The discovery runner's actual entry point. Before the extraction its clone dropped `entity`; this pins
		// that a non-default entity now survives the per-cell clone on the discovery path.
		const base: SimScenario = { network: { materialized: line(3) }, workload: payment(), entity: 'real' }
		expect(applyVary(base, []).entity).toBe('real')
	})
})

describe('validateSweepSpec — exact messages for both runners’ prefix sets', () => {
	const DISCOVERY = { label: 'sim sweep', allowedVaryPrefixes: ['workload.'] }
	const CONSENSUS = { label: 'consensus sweep', allowedVaryPrefixes: ['workload.', 'conditions.', 'consensus.'] }

	const materialized = (vary: SimSweepSpec['vary']): SimSweepSpec => ({ base: { network: { materialized: line(3) }, workload: payment() }, vary, seeds: [1] })

	it('rejects an empty seeds array, labelled', () => {
		const spec: SimSweepSpec = { base: { network: { materialized: line(3) }, workload: payment() }, vary: [], seeds: [] }
		expect(() => validateSweepSpec(spec, DISCOVERY)).toThrow(/sim sweep: `seeds`/)
		expect(() => validateSweepSpec(spec, CONSENSUS)).toThrow(/consensus sweep: `seeds`/)
	})

	it('rejects a vary dimension with no values', () => {
		expect(() => validateSweepSpec(materialized([{ path: 'workload.depth', values: [] }]), DISCOVERY)).toThrow(/non-empty values array/)
	})

	it('discovery prefix set: the exact `workload.*` message the sim-runner suite asserts', () => {
		expect(() => validateSweepSpec(materialized([{ path: 'network.params.meanDegree', values: [1] }]), DISCOVERY)).toThrow(
			/sim sweep: vary path "network.params.meanDegree" must target workload\.\* for a materialized network/,
		)
	})

	it('consensus prefix set: the exact `workload./conditions./consensus.*` message the consensus-runner suite asserts', () => {
		expect(() => validateSweepSpec(materialized([{ path: 'network.params.meanDegree', values: [1] }]), CONSENSUS)).toThrow(
			/consensus sweep: vary path "network.params.meanDegree" must target workload\.\/conditions\.\/consensus\.\* for a materialized network/,
		)
	})

	it('consensus prefix set allows conditions.* and consensus.* paths', () => {
		expect(() => validateSweepSpec(materialized([{ path: 'conditions.dropFraction', values: [0, 0.5] }]), CONSENSUS)).not.toThrow()
		expect(() => validateSweepSpec(materialized([{ path: 'consensus.refuserFraction', values: [0.1] }]), CONSENSUS)).not.toThrow()
	})

	it('no prefix guard for a non-materialised (generator) network — a structural vary is allowed', () => {
		const spec: SimSweepSpec = {
			base: { network: { generator: 'uniform', params: { entityCount: 10, meanDegree: 2 }, capacity: { kind: 'unlimited' }, seed: 1 }, workload: payment() },
			vary: [{ path: 'network.params.meanDegree', values: [1, 2] }],
			seeds: [1],
		}
		expect(() => validateSweepSpec(spec, DISCOVERY)).not.toThrow()
	})
})
