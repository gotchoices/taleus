import type { Network } from '../model.js'
import { voterSetPolicyRecordsToJsonLines } from '../serialize-voter-set-policy-records.js'
import type { VoterSetRunMetrics } from './metrics.js'
import { runVoterSetSweepToArray, type VoterSetRunRecord, type VoterSetSpec } from './runner.js'
import {
	runVoterSetPolicySweep,
	runVoterSetPolicySweepToArray,
	type VoterSetPolicyRunRecord,
	type VoterSetPolicySpec,
} from './policy-runner.js'

/** A small but non-trivial policy sweep: two cells × two seeds over a modest uniform network, three policies. */
function baseSpec(): VoterSetPolicySpec {
	return {
		base: {
			network: { generator: 'uniform', params: { entityCount: 30, meanDegree: 4 }, capacity: { kind: 'unlimited' }, seed: 10 },
			workload: { queries: 20, amount: { dist: 'constant', params: { value: 1 } }, depth: 5, seed: 20 },
		},
		vary: [{ path: 'network.params.meanDegree', values: [3, 5] }],
		seeds: [1, 2],
		rules: [{ n: 4, Q: 3, label: '3-of-4' }, { n: 7, Q: 5, label: '5-of-7' }],
		tests: ['c7', 'split'],
		trust: ['partners', 'well-known', 'partners+well-known'],
		wellKnownFractions: [0.3, 0.1], // deliberately out of order — the runner sorts ascending
		policies: [{ policy: 'minimal' }, { policy: 'share-cap', k: 0.2 }, { policy: 'rotating-panel', mode: 'uniform' }],
	}
}

describe('runVoterSetPolicySweep — matrix shape and coords', () => {
	it('yields one record per (cell × seed × rule × test × trust × fraction × policy)', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		// 2 cells × 2 seeds × 2 rules × 2 tests × (partners[null] + well-known[2] + partners+well-known[2] = 5) × 3 policies.
		expect(records).toHaveLength(2 * 2 * 2 * 2 * 5 * 3)
	})

	it('populates policy / capK / panelMode columns per policy kind', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		for (const r of records) {
			if (r.policy === 'minimal') {
				expect(r.capK).toBeNull()
				expect(r.panelMode).toBeNull()
			} else if (r.policy === 'share-cap') {
				expect(r.capK).toBe(0.2)
				expect(r.panelMode).toBeNull()
			} else if (r.policy === 'rotating-panel') {
				expect(r.capK).toBeNull()
				expect(r.panelMode).toBe('uniform')
			} else {
				throw new Error(`unexpected policy ${r.policy}`)
			}
		}
	})

	it('fraction-ignoring readings get null exactly once per policy; well-known readings get a numeric fraction', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		for (const r of records) {
			if (r.trust === 'partners') {
				expect(r.wellKnownFraction).toBeNull()
			} else {
				expect([0.1, 0.3]).toContain(r.wellKnownFraction)
			}
		}
		// A single (cell, seed, rule, test, policy) group has exactly one `partners` record (fraction null).
		const partnersGroup = records.filter(
			(r) =>
				r.params['network.params.meanDegree'] === 3 &&
				r.seed === 1 &&
				r.rule === '3-of-4' &&
				r.test === 'c7' &&
				r.trust === 'partners' &&
				r.policy === 'minimal',
		)
		expect(partnersGroup).toHaveLength(1)
	})

	it('route-exists provenance is shared across all matrix cells of one (network cell, seed)', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		const group = records.filter((r) => r.params['network.params.meanDegree'] === 5 && r.seed === 2)
		const routed = new Set(group.map((r) => r.metrics.routedCount))
		const exists = new Set(group.map((r) => r.metrics.routeExistsShare))
		expect(routed.size).toBe(1) // same routes drawn once, shared across the matrix
		expect(exists.size).toBe(1)
	})

	it('labels carry the generator and capacity kind; headline share stays in [0,1]', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		for (const r of records) {
			expect(r.generator).toBe('uniform')
			expect(r.capacity).toBe('unlimited')
			expect(r.metrics.shareAcceptable).toBeGreaterThanOrEqual(0)
			expect(r.metrics.shareAcceptable).toBeLessThanOrEqual(1)
		}
	})
})

describe('runVoterSetPolicySweep — fixed iteration order', () => {
	it('policy is innermost, fractions ascending, partners once with null', () => {
		const records = runVoterSetPolicySweepToArray(baseSpec())
		// The (rule=3-of-4, test=c7) slice of the first (cell, seed), as (trust, fraction, policy) tuples.
		const slice = records
			.filter(
				(r) => r.params['network.params.meanDegree'] === 3 && r.seed === 1 && r.rule === '3-of-4' && r.test === 'c7',
			)
			.map((r) => [r.trust, r.wellKnownFraction, r.policy] as const)
		expect(slice).toEqual([
			['partners', null, 'minimal'],
			['partners', null, 'share-cap'],
			['partners', null, 'rotating-panel'],
			['well-known', 0.1, 'minimal'],
			['well-known', 0.1, 'share-cap'],
			['well-known', 0.1, 'rotating-panel'],
			['well-known', 0.3, 'minimal'],
			['well-known', 0.3, 'share-cap'],
			['well-known', 0.3, 'rotating-panel'],
			['partners+well-known', 0.1, 'minimal'],
			['partners+well-known', 0.1, 'share-cap'],
			['partners+well-known', 0.1, 'rotating-panel'],
			['partners+well-known', 0.3, 'minimal'],
			['partners+well-known', 0.3, 'share-cap'],
			['partners+well-known', 0.3, 'rotating-panel'],
		])
	})
})

describe('runVoterSetPolicySweep — determinism', () => {
	it('same spec + seeds ⇒ byte-identical JSON-lines (incl. rotating-panel draws and share-cap choices)', () => {
		const a = voterSetPolicyRecordsToJsonLines(runVoterSetPolicySweepToArray(baseSpec()))
		const b = voterSetPolicyRecordsToJsonLines(runVoterSetPolicySweepToArray(baseSpec()))
		expect(b).toBe(a)
	})

	it('a rotating-panel / least-used sweep is also reproducible', () => {
		const spec: VoterSetPolicySpec = {
			...baseSpec(),
			policies: [{ policy: 'rotating-panel', mode: 'least-used' }, { policy: 'mixed' }],
		}
		const a = voterSetPolicyRecordsToJsonLines(runVoterSetPolicySweepToArray(spec))
		const b = voterSetPolicyRecordsToJsonLines(runVoterSetPolicySweepToArray(spec))
		expect(b).toBe(a)
	})

	it('is lazy — nothing runs until the generator is pulled', () => {
		const spec = { ...baseSpec(), seeds: [] } // invalid; would throw on first pull
		const gen = runVoterSetPolicySweep(spec)
		expect(typeof gen.next).toBe('function') // constructing the generator did not throw
		expect(() => gen.next()).toThrow(/seeds/)
	})
})

describe('runVoterSetPolicySweep — validation', () => {
	it('rejects empty required axes (incl. policies)', () => {
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), seeds: [] })).toThrow(/seeds/)
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), rules: [] })).toThrow(/rules/)
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), tests: [] })).toThrow(/tests/)
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), trust: [] })).toThrow(/trust/)
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), policies: [] })).toThrow(/policies/)
	})

	it('rejects the all-participants rule (it has no selection freedom)', () => {
		const spec = { ...baseSpec(), rules: [{ label: 'all-participants' } as unknown as VoterSetPolicySpec['rules'][number]] }
		expect(() => runVoterSetPolicySweepToArray(spec)).toThrow(/all-participants/)
	})

	it('rejects a share-cap k outside (0, 1]', () => {
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), policies: [{ policy: 'share-cap', k: 0 }] })).toThrow(/k must be in/)
		expect(() => runVoterSetPolicySweepToArray({ ...baseSpec(), policies: [{ policy: 'share-cap', k: 1.5 }] })).toThrow(/k must be in/)
	})

	it('rejects an unknown rotating-panel mode', () => {
		const spec = {
			...baseSpec(),
			policies: [{ policy: 'rotating-panel', mode: 'bogus' } as unknown as VoterSetPolicySpec['policies'][number]],
		}
		expect(() => runVoterSetPolicySweepToArray(spec)).toThrow(/mode must be/)
	})

	it('rejects a non-workload vary path for a materialized network', () => {
		const materialized: VoterSetPolicySpec = {
			...baseSpec(),
			base: {
				network: { materialized: { entityCount: 2, tallies: [], meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 } } },
				workload: baseSpec().base.workload,
			},
			vary: [{ path: 'network.params.meanDegree', values: [1] }],
		}
		expect(() => runVoterSetPolicySweepToArray(materialized)).toThrow(/workload\.\*/)
	})
})

describe('runVoterSetPolicySweep — degenerate tiny network', () => {
	/** A one-entity materialized network: no distinct (from,to) pair exists, so every drawn payment is a no-route. */
	function soloNetwork(): Network {
		return { entityCount: 1, tallies: [], meta: { generator: 'handwired', params: {}, seed: 0, formatVersion: 1 } }
	}

	it('a zero-routed cell yields zeroed metrics, never a throw', () => {
		const spec: VoterSetPolicySpec = {
			base: { network: { materialized: soloNetwork() }, workload: baseSpec().base.workload },
			vary: [],
			seeds: [1],
			rules: [{ n: 4, Q: 3, label: '3-of-4' }],
			tests: ['c7'],
			trust: ['well-known'],
			wellKnownFractions: [0.2],
			policies: [{ policy: 'minimal' }, { policy: 'share-cap', k: 0.1 }, { policy: 'rotating-panel', mode: 'least-used' }, { policy: 'mixed' }],
		}
		const records = runVoterSetPolicySweepToArray(spec)
		expect(records).toHaveLength(4) // one per policy
		for (const r of records) {
			expect(r.metrics.routedCount).toBe(0)
			expect(r.metrics.noRouteCount).toBe(spec.base.workload.queries)
			expect(r.metrics.shareAcceptable).toBe(0)
			expect(r.metrics.voterLoad.count).toBe(0)
			expect(r.metrics.collusionExposure).toBe(0)
			expect(r.metrics.acceptableByLength).toEqual([])
		}
	})
})

describe('runVoterSetPolicySweep — minimal cross-checks the baseline runner', () => {
	/** The subset of fields the policy metrics inherit from the baseline VoterSetRunMetrics. */
	function baseFields(m: VoterSetRunMetrics): Partial<VoterSetRunMetrics> {
		const { routedCount, noRouteCount, routeExistsShare, shareAcceptable, acceptableByLength, composition, concentration } = m
		return { routedCount, noRouteCount, routeExistsShare, shareAcceptable, acceptableByLength, composition, concentration }
	}

	it('the minimal policy reproduces the existence engine exactly on the same base', () => {
		const policySpec: VoterSetPolicySpec = { ...baseSpec(), policies: [{ policy: 'minimal' }] }
		const policyRecords = runVoterSetPolicySweepToArray(policySpec)

		const baselineSpec: VoterSetSpec = {
			base: policySpec.base,
			vary: policySpec.vary,
			seeds: policySpec.seeds,
			rules: policySpec.rules, // choosing rules are valid VoterSetRuleSpec entries
			tests: policySpec.tests,
			trust: policySpec.trust,
			wellKnownFractions: policySpec.wellKnownFractions,
		}
		const baselineRecords = runVoterSetSweepToArray(baselineSpec)

		const keyOf = (r: VoterSetPolicyRunRecord | VoterSetRunRecord): string =>
			`${r.params['network.params.meanDegree']}|${r.seed}|${r.rule}|${r.test}|${r.trust}|${r.wellKnownFraction}`
		const baseline = new Map(baselineRecords.map((r) => [keyOf(r), r]))

		expect(policyRecords.length).toBe(baselineRecords.length)
		let routedSeen = 0
		for (const pr of policyRecords) {
			const br = baseline.get(keyOf(pr))
			expect(br).toBeDefined()
			expect(baseFields(pr.metrics)).toEqual(baseFields((br as VoterSetRunRecord).metrics))
			routedSeen += pr.metrics.routedCount
		}
		// Guard the cross-check against being trivially satisfied by an all-no-route sweep.
		expect(routedSeen).toBeGreaterThan(0)
	})
})
