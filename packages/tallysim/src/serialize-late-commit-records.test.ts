import type { LiftTiming } from './sim/late-commit.js'
import type { LateCommitRunMetrics, LateCommitRunRecord } from './sim/late-commit-runner.js'
import {
	createLateCommitCsvAccumulator,
	lateCommitRecordToJsonLine,
	lateCommitRecordsToCsv,
	lateCommitRecordsToJsonLines,
	parseLateCommitJsonLine,
} from './serialize-late-commit-records.js'

/**
 * A full {@link LateCommitRunMetrics}: the nested {@link LateCommitSummary} (two `bySetting` rows — a sub-floor
 * `step = deliveryBound` and the formal floor `step = deliveryBound + 1`) plus the flat run scalars and the two
 * named-step convenience views. Every number distinct so the CSV column mapping is testable.
 */
const metrics: LateCommitRunMetrics = {
	committedLiftCount: 8,
	totalParticipants: 24,
	darkParticipantFraction: 3 / 24,
	darkLiftFraction: 2 / 8,
	bySetting: [
		{
			setting: { step: 100, grace: 0 },
			lateLiftFraction: 6 / 8,
			lateParticipantFraction: 10 / 24,
			lateByPosition: [
				{ position: 0, late: 0, total: 8 },
				{ position: 1, late: 6, total: 8 },
				{ position: 2, late: 4, total: 8 },
			],
		},
		{
			setting: { step: 101, grace: 0 },
			lateLiftFraction: 0,
			lateParticipantFraction: 0,
			lateByPosition: [
				{ position: 0, late: 0, total: 8 },
				{ position: 1, late: 0, total: 8 },
				{ position: 2, late: 0, total: 8 },
			],
		},
	],
	queryCount: 10,
	meanDegree: 2.4,
	largestComponentFraction: 0.9,
	deliveryBound: 100,
	attemptedLiftCount: 9,
	// subFloor mirrors bySetting[0] (step = deliveryBound), atFloor mirrors bySetting[last] (step = deliveryBound + 1).
	subFloor: { step: 100, lateLiftFraction: 6 / 8, lateParticipantFraction: 10 / 24 },
	atFloor: { step: 101, lateLiftFraction: 0, lateParticipantFraction: 0 },
	// The three reference latencies the step grid is keyed to (distinct so the CSV mapping is testable); max is
	// deliveryBound. referenceGrid is an array (JSON-lines only), two rows (one per reference) to prove it round-trips.
	references: { max: 100, median: 60, p95: 90 },
	referenceGrid: [
		{ reference: 'median', referenceMs: 60, multiple: 2, step: 120, lateLiftFraction: 4 / 8, lateParticipantFraction: 7 / 24 },
		{ reference: 'p95', referenceMs: 90, multiple: 2, step: 180, lateLiftFraction: 2 / 8, lateParticipantFraction: 3 / 24 },
	],
}

/** Two raw per-lift timings: one committed (with a dark seat at position 2) and one non-committed void. */
const timings: LiftTiming[] = [
	{
		transactionCode: 'tx-1',
		committed: true,
		decisionMs: 900,
		routeLength: 3,
		perParticipant: [
			{ position: 0, recvMs: 900 },
			{ position: 1, recvMs: 1000 },
			{ position: 2, recvMs: null },
		],
	},
	{
		transactionCode: 'tx-2',
		committed: false,
		decisionMs: null,
		routeLength: 2,
		perParticipant: [
			{ position: 0, recvMs: null },
			{ position: 1, recvMs: null },
		],
	},
]

const record: LateCommitRunRecord = {
	generator: 'scale-free',
	capacity: 'unlimited',
	params: { 'conditions.latency.value': 100, 'workload.depth': 6 },
	seed: 1,
	metrics,
	timings,
}

const otherRecord: LateCommitRunRecord = {
	generator: 'uniform',
	capacity: 'materialized',
	params: { 'conditions.latency.value': 200, 'workload.depth': 8 },
	seed: 2,
	metrics: { ...metrics, committedLiftCount: 10, darkLiftFraction: 0, darkParticipantFraction: 0 },
	timings: [],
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
	it('round-trips a finite record exactly, including the raw timings list', () => {
		const parsed = parseLateCommitJsonLine(lateCommitRecordToJsonLine(record))
		expect(parsed).toEqual(record)
		// The whole nested metrics (bySetting), the referenceGrid AND the raw timings ride on the line untouched.
		expect(parsed.timings).toEqual(timings)
		expect(parsed.metrics.bySetting).toHaveLength(2)
		expect(parsed.metrics.referenceGrid).toEqual(metrics.referenceGrid)
		expect(parsed.metrics.references).toEqual({ max: 100, median: 60, p95: 90 })
	})

	it('joins records newline-separated with no trailing newline', () => {
		const text = lateCommitRecordsToJsonLines([record, otherRecord])
		const lines = text.split('\n')
		expect(lines).toHaveLength(2)
		expect(parseLateCommitJsonLine(lines[1])).toEqual(otherRecord)
	})

	it('maps a non-finite top-level metric to JSON null', () => {
		const unbounded: LateCommitRunRecord = { ...record, metrics: { ...metrics, deliveryBound: Infinity } }
		const parsed = parseLateCommitJsonLine(lateCommitRecordToJsonLine(unbounded)) as unknown as {
			metrics: { deliveryBound: number | null }
		}
		expect(parsed.metrics.deliveryBound).toBeNull()
	})

	it('maps a non-finite nested named-step metric to JSON null', () => {
		const unbounded: LateCommitRunRecord = {
			...record,
			metrics: { ...metrics, atFloor: { ...metrics.atFloor, step: Infinity } },
		}
		const parsed = parseLateCommitJsonLine(lateCommitRecordToJsonLine(unbounded)) as unknown as {
			metrics: { atFloor: { step: number | null } }
		}
		expect(parsed.metrics.atFloor.step).toBeNull()
	})
})

describe('CSV summary', () => {
	it('emits a header and one row per record, labels then sorted params then seed then metrics', () => {
		const { header, rows } = parseCsv(lateCommitRecordsToCsv([record, otherRecord]))
		expect(rows).toHaveLength(2)
		expect(header.slice(0, 2)).toEqual(['generator', 'capacity'])
		// Varied param paths come after the two labels, sorted; then seed, then the metric columns.
		expect(header.indexOf('conditions.latency.value')).toBeLessThan(header.indexOf('workload.depth'))
		expect(header.indexOf('seed')).toBeLessThan(header.indexOf('queryCount'))
		expect(header.indexOf('queryCount')).toBeLessThan(header.indexOf('deliveryBound'))
	})

	it('emits the scalar metric columns in canonical order, sub-floor named rates before the formal floor', () => {
		const { header } = parseCsv(lateCommitRecordsToCsv([record]))
		for (const column of [
			'queryCount',
			'meanDegree',
			'largestComponentFraction',
			'deliveryBound',
			'attemptedLiftCount',
			'committedLiftCount',
			'totalParticipants',
			'darkParticipantFraction',
			'darkLiftFraction',
		]) {
			expect(header).toContain(column)
		}
		for (const suffix of ['step', 'lateLiftFraction', 'lateParticipantFraction']) {
			expect(header).toContain(`subFloor.${suffix}`)
			expect(header).toContain(`atFloor.${suffix}`)
		}
		// The three reference latencies are one-level-deep numeric objects, so they flatten to scalar columns.
		for (const suffix of ['max', 'median', 'p95']) {
			expect(header).toContain(`references.${suffix}`)
		}
		// Canonical order: the dark scalars, then the sub-floor named rates (step = deliveryBound), then the
		// formal-floor named rates (step = deliveryBound + 1), then the reference latencies last.
		expect(header.indexOf('darkLiftFraction')).toBeLessThan(header.indexOf('subFloor.step'))
		expect(header.indexOf('subFloor.lateParticipantFraction')).toBeLessThan(header.indexOf('atFloor.step'))
		expect(header.indexOf('atFloor.lateParticipantFraction')).toBeLessThan(header.indexOf('references.max'))
	})

	it('does NOT expand the nested bySetting / referenceGrid grids or the raw timings into columns', () => {
		const { header } = parseCsv(lateCommitRecordsToCsv([record]))
		// The flattener recurses through nested objects but skips arrays, so neither the per-setting deadline grid,
		// the reference late-rate grid, nor the per-lift timings leak into the CSV — all three are JSON-lines-only.
		for (const column of header) {
			expect(column.startsWith('bySetting')).toBe(false)
			expect(column.startsWith('referenceGrid')).toBe(false)
			expect(column.startsWith('timings')).toBe(false)
		}
	})

	it('writes the expected cell values', () => {
		const { rows } = parseCsv(lateCommitRecordsToCsv([record]))
		expect(rows[0]['generator']).toBe('scale-free')
		expect(rows[0]['deliveryBound']).toBe('100')
		expect(rows[0]['committedLiftCount']).toBe('8')
		expect(rows[0]['darkParticipantFraction']).toBe(String(3 / 24))
		expect(rows[0]['subFloor.lateLiftFraction']).toBe(String(6 / 8))
		expect(rows[0]['atFloor.lateParticipantFraction']).toBe('0')
		expect(rows[0]['references.max']).toBe('100')
		expect(rows[0]['references.median']).toBe('60')
		expect(rows[0]['references.p95']).toBe('90')
	})

	it('writes an empty cell for a non-finite metric', () => {
		const unbounded: LateCommitRunRecord = { ...record, metrics: { ...metrics, deliveryBound: Infinity } }
		const { rows } = parseCsv(lateCommitRecordsToCsv([unbounded]))
		expect(rows[0]['deliveryBound']).toBe('')
	})

	it('builds the same CSV through the streaming accumulator as the one-shot helper', () => {
		const accumulator = createLateCommitCsvAccumulator()
		accumulator.add(record)
		accumulator.add(otherRecord)
		expect(accumulator.toCsv()).toBe(lateCommitRecordsToCsv([record, otherRecord]))
	})
})
