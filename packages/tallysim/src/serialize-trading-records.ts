/**
 * Output serialisers for trading-run {@link TradingPeriodRecord}s — **pure string functions, no filesystem**,
 * the trading-tier counterpart to `serialize-sim-records.ts`. A trading run is a time SERIES (one record per
 * period of one run), not a sweep of independent runs, so it does not reuse the `MetricsRecord` provenance
 * shape; instead the JSON-lines file is:
 *
 * - one **header** line (`kind: 'trading-run'`) carrying the run seed, the period count and the profiled
 *   generator's {@link GenerationReport} — so a non-closing mix (`report.flowClosure`) is visible in the
 *   artifact without any other file; then
 * - one **period** line (`kind: 'period'`) per period: the period index + the full
 *   {@link TradingPeriodMetrics}, including the by-profile map — each line self-describing on its own.
 *
 * The CSV is one row per period with the headline columns plus six per-profile columns for each profile name
 * given up front (the population mix is known before the run, so the header streams first). Derived rates
 * (`successRate`, `successGivenRouteRate`) are computed HERE with the 0/0 → 0 guard — the record itself
 * carries only counts, so periods aggregate by addition. Non-finite numbers serialise as JSON `null` / an
 * empty CSV cell, matching the package convention. See `docs/design.md` § Trading run (Measuring).
 */

import type { GenerationReport } from './population/generate.js'
import type { TradingPeriodMetrics, TradingPeriodRecord, TradingProfileMetrics } from './sim/trading-metrics.js'

/** The JSONL header line's payload: run provenance + the generator's honesty report. */
export interface TradingRunHeader {
	kind: 'trading-run'
	/** The run seed the series was produced at. */
	seed: number
	/** How many periods the run was asked for (the line count that follows, barring truncation). */
	periods: number
	/** The profiled generator's report (flow closure / unmet preferences); absent on an empty (0-period) run. */
	report?: GenerationReport
}

/** One JSONL period line's payload: the period index + its full metrics. */
export interface TradingPeriodLine {
	kind: 'period'
	period: number
	metrics: TradingPeriodMetrics
}

/** JSON replacer mapping non-finite numbers (`Infinity`, `-Infinity`, `NaN`) to `null` (package convention). */
function finiteReplacer(_key: string, value: unknown): unknown {
	return typeof value === 'number' && !Number.isFinite(value) ? null : value
}

/** The header as a single JSON line (no trailing newline). `report` is omitted (not `null`) when absent. */
export function tradingHeaderToJsonLine(seed: number, periods: number, report?: GenerationReport): string {
	const header: TradingRunHeader = { kind: 'trading-run', seed, periods, ...(report ? { report } : {}) }
	return JSON.stringify(header, finiteReplacer)
}

/** One period record as a single self-describing JSON line (no trailing newline). */
export function tradingRecordToJsonLine(record: TradingPeriodRecord): string {
	const line: TradingPeriodLine = { kind: 'period', period: record.period, metrics: record.metrics }
	return JSON.stringify(line, finiteReplacer)
}

/** Parse one trading JSONL line back into its header / period shape (round-trip partner of the two writers). */
export function parseTradingJsonLine(line: string): TradingRunHeader | TradingPeriodLine {
	return JSON.parse(line) as TradingRunHeader | TradingPeriodLine
}

/** The headline CSV columns, in order, before the per-profile columns. `period` leads as the x-axis. */
export const TRADING_CSV_BASE_COLUMNS: readonly string[] = [
	'period',
	'paymentsAttempted',
	'paymentsCommitted',
	'paymentsSettledOutside',
	'paymentsFailed',
	'paymentsPending',
	'paymentsRepeat',
	'paymentsOneOff',
	'successRate',
	'paymentsRouteExisted',
	'paymentsSuccessGivenRoute',
	'successGivenRouteRate',
	'capacityInUse',
	'capacityStranded',
	'clearingLiftsStarted',
	'clearingLiftsCommitted',
	'clearingLiftsNoLoop',
	'clearingLiftsRefused',
	'capacityRecoveredByClearing',
	'debtsCalledDue',
	'valueCalledDue',
	'talliesClogged',
	'failedAtDistance0',
	'failedAtDistance1',
	'failedAtDistance2Plus',
	'failedUnattributed',
]

/** The six per-profile sub-columns, suffixed onto each profile name as `<profile>.<sub>`. */
const PROFILE_SUB_COLUMNS: readonly (keyof TradingProfileMetrics)[] = [
	'paymentsAttempted',
	'paymentsCommitted',
	'paymentsSettledOutside',
	'paymentsFailed',
	'paymentsPending',
	'balanceHeld',
]

/** `a / b` with the 0/0 (and x/0) guard → 0, never NaN / Infinity. */
function guardedRate(numerator: number, denominator: number): number {
	return denominator > 0 ? numerator / denominator : 0
}

/** Format one CSV cell: non-finite → empty (the package convention); finite numbers as-is. */
function cell(value: number): string {
	return Number.isFinite(value) ? String(value) : ''
}

/**
 * The CSV header row for a run over `profiles` (pass them sorted for a deterministic artifact; the CLI uses
 * the population mix's distinct profile names). No trailing newline.
 */
export function tradingCsvHeader(profiles: readonly string[]): string {
	// NOTE: profile names are emitted raw into comma-joined column headers; fine while they are author-chosen
	// identifiers, but a name containing a comma/newline would malform the CSV — quote/escape here if that ever changes.
	const columns = [...TRADING_CSV_BASE_COLUMNS]
	for (const profile of profiles) {
		for (const sub of PROFILE_SUB_COLUMNS) {
			columns.push(`${profile}.${sub}`)
		}
	}
	return columns.join(',')
}

/**
 * One period record as a CSV row matching {@link tradingCsvHeader}'s columns for the same `profiles` (no
 * trailing newline). A profile absent from the record's `byProfile` map (zero entities, zero attempts) emits
 * zeros, never empty cells — absence means "nothing happened", not "unknown".
 */
export function tradingRecordToCsvRow(record: TradingPeriodRecord, profiles: readonly string[]): string {
	const m = record.metrics
	const cells = [
		cell(record.period),
		cell(m.paymentsAttempted),
		cell(m.paymentsCommitted),
		cell(m.paymentsSettledOutside),
		cell(m.paymentsFailed),
		cell(m.paymentsPending),
		cell(m.paymentsRepeat),
		cell(m.paymentsOneOff),
		cell(guardedRate(m.paymentsCommitted, m.paymentsAttempted)),
		cell(m.paymentsRouteExisted),
		cell(m.paymentsSuccessGivenRoute),
		cell(guardedRate(m.paymentsSuccessGivenRoute, m.paymentsRouteExisted)),
		cell(m.capacityInUse),
		cell(m.capacityStranded),
		cell(m.clearingLiftsStarted),
		cell(m.clearingLiftsCommitted),
		cell(m.clearingLiftsNoLoop),
		cell(m.clearingLiftsRefused),
		cell(m.capacityRecoveredByClearing),
		cell(m.debtsCalledDue),
		cell(m.valueCalledDue),
		cell(m.talliesClogged),
		cell(m.failedAtDistance0),
		cell(m.failedAtDistance1),
		cell(m.failedAtDistance2Plus),
		cell(m.failedUnattributed),
	]
	for (const profile of profiles) {
		const bucket = m.byProfile[profile]
		for (const sub of PROFILE_SUB_COLUMNS) {
			cells.push(cell(bucket ? bucket[sub] : 0))
		}
	}
	return cells.join(',')
}
