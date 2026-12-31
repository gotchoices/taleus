import type { DistributionSummary } from './metrics.js'
import {
	createVoterSetPolicyCsvAccumulator,
	parseVoterSetPolicyJsonLine,
	voterSetPolicyRecordToJsonLine,
	voterSetPolicyRecordsToCsv,
	voterSetPolicyRecordsToJsonLines,
} from './serialize-voter-set-policy-records.js'
import type { VoterSetPolicyRunMetrics } from './voter-set/policy-metrics.js'
import type { VoterSetPolicyRunRecord } from './voter-set/policy-runner.js'

/** A DistributionSummary with distinct numbers so the CSV sub-column mapping is testable. */
function dist(count: number, mean: number): DistributionSummary {
	return { count, mean, min: 0, max: 2, p50: 1, p90: 2, p99: 2 }
}

const metrics: VoterSetPolicyRunMetrics = {
	routedCount: 8,
	noRouteCount: 2,
	routeExistsShare: 8 / 10,
	shareAcceptable: 5 / 8,
	acceptableByLength: [
		{ length: 2, routed: 3, acceptable: 3, share: 1 },
		{ length: 3, routed: 5, acceptable: 2, share: 2 / 5 },
	],
	composition: {
		onRoute: dist(5, 1.2),
		outsider: dist(5, 0.8),
		wellKnown: dist(5, 0.4),
	},
	concentration: { distinctVoters: 6, topVoterShare: 0.75, votersCovering50: 1, votersCovering90: 5 },
	voterLoad: dist(6, 1.5),
	collusionCoalitionSize: 2,
	collusionExposure: 0.5,
}

/** A share-cap record: capK set, panelMode null. */
const record: VoterSetPolicyRunRecord = {
	generator: 'uniform',
	capacity: 'unlimited',
	params: { 'network.params.meanDegree': 4, 'workload.depth': 8 },
	seed: 1,
	rule: '3-of-4',
	test: 'c7',
	trust: 'well-known',
	wellKnownFraction: 0.1,
	policy: 'share-cap',
	capK: 0.2,
	panelMode: null,
	metrics,
}

/** A fraction-ignoring reading under the rotating-panel policy: wellKnownFraction + capK null, panelMode set. */
const panelRecord: VoterSetPolicyRunRecord = {
	...record,
	seed: 2,
	rule: '5-of-7',
	trust: 'partners',
	wellKnownFraction: null,
	policy: 'rotating-panel',
	capK: null,
	panelMode: 'least-used',
}

/** Parse a CSV string into a header + array of row objects. */
function parseCsv(csv: string): { header: string[]; rows: Record<string, string>[] } {
	const lines = csv.split('\n')
	const header = lines[0].split(',')
	const rows = lines.slice(1).map((line) => {
		const cells = line.split(',')
		const row: Record<string, string> = {}
		header.forEach((column, i) => (row[column] = cells[i]))
		return row
	})
	return { header, rows }
}

describe('JSON-lines', () => {
	it('round-trips a finite record exactly, including the coords, arrays and collusion fields', () => {
		const parsed = parseVoterSetPolicyJsonLine(voterSetPolicyRecordToJsonLine(record))
		expect(parsed).toEqual(record)
		expect(parsed.policy).toBe('share-cap')
		expect(parsed.capK).toBe(0.2)
		expect(parsed.panelMode).toBeNull()
		expect(parsed.metrics.collusionExposure).toBe(0.5)
		expect(parsed.metrics.voterLoad).toEqual(dist(6, 1.5))
		expect(parsed.metrics.acceptableByLength).toEqual(metrics.acceptableByLength)
	})

	it('round-trips a null wellKnownFraction / capK and a set panelMode', () => {
		const parsed = parseVoterSetPolicyJsonLine(voterSetPolicyRecordToJsonLine(panelRecord))
		expect(parsed).toEqual(panelRecord)
		expect(parsed.wellKnownFraction).toBeNull()
		expect(parsed.capK).toBeNull()
		expect(parsed.panelMode).toBe('least-used')
	})

	it('joins records newline-separated with no trailing newline', () => {
		const lines = voterSetPolicyRecordsToJsonLines([record, panelRecord]).split('\n')
		expect(lines).toHaveLength(2)
		expect(parseVoterSetPolicyJsonLine(lines[1])).toEqual(panelRecord)
	})

	it('maps a non-finite nested metric to JSON null', () => {
		const unbounded: VoterSetPolicyRunRecord = {
			...record,
			metrics: { ...metrics, voterLoad: dist(6, Infinity) },
		}
		const parsed = parseVoterSetPolicyJsonLine(voterSetPolicyRecordToJsonLine(unbounded)) as unknown as {
			metrics: { voterLoad: { mean: number | null } }
		}
		expect(parsed.metrics.voterLoad.mean).toBeNull()
	})
})

describe('CSV summary', () => {
	it('places the seven coord columns after seed and before the metric columns, in order', () => {
		const { header } = parseCsv(voterSetPolicyRecordsToCsv([record]))
		expect(header.slice(0, 2)).toEqual(['generator', 'capacity'])
		expect(header.indexOf('network.params.meanDegree')).toBeLessThan(header.indexOf('workload.depth'))
		expect(header.indexOf('workload.depth')).toBeLessThan(header.indexOf('seed'))
		const coords = ['rule', 'test', 'trust', 'wellKnownFraction', 'policy', 'capK', 'panelMode']
		expect(header.indexOf('seed')).toBeLessThan(header.indexOf(coords[0]))
		for (let i = 0; i + 1 < coords.length; i++) {
			expect(header.indexOf(coords[i])).toBeLessThan(header.indexOf(coords[i + 1]))
		}
		expect(header.indexOf('panelMode')).toBeLessThan(header.indexOf('routedCount'))
	})

	it('flattens the composition + voterLoad distributions, the concentration and collusion scalars', () => {
		const { header } = parseCsv(voterSetPolicyRecordsToCsv([record]))
		for (const dim of ['onRoute', 'outsider', 'wellKnown']) {
			for (const stat of ['count', 'mean', 'min', 'max', 'p50', 'p90', 'p99']) {
				expect(header).toContain(`composition.${dim}.${stat}`)
			}
		}
		for (const stat of ['count', 'mean', 'min', 'max', 'p50', 'p90', 'p99']) {
			expect(header).toContain(`voterLoad.${stat}`)
		}
		for (const scalar of ['distinctVoters', 'topVoterShare', 'votersCovering50', 'votersCovering90']) {
			expect(header).toContain(`concentration.${scalar}`)
		}
		expect(header).toContain('collusionExposure')
		expect(header).toContain('collusionCoalitionSize')
		// Canonical order: composition → voterLoad → concentration → collusion.
		expect(header.indexOf('composition.wellKnown.p99')).toBeLessThan(header.indexOf('voterLoad.count'))
		expect(header.indexOf('voterLoad.p99')).toBeLessThan(header.indexOf('concentration.distinctVoters'))
		expect(header.indexOf('concentration.votersCovering90')).toBeLessThan(header.indexOf('collusionExposure'))
		expect(header.indexOf('collusionExposure')).toBeLessThan(header.indexOf('collusionCoalitionSize'))
	})

	it('does NOT expand the acceptableByLength array into columns (JSON-lines only)', () => {
		const { header } = parseCsv(voterSetPolicyRecordsToCsv([record]))
		for (const column of header) {
			expect(column.startsWith('acceptableByLength')).toBe(false)
		}
	})

	it('writes the expected cell values, incl. the policy coords and collusion scalars', () => {
		const { rows } = parseCsv(voterSetPolicyRecordsToCsv([record]))
		expect(rows[0]['rule']).toBe('3-of-4')
		expect(rows[0]['policy']).toBe('share-cap')
		expect(rows[0]['capK']).toBe('0.2')
		expect(rows[0]['panelMode']).toBe('') // null → empty cell
		expect(rows[0]['shareAcceptable']).toBe(String(5 / 8))
		expect(rows[0]['voterLoad.mean']).toBe('1.5')
		expect(rows[0]['collusionExposure']).toBe('0.5')
		expect(rows[0]['collusionCoalitionSize']).toBe('2')
	})

	it('writes empty cells for a null wellKnownFraction and a null capK (rotating-panel)', () => {
		const { rows } = parseCsv(voterSetPolicyRecordsToCsv([panelRecord]))
		expect(rows[0]['wellKnownFraction']).toBe('')
		expect(rows[0]['capK']).toBe('')
		expect(rows[0]['policy']).toBe('rotating-panel')
		expect(rows[0]['panelMode']).toBe('least-used')
	})

	it('builds the same CSV through the streaming accumulator as the one-shot helper', () => {
		const accumulator = createVoterSetPolicyCsvAccumulator()
		accumulator.add(record)
		accumulator.add(panelRecord)
		expect(accumulator.toCsv()).toBe(voterSetPolicyRecordsToCsv([record, panelRecord]))
	})
})
