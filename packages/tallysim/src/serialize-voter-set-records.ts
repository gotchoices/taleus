/**
 * Output serialisers for voter-set-sweep {@link VoterSetRunRecord}s — the voter-set-tier counterpart to
 * `serialize-late-commit-records.ts`. Like the others it shares the provenance shape (`generator`, `capacity`,
 * `params`, `seed`, `metrics`); this record adds four **matrix-coordinate** fields (`rule`, `test`, `trust`,
 * `wellKnownFraction`) beyond that shape. Reuses the generic JSON-lines + CSV machinery from
 * `serialize-records.ts`; supplies only this record's metric-column order and the four coord columns. Pure
 * string functions, no filesystem.
 *
 * ── Two formats ───────────────────────────────────────────────────────────────────────────────────────
 * - **JSON-lines** — the full nested record: the numeric metrics, the four coords, and the whole
 *   `acceptableByLength` array and `composition` distributions. `metricsRecordToJsonLine` stringifies the
 *   whole record, so the coords and the array ride along.
 * - **CSV summary** — the four coord columns (strings / a nullable number) after `seed`, then the flat run
 *   scalars, the three flattened `composition.<dist>.<stat>` distributions, and the concentration scalars.
 *   The `acceptableByLength` array is **not** in the CSV (the flattener skips arrays) — read the JSON-lines
 *   for the per-length breakdown.
 *
 * Non-finite numbers serialise as JSON `null` / an empty CSV cell (the package `Infinity ↔ null` convention);
 * finite records round-trip through JSON-lines exactly.
 */

import {
	createSweepCsvAccumulator,
	distributionColumns,
	metricsRecordToJsonLine,
	metricsRecordsToCsv,
	metricsRecordsToJsonLines,
	parseMetricsJsonLine,
	type CsvAccumulator,
	type ExtraColumns,
} from './serialize-records.js'
import type { VoterSetRunMetrics } from './voter-set/metrics.js'
import type { VoterSetRunRecord } from './voter-set/runner.js'

/** Canonical order for the voter-set scalar metric columns; only those seen in the data are emitted. */
const VOTER_SET_METRIC_COLUMNS: readonly string[] = [
	'routedCount',
	'noRouteCount',
	'routeExistsShare',
	'shareAcceptable',
	// acceptableByLength is an array → JSON-lines only (the flattener skips arrays), so it is NOT listed here.
	...distributionColumns('composition.onRoute'),
	...distributionColumns('composition.outsider'),
	...distributionColumns('composition.wellKnown'),
	'concentration.distinctVoters',
	'concentration.topVoterShare',
	'concentration.votersCovering50',
	'concentration.votersCovering90',
]

/** The four matrix-coordinate columns, pinned after `seed` (strings, and the nullable `wellKnownFraction`). */
const COORD_COLUMNS: ExtraColumns<VoterSetRunMetrics> = {
	order: ['rule', 'test', 'trust', 'wellKnownFraction'],
	valuesOf: (record) => {
		const r = record as VoterSetRunRecord
		return { rule: r.rule, test: r.test, trust: r.trust, wellKnownFraction: r.wellKnownFraction }
	},
}

/** One {@link VoterSetRunRecord} as a single JSON line (no trailing newline); carries `metrics` + the coords. */
export function voterSetRecordToJsonLine(record: VoterSetRunRecord): string {
	return metricsRecordToJsonLine(record)
}

/** A set of {@link VoterSetRunRecord}s as JSON-lines text (newline-separated; no trailing newline). */
export function voterSetRecordsToJsonLines(records: readonly VoterSetRunRecord[]): string {
	return metricsRecordsToJsonLines(records)
}

/** Parse one JSON line back into a {@link VoterSetRunRecord} (the coords + `acceptableByLength` round-trip with it). */
export function parseVoterSetJsonLine(line: string): VoterSetRunRecord {
	return parseMetricsJsonLine<VoterSetRunMetrics>(line) as VoterSetRunRecord
}

/** Create a {@link CsvAccumulator} for voter-set-sweep {@link VoterSetRunRecord}s (coords pinned after `seed`). */
export function createVoterSetCsvAccumulator(): CsvAccumulator<VoterSetRunMetrics> {
	return createSweepCsvAccumulator<VoterSetRunMetrics>(VOTER_SET_METRIC_COLUMNS, COORD_COLUMNS)
}

/** A set of {@link VoterSetRunRecord}s as a CSV summary string (header + one row per run). */
export function voterSetRecordsToCsv(records: readonly VoterSetRunRecord[]): string {
	return metricsRecordsToCsv(records, VOTER_SET_METRIC_COLUMNS, COORD_COLUMNS)
}
