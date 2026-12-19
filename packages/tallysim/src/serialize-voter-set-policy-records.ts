/**
 * Output serialisers for voter-set-**policy**-sweep {@link VoterSetPolicyRunRecord}s — the sibling of
 * `serialize-voter-set-records.ts`, for the selection-policy study. Like the baseline it shares the provenance
 * shape (`generator`, `capacity`, `params`, `seed`, `metrics`); this record adds **seven** matrix-coordinate
 * fields beyond that shape (`rule`, `test`, `trust`, `wellKnownFraction`, `policy`, `capK`, `panelMode`). Reuses
 * the generic JSON-lines + CSV machinery from `serialize-records.ts`; supplies only this record's metric-column
 * order and the coord columns. Pure string functions, no filesystem.
 *
 * ── Two formats ───────────────────────────────────────────────────────────────────────────────────────
 * - **JSON-lines** — the full nested record: the numeric metrics (including the spread/collusion fields), the
 *   seven coords, the `acceptableByLength` array, the composition + per-voter-load distributions.
 *   `metricsRecordToJsonLine` stringifies the whole record, so the coords and the array ride along.
 * - **CSV summary** — the seven coord columns after `seed` (`rule`, `test`, `trust`, `wellKnownFraction`,
 *   `policy`, `capK`, `panelMode`), then the flat run scalars, the flattened `composition.<dist>` and
 *   `voterLoad` distributions, the concentration scalars, and the collusion scalars. The `acceptableByLength`
 *   array is **not** in the CSV (the flattener skips arrays) — read the JSON-lines for the per-length breakdown.
 *   A policy that ignores a sub-parameter emits an empty `capK` / `panelMode` cell (the `null` convention).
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
import type { VoterSetPolicyRunMetrics } from './voter-set/policy-metrics.js'
import type { VoterSetPolicyRunRecord } from './voter-set/policy-runner.js'

/** Canonical order for the voter-set-policy scalar metric columns; only those seen in the data are emitted. */
const VOTER_SET_POLICY_METRIC_COLUMNS: readonly string[] = [
	'routedCount',
	'noRouteCount',
	'routeExistsShare',
	'shareAcceptable',
	// acceptableByLength is an array → JSON-lines only (the flattener skips arrays), so it is NOT listed here.
	...distributionColumns('composition.onRoute'),
	...distributionColumns('composition.outsider'),
	...distributionColumns('composition.wellKnown'),
	...distributionColumns('voterLoad'),
	'concentration.distinctVoters',
	'concentration.topVoterShare',
	'concentration.votersCovering50',
	'concentration.votersCovering90',
	'collusionExposure',
	'collusionCoalitionSize',
]

/** The seven matrix-coordinate columns, pinned after `seed` (strings, a nullable number, nullable sub-params). */
const COORD_COLUMNS: ExtraColumns<VoterSetPolicyRunMetrics> = {
	order: ['rule', 'test', 'trust', 'wellKnownFraction', 'policy', 'capK', 'panelMode'],
	valuesOf: (record) => {
		const r = record as VoterSetPolicyRunRecord
		return {
			rule: r.rule,
			test: r.test,
			trust: r.trust,
			wellKnownFraction: r.wellKnownFraction,
			policy: r.policy,
			capK: r.capK,
			panelMode: r.panelMode,
		}
	},
}

/** One {@link VoterSetPolicyRunRecord} as a single JSON line (no trailing newline); carries `metrics` + the coords. */
export function voterSetPolicyRecordToJsonLine(record: VoterSetPolicyRunRecord): string {
	return metricsRecordToJsonLine(record)
}

/** A set of {@link VoterSetPolicyRunRecord}s as JSON-lines text (newline-separated; no trailing newline). */
export function voterSetPolicyRecordsToJsonLines(records: readonly VoterSetPolicyRunRecord[]): string {
	return metricsRecordsToJsonLines(records)
}

/** Parse one JSON line back into a {@link VoterSetPolicyRunRecord} (the coords + arrays round-trip with it). */
export function parseVoterSetPolicyJsonLine(line: string): VoterSetPolicyRunRecord {
	return parseMetricsJsonLine<VoterSetPolicyRunMetrics>(line) as VoterSetPolicyRunRecord
}

/** Create a {@link CsvAccumulator} for voter-set-policy {@link VoterSetPolicyRunRecord}s (coords pinned after `seed`). */
export function createVoterSetPolicyCsvAccumulator(): CsvAccumulator<VoterSetPolicyRunMetrics> {
	return createSweepCsvAccumulator<VoterSetPolicyRunMetrics>(VOTER_SET_POLICY_METRIC_COLUMNS, COORD_COLUMNS)
}

/** A set of {@link VoterSetPolicyRunRecord}s as a CSV summary string (header + one row per run). */
export function voterSetPolicyRecordsToCsv(records: readonly VoterSetPolicyRunRecord[]): string {
	return metricsRecordsToCsv(records, VOTER_SET_POLICY_METRIC_COLUMNS, COORD_COLUMNS)
}
