import { voterSetRecordsToJsonLines } from '../serialize-voter-set-records.js'
import { runVoterSetSweep, runVoterSetSweepToArray, type VoterSetSpec } from './runner.js'

/** A small but non-trivial sweep: two cells × two seeds over a modest uniform network. */
function baseSpec(): VoterSetSpec {
	return {
		base: {
			network: { generator: 'uniform', params: { entityCount: 30, meanDegree: 4 }, capacity: { kind: 'unlimited' }, seed: 10 },
			workload: { queries: 20, amount: { dist: 'constant', params: { value: 1 } }, depth: 5, seed: 20 },
		},
		vary: [{ path: 'network.params.meanDegree', values: [3, 5] }],
		seeds: [1, 2],
		rules: [{ n: 1, Q: 1, label: 'single-referee' }, { n: 4, Q: 3, label: '3-of-4' }, { label: 'all-participants' }],
		tests: ['c7', 'split'],
		trust: ['partners', 'well-known', 'partners+well-known'],
		wellKnownFractions: [0.3, 0.1], // deliberately out of order — the runner sorts ascending
	}
}

describe('runVoterSetSweep — matrix shape and coords', () => {
	it('yields one record per (cell × seed × rule × test × trust × fraction)', () => {
		const records = runVoterSetSweepToArray(baseSpec())
		// 2 cells × 2 seeds × 3 rules × 2 tests × (partners[null] + well-known[2] + partners+well-known[2] = 5)
		expect(records).toHaveLength(2 * 2 * 3 * 2 * 5)
	})

	it('fraction-ignoring readings get null exactly once; well-known readings get a numeric fraction', () => {
		const records = runVoterSetSweepToArray(baseSpec())
		for (const r of records) {
			if (r.trust === 'partners') {
				expect(r.wellKnownFraction).toBeNull()
			} else {
				expect(r.wellKnownFraction).not.toBeNull()
				expect([0.1, 0.3]).toContain(r.wellKnownFraction)
			}
		}
		// A single (cell, seed, rule, test) group has exactly one `partners` record (fraction null).
		const partnersSingleCell = records.filter(
			(r) => r.params['network.params.meanDegree'] === 3 && r.seed === 1 && r.rule === 'single-referee' && r.test === 'c7' && r.trust === 'partners',
		)
		expect(partnersSingleCell).toHaveLength(1)
	})

	it('iterates well-known fractions ascending regardless of spec order', () => {
		const records = runVoterSetSweepToArray(baseSpec())
		const fractions = records
			.filter((r) => r.params['network.params.meanDegree'] === 3 && r.seed === 1 && r.rule === 'single-referee' && r.test === 'c7' && r.trust === 'well-known')
			.map((r) => r.wellKnownFraction)
		expect(fractions).toEqual([0.1, 0.3])
	})

	it('route-exists provenance is shared across all matrix cells of one (network cell, seed)', () => {
		const records = runVoterSetSweepToArray(baseSpec())
		const group = records.filter((r) => r.params['network.params.meanDegree'] === 5 && r.seed === 2)
		const routed = new Set(group.map((r) => r.metrics.routedCount))
		const exists = new Set(group.map((r) => r.metrics.routeExistsShare))
		expect(routed.size).toBe(1) // same routes drawn once, shared across the matrix
		expect(exists.size).toBe(1)
	})

	it('labels carry the generator and capacity kind; headline share stays in [0,1]', () => {
		const records = runVoterSetSweepToArray(baseSpec())
		for (const r of records) {
			expect(r.generator).toBe('uniform')
			expect(r.capacity).toBe('unlimited')
			expect(r.metrics.shareAcceptable).toBeGreaterThanOrEqual(0)
			expect(r.metrics.shareAcceptable).toBeLessThanOrEqual(1)
		}
	})
})

describe('runVoterSetSweep — determinism', () => {
	it('same spec + seeds ⇒ byte-identical JSON-lines', () => {
		const a = voterSetRecordsToJsonLines(runVoterSetSweepToArray(baseSpec()))
		const b = voterSetRecordsToJsonLines(runVoterSetSweepToArray(baseSpec()))
		expect(b).toBe(a)
	})

	it('is lazy — nothing runs until the generator is pulled', () => {
		const spec = { ...baseSpec(), seeds: [] } // invalid; would throw on first pull
		const gen = runVoterSetSweep(spec)
		expect(typeof gen.next).toBe('function') // constructing the generator did not throw
		expect(() => gen.next()).toThrow(/seeds/)
	})
})

describe('runVoterSetSweep — validation', () => {
	it('rejects empty required axes', () => {
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), seeds: [] })).toThrow(/seeds/)
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), rules: [] })).toThrow(/rules/)
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), tests: [] })).toThrow(/tests/)
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), trust: [] })).toThrow(/trust/)
	})

	it('rejects a vary dimension with no values', () => {
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), vary: [{ path: 'workload.depth', values: [] }] })).toThrow(/non-empty/)
	})

	it('requires wellKnownFractions when a well-known reading is present', () => {
		expect(() => runVoterSetSweepToArray({ ...baseSpec(), wellKnownFractions: [] })).toThrow(/wellKnownFractions/)
	})

	it('allows an empty fraction ladder when no reading uses well-known', () => {
		const spec: VoterSetSpec = { ...baseSpec(), trust: ['partners', 'partners-of-partners'], wellKnownFractions: [] }
		const records = runVoterSetSweepToArray(spec)
		expect(records.every((r) => r.wellKnownFraction === null)).toBe(true)
	})

	it('rejects a non-workload vary path for a materialized network', () => {
		const materialized: VoterSetSpec = {
			...baseSpec(),
			base: {
				network: { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } },
				workload: baseSpec().base.workload,
			},
			vary: [{ path: 'network.params.meanDegree', values: [1] }],
		}
		expect(() => runVoterSetSweepToArray(materialized)).toThrow(/workload\.\*/)
	})
})
