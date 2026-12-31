import type { SimScenario, SimSweepSpec } from '../scenario.js'
import { validateConsensusSpec, validateMedium } from '../scenario.js'
import { requiredCapabilities } from '../world/capability.js'
import { runConsensusSweepToArray } from './consensus-runner.js'
import { runSimSweepToArray } from './sim-runner.js'

/** A small scale-free network, unlimited capacity, 100 ms per tally. */
function base(medium: 'message' | 'record'): SimScenario {
	return {
		network: { generator: 'scale-free', params: { entityCount: 20, edgesPerNode: 2 }, capacity: { kind: 'unlimited' }, seed: 1000 },
		workload: { kind: 'payment', queries: 8, amount: { dist: 'constant', params: { value: 10 } }, depth: 4, seed: 2000 },
		conditions: { latency: { kind: 'constant', value: 100 } },
		conditionsSeed: 3000,
		medium,
	}
}

const sweep = (scenario: SimScenario): SimSweepSpec => ({ base: scenario, vary: [], seeds: [1, 2] })

const settling = (scenario: SimScenario): SimScenario => ({ ...scenario, consensus: { path: 'settlement', ruleSet: { name: 'payee-decides' } } })

describe('sweeps on the record medium', () => {
	test('the discovery sweep finds a route exactly where the oracle says one exists, as the message medium does', async () => {
		const [message, record] = await Promise.all([runSimSweepToArray(sweep(base('message'))), runSimSweepToArray(sweep(base('record')))])
		for (let i = 0; i < record.length; i++) {
			expect(record[i].metrics.falseFoundCount).toBe(0)
			expect(record[i].metrics.routeExistsCount).toBe(message[i].metrics.routeExistsCount)
			expect(record[i].metrics.foundCount).toBe(message[i].metrics.foundCount)
			// A search on records spreads to its full depth: every query travels at most `depth` tallies.
			expect(record[i].metrics.roundsUsed.max).toBeLessThanOrEqual(4)
		}
	})

	test('the consensus sweep commits every lift it starts on clean links, booking what the message medium books', async () => {
		const [message, record] = await Promise.all([
			runConsensusSweepToArray(sweep(settling(base('message')))),
			runConsensusSweepToArray(sweep(settling(base('record')))),
		])
		for (let i = 0; i < record.length; i++) {
			const [m, r] = [message[i].metrics, record[i].metrics]
			expect([r.liftCount, r.commitCount, r.recordedTotal]).toEqual([m.liftCount, m.commitCount, m.recordedTotal])
			expect(r.pCommitGivenFound).toBe(1)
			expect(r.settlement).toEqual({ ...m.settlement, logLineCount: 0 })
		}
	})

	test('a dropped tally carries no search record, so every lift started on the record medium commits', async () => {
		const dropped = settling({ ...base('record'), conditions: { latency: { kind: 'constant', value: 100 }, dropFraction: 0.3 } })
		for (const { metrics } of await runConsensusSweepToArray(sweep(dropped))) {
			expect(metrics.commitCount).toBe(metrics.liftCount)
		}
	})
})

describe('the record medium is refused where it does not run', () => {
	test('a consensus block on the legacy path, a clearing workload and a round budget', () => {
		const record = base('record')
		expect(() => validateMedium({ ...record, consensus: {} })).toThrow(/consensus.path "settlement"/)
		expect(() => validateMedium({ ...record, workload: { ...record.workload, kind: 'clearing' } })).toThrow(/payment workloads only/)
		expect(() => validateMedium({ ...record, budget: { initialBudgetMs: 1000 } })).toThrow(/round budget/)
		expect(() => validateMedium({ ...record, medium: 'carrier-pigeon' as never })).toThrow(/"message" or "record"/)
		expect(() => validateMedium(settling(record))).not.toThrow()
		expect(() => validateMedium({ ...base('message'), search: { ends: 'both' } })).toThrow(/record medium/)
		expect(() => validateMedium({ ...record, search: { ends: 'all' as never } })).toThrow(/search.ends/)
		expect(() => validateMedium({ ...record, search: { spread: { forward: 0 } } })).toThrow(/search.spread.forward/)
		expect(() => validateMedium({ ...record, search: { ends: 'both+partners', spread: { forward: 2, reverse: 2 } } })).not.toThrow()
	})

	test('the bad-actor fractions run on the record medium; the voter knobs do not', () => {
		const record = settling(base('record'))
		const withConsensus = (consensus: object): SimScenario => ({ ...record, consensus: { ...record.consensus, ...consensus } })
		expect(() => validateConsensusSpec(withConsensus({ refuserFraction: 0.1, deadbeatFraction: 0.1 }).consensus, 'record')).not.toThrow()
		expect(() => validateConsensusSpec(withConsensus({ refuserFraction: 0.1 }).consensus, 'message')).toThrow(/legacy-only/)
		expect(() => validateConsensusSpec(withConsensus({ voterNomination: 'well-known' }).consensus, 'record')).toThrow(/voterNomination is legacy-only/)
	})

	test('it needs the record-medium capability in place of the message medium consensus capabilities', () => {
		const needs = requiredCapabilities(settling(base('record')))
		expect(needs.has('record-medium')).toBe(true)
		expect(needs.has('settlement')).toBe(false)
		expect(needs.has('consensus-commit')).toBe(false)
	})
})
