/**
 * Output serialisers for late-commit-sweep {@link LateCommitRunRecord}s — the late-commit-tier counterpart to
 * `serialize-consensus-records.ts`. Both share one provenance shape (`generator`, `capacity`, `params`,
 * `seed`, `metrics`); this record adds a raw `timings` list that rides on the JSON-lines artifact. Reuses the
 * generic JSON-lines + CSV machinery from `serialize-records.ts`; supplies only this record's CSV column order.
 * Pure string functions, no filesystem.
 *
 * ── Two formats, two audiences ────────────────────────────────────────────────────────────────────────────
 * - **JSON-lines** — the citable artifact: the full nested `metrics` (including the whole `bySetting` deadline
 *   grid with its per-position `lateByPosition` tallies) **and** the raw per-lift `timings`, so the findings can
 *   slice by route length / position without re-running the sweep. `metricsRecordToJsonLine` stringifies the
 *   whole record, so `timings` rides along even though it is not part of the generic `MetricsRecord` shape.
 * - **CSV summary** — a convenience: the headline scalars (`committedLiftCount`, `darkParticipantFraction`,
 *   `darkLiftFraction`, plus run context), the two named-`step` late rates (`subFloor.*` = the strict same-tick
 *   boundary `step = deliveryBound`; `atFloor.*` = the formal floor `step = deliveryBound + 1`) and the three
 *   reference latencies (`references.max` = `deliveryBound`, `references.median`, `references.p95` — the typical
 *   delays the reference `step` grid is keyed to), which the generic flattener emits as `object.key` columns.
 *   The nested `bySetting` array, the `referenceGrid` array and the per-lift `timings` list are NOT in the CSV
 *   (the flattener recurses through nested objects but skips arrays) — read the JSON-lines for those.
 *
 * Non-finite numbers serialise as JSON `null` / an empty CSV cell (the package `Infinity ↔ null` convention);
 * finite records round-trip through JSON-lines exactly.
 */

import {
	createSweepCsvAccumulator,
	metricsRecordToJsonLine,
	metricsRecordsToCsv,
	metricsRecordsToJsonLines,
	parseMetricsJsonLine,
	type CsvAccumulator,
} from './serialize-records.js'
import type { LateCommitRunMetrics, LateCommitRunRecord } from './sim/late-commit-runner.js'

/** Canonical order for the late-commit scalar metric columns; only those seen in the data are emitted. */
const LATE_COMMIT_METRIC_COLUMNS: readonly string[] = [
	'queryCount',
	'meanDegree',
	'largestComponentFraction',
	'deliveryBound',
	'attemptedLiftCount',
	'committedLiftCount',
	'totalParticipants',
	'darkParticipantFraction',
	'darkLiftFraction',
	// The sub-floor named setting (step = deliveryBound, the strict same-tick boundary) then the formal floor
	// (step = deliveryBound + 1), each flattened to its `step` / late-lift / late-participant scalars.
	'subFloor.step',
	'subFloor.lateLiftFraction',
	'subFloor.lateParticipantFraction',
	'atFloor.step',
	'atFloor.lateLiftFraction',
	'atFloor.lateParticipantFraction',
	// The reference latencies the `step` grid is keyed to (nearest-rank per-link latency): max (=== deliveryBound),
	// median and p95. The reference late-rate grid itself (referenceGrid) is an array → JSON-lines only, skipped here.
	'references.max',
	'references.median',
	'references.p95',
]

/** One {@link LateCommitRunRecord} as a single JSON line (no trailing newline); carries `metrics` + `timings`. */
export function lateCommitRecordToJsonLine(record: LateCommitRunRecord): string {
	return metricsRecordToJsonLine(record)
}

/** A set of {@link LateCommitRunRecord}s as JSON-lines text (newline-separated; no trailing newline). */
export function lateCommitRecordsToJsonLines(records: readonly LateCommitRunRecord[]): string {
	return metricsRecordsToJsonLines(records)
}

/** Parse one JSON line back into a {@link LateCommitRunRecord} (the `timings` list round-trips with it). */
export function parseLateCommitJsonLine(line: string): LateCommitRunRecord {
	return parseMetricsJsonLine<LateCommitRunMetrics>(line) as LateCommitRunRecord
}

/** Create a {@link CsvAccumulator} for late-commit-sweep {@link LateCommitRunRecord}s. */
export function createLateCommitCsvAccumulator(): CsvAccumulator<LateCommitRunMetrics> {
	return createSweepCsvAccumulator<LateCommitRunMetrics>(LATE_COMMIT_METRIC_COLUMNS)
}

/** A set of {@link LateCommitRunRecord}s as a CSV summary string (header + one row per run). */
export function lateCommitRecordsToCsv(records: readonly LateCommitRunRecord[]): string {
	return metricsRecordsToCsv(records, LATE_COMMIT_METRIC_COLUMNS)
}
