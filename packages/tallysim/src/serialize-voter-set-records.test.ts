import type { DistributionSummary } from './metrics.js'
import {
	createVoterSetCsvAccumulator,
	parseVoterSetJsonLine,
	voterSetRecordToJsonLine,
	voterSetRecordsToCsv,
	voterSetRecordsToJsonLines,
} from './serialize-voter-set-records.js'
import type { VoterSetRunMetrics } from './voter-set/metrics.js'
import type { VoterSetRunRecord } from './voter-set/runner.js'

/** A DistributionSummary with distinct numbers so the CSV sub-column mapping is testable. */
function dist(count: number, mean: number): DistributionSummary {
	return { count, mean, min: 0, max: 2, p50: 1, p90: 2, p99: 2 }
}

const metrics: VoterSetRunMetrics = {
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
}

const record: VoterSetRunRecord = {
	generator: 'uniform',
	capacity: 'unlimited',
	params: { 'network.params.meanDegree': 4, 'workload.depth': 8 },
	seed: 1,
	rule: '3-of-4',
	test: 'c7',
	trust: 'well-known',
	wellKnownFraction: 0.1,
	metrics,
}

/** A fraction-ignoring reading: the `partners` reading carries `wellKnownFraction: null`. */
const nullFractionRecord: VoterSetRunRecord = {
	...record,
	seed: 2,
	rule: 'single-referee',
	trust: 'partners',
	wellKnownFraction: null,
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
	it('round-trips a finite record exactly, including the coords and the acceptableByLength array', () => {
		const parsed = parseVoterSetJsonLine(voterSetRecordToJsonLine(record))
		expect(parsed).toEqual(record)
		expect(parsed.rule).toBe('3-of-4')
		expect(parsed.wellKnownFraction).toBe(0.1)
		expect(parsed.metrics.acceptableByLength).toEqual(metrics.acceptableByLength)
		expect(parsed.metrics.composition.onRoute).toEqual(dist(5, 1.2))
	})

	it('round-trips a null wellKnownFraction (JSON null stays null)', () => {
		const parsed = parseVoterSetJsonLine(voterSetRecordToJsonLine(nullFractionRecord))
		expect(parsed).toEqual(nullFractionRecord)
		expect(parsed.wellKnownFraction).toBeNull()
	})

	it('joins records newline-separated with no trailing newline', () => {
		const lines = voterSetRecordsToJsonLines([record, nullFractionRecord]).split('\n')
		expect(lines).toHaveLength(2)
		expect(parseVoterSetJsonLine(lines[1])).toEqual(nullFractionRecord)
	})

	it('maps a non-finite nested composition metric to JSON null', () => {
		const unbounded: VoterSetRunRecord = {
			...record,
			metrics: { ...metrics, composition: { ...metrics.composition, onRoute: dist(5, Infinity) } },
		}
		const parsed = parseVoterSetJsonLine(voterSetRecordToJsonLine(unbounded)) as unknown as {
			metrics: { composition: { onRoute: { mean: number | null } } }
		}
		expect(parsed.metrics.composition.onRoute.mean).toBeNull()
	})
})

describe('CSV summary', () => {
	it('places the four coord columns after seed and before the metric columns', () => {
		const { header } = parseCsv(voterSetRecordsToCsv([record]))
		expect(header.slice(0, 2)).toEqual(['generator', 'capacity'])
		// params sorted, then seed, then the pinned coords, then metrics.
		expect(header.indexOf('network.params.meanDegree')).toBeLessThan(header.indexOf('workload.depth'))
		expect(header.indexOf('workload.depth')).toBeLessThan(header.indexOf('seed'))
		expect(header.indexOf('seed')).toBeLessThan(header.indexOf('rule'))
		for (const [a, b] of [['rule', 'test'], ['test', 'trust'], ['trust', 'wellKnownFraction']]) {
			expect(header.indexOf(a)).toBeLessThan(header.indexOf(b))
		}
		expect(header.indexOf('wellKnownFraction')).toBeLessThan(header.indexOf('routedCount'))
	})

	it('flattens the three composition distributions and the concentration scalars', () => {
		const { header } = parseCsv(voterSetRecordsToCsv([record]))
		for (const dim of ['onRoute', 'outsider', 'wellKnown']) {
			for (const stat of ['count', 'mean', 'min', 'max', 'p50', 'p90', 'p99']) {
				expect(header).toContain(`composition.${dim}.${stat}`)
			}
		}
		for (const scalar of ['distinctVoters', 'topVoterShare', 'votersCovering50', 'votersCovering90']) {
			expect(header).toContain(`concentration.${scalar}`)
		}
		// Canonical order within metrics.
		expect(header.indexOf('shareAcceptable')).toBeLessThan(header.indexOf('composition.onRoute.count'))
		expect(header.indexOf('composition.wellKnown.p99')).toBeLessThan(header.indexOf('concentration.distinctVoters'))
	})

	it('does NOT expand the acceptableByLength array into columns (JSON-lines only)', () => {
		const { header } = parseCsv(voterSetRecordsToCsv([record]))
		for (const column of header) {
			expect(column.startsWith('acceptableByLength')).toBe(false)
		}
	})

	it('writes the expected cell values, incl. nested composition and the coords', () => {
		const { rows } = parseCsv(voterSetRecordsToCsv([record]))
		expect(rows[0]['rule']).toBe('3-of-4')
		expect(rows[0]['test']).toBe('c7')
		expect(rows[0]['trust']).toBe('well-known')
		expect(rows[0]['wellKnownFraction']).toBe('0.1')
		expect(rows[0]['shareAcceptable']).toBe(String(5 / 8))
		expect(rows[0]['composition.onRoute.count']).toBe('5')
		expect(rows[0]['composition.onRoute.mean']).toBe('1.2')
		expect(rows[0]['concentration.topVoterShare']).toBe('0.75')
		expect(rows[0]['concentration.votersCovering90']).toBe('5')
	})

	it('writes an empty cell for a null wellKnownFraction', () => {
		const { rows } = parseCsv(voterSetRecordsToCsv([nullFractionRecord]))
		expect(rows[0]['wellKnownFraction']).toBe('')
		expect(rows[0]['trust']).toBe('partners')
	})

	it('writes an empty cell for a non-finite metric', () => {
		const unbounded: VoterSetRunRecord = {
			...record,
			metrics: { ...metrics, composition: { ...metrics.composition, onRoute: dist(5, Infinity) } },
		}
		const { rows } = parseCsv(voterSetRecordsToCsv([unbounded]))
		expect(rows[0]['composition.onRoute.mean']).toBe('')
	})

	it('builds the same CSV through the streaming accumulator as the one-shot helper', () => {
		const accumulator = createVoterSetCsvAccumulator()
		accumulator.add(record)
		accumulator.add(nullFractionRecord)
		expect(accumulator.toCsv()).toBe(voterSetRecordsToCsv([record, nullFractionRecord]))
	})
})
