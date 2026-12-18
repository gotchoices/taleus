/**
 * Unit tests for the pure trading-record serialisers (`serialize-trading-records.ts`): the JSONL
 * header/period round-trip, the non-finite → `null` (JSON) / empty-cell (CSV) convention, the derived rates
 * computed with the 0/0 → 0 guard, and the "absent profile bucket ⇒ zeros, never blanks" rule.
 */

import type { GenerationReport } from './population/generate.js'
import {
	parseTradingJsonLine,
	TRADING_CSV_BASE_COLUMNS,
	tradingCsvHeader,
	tradingHeaderToJsonLine,
	tradingRecordToCsvRow,
	tradingRecordToJsonLine,
	type TradingPeriodLine,
	type TradingRunHeader,
} from './serialize-trading-records.js'
import { summarizeTradingPeriod, type TradingPaymentAttempt, type TradingPeriodRecord } from './sim/trading-metrics.js'

/** A report that closes (the serialiser only ever carries it whole — its contents are opaque here). */
const REPORT: GenerationReport = { unmetPreferences: [], flowClosure: { closes: true, drainingProfiles: [] } }

/** A record whose metrics come from the real summariser, so every field is present and well-typed. */
function recordWith(attempts: TradingPaymentAttempt[], period = 0): TradingPeriodRecord {
	return { period, metrics: summarizeTradingPeriod(attempts, []), report: REPORT }
}

describe('JSONL header line', () => {
	it('round-trips the header, carrying the report when given', () => {
		const parsed = parseTradingJsonLine(tradingHeaderToJsonLine(7, 3, REPORT)) as TradingRunHeader
		expect(parsed).toEqual({ kind: 'trading-run', seed: 7, periods: 3, report: REPORT })
	})

	it('omits the report entirely (not null) when none is given — the 0-period artifact shape', () => {
		const line = tradingHeaderToJsonLine(0, 0)
		expect(line).not.toContain('report')
		expect(parseTradingJsonLine(line)).toEqual({ kind: 'trading-run', seed: 0, periods: 0 })
	})
})

describe('JSONL period line', () => {
	it('round-trips the period index and the full metrics', () => {
		const record = recordWith([{ kind: 'one-off', outcome: 'committed', profile: 'a', routeExisted: true }], 2)
		const parsed = parseTradingJsonLine(tradingRecordToJsonLine(record)) as TradingPeriodLine
		expect(parsed.kind).toBe('period')
		expect(parsed.period).toBe(2)
		expect(parsed.metrics.paymentsCommitted).toBe(1)
		expect(parsed.metrics.byProfile.a.paymentsCommitted).toBe(1)
	})

	it('maps a non-finite metric to JSON null (the package convention)', () => {
		const record = recordWith([])
		record.metrics.capacityStranded = Infinity
		const parsed = parseTradingJsonLine(tradingRecordToJsonLine(record)) as TradingPeriodLine
		expect(parsed.metrics.capacityStranded).toBeNull()
	})
})

describe('CSV row', () => {
	const cellAt = (row: string, column: string): string => row.split(',')[TRADING_CSV_BASE_COLUMNS.indexOf(column)]

	it('derives successRate / successGivenRouteRate with a 0/0 → 0 guard (never NaN)', () => {
		const empty = tradingRecordToCsvRow(recordWith([]), [])
		expect(cellAt(empty, 'successRate')).toBe('0') // 0 committed / 0 attempted
		expect(cellAt(empty, 'successGivenRouteRate')).toBe('0')
		const committed = tradingRecordToCsvRow(recordWith([{ kind: 'one-off', outcome: 'committed', routeExisted: true }]), [])
		expect(cellAt(committed, 'successRate')).toBe('1') // 1 / 1
		expect(cellAt(committed, 'successGivenRouteRate')).toBe('1')
	})

	it('writes a non-finite metric as an empty cell', () => {
		const record = recordWith([])
		record.metrics.capacityStranded = Infinity
		expect(cellAt(tradingRecordToCsvRow(record, []), 'capacityStranded')).toBe('')
	})

	it('emits zeros (not blanks) for a profile absent from the record\'s byProfile map', () => {
		const record = recordWith([{ kind: 'one-off', outcome: 'committed', profile: 'a' }])
		const header = tradingCsvHeader(['a', 'b']).split(',')
		const cells = tradingRecordToCsvRow(record, ['a', 'b']).split(',')
		// `b` has no bucket in the record, so every b.* column is the string "0", never empty.
		for (let i = 0; i < header.length; i++) {
			if (header[i].startsWith('b.')) {
				expect(cells[i]).toBe('0')
			}
		}
		expect(cells[header.indexOf('a.paymentsCommitted')]).toBe('1')
	})
})
