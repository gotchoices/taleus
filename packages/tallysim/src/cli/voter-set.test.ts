/**
 * Smoke test for the Node-only CLI (`voter-set.ts`). Imports `parseArgs` / `runToOutputs` directly — safe,
 * because `main()` is guarded to direct invocation (`import.meta.url`), so importing the module runs nothing.
 * It runs a tiny two-cell {@link VoterSetSpec} to temp `--jsonl`/`--csv` outputs, reads them back, and checks
 * the line count and that the CSV header + coords + a metric column are well-formed. Lives under `src/cli/`
 * so its `node:*` imports are exempt from the `no-node-globals` guard.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { VoterSetSpec } from '../index.js'
import { parseArgs, runToOutputs } from './voter-set.js'

/** Two cells (vary meanDegree) × one seed × a small matrix — cheap to run end to end. */
const spec: VoterSetSpec = {
	base: {
		network: { generator: 'uniform', params: { entityCount: 20, meanDegree: 3 }, capacity: { kind: 'unlimited' }, seed: 100 },
		workload: { queries: 10, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 200 },
	},
	vary: [{ path: 'network.params.meanDegree', values: [2, 4] }],
	seeds: [1],
	rules: [{ n: 1, Q: 1, label: 'single-referee' }, { label: 'all-participants' }],
	tests: ['c7'],
	trust: ['partners', 'well-known'],
	wellKnownFractions: [0.1, 0.5],
}

describe('parseArgs', () => {
	it('parses the spec path and both output flags', () => {
		expect(parseArgs(['spec.json', '--jsonl', 'out.jsonl', '--csv', 'out.csv'])).toEqual({
			specPath: 'spec.json',
			jsonlPath: 'out.jsonl',
			csvPath: 'out.csv',
		})
	})

	it('throws when the spec path is missing and on an unknown flag', () => {
		expect(() => parseArgs(['--jsonl', 'out.jsonl'])).toThrow(/missing <spec.json>/)
		expect(() => parseArgs(['spec.json', '--bogus'])).toThrow(/unknown flag/)
	})
})

describe('runToOutputs', () => {
	let dir: string
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'tallysim-voter-set-cli-'))
	})
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true })
	})

	// Matrix per (cell × seed): 2 rules × 1 test × (partners[null] + well-known[2] = 3) = 6; × 2 cells × 1 seed = 12.
	const expectedRecords = 2 * 1 * 3 * 2 * 1

	it('streams one JSON-line per matrix cell and a CSV header + one row per cell', () => {
		const jsonlPath = join(dir, 'out.jsonl')
		const csvPath = join(dir, 'out.csv')
		runToOutputs(spec, { specPath: 'unused', jsonlPath, csvPath })

		const records = readFileSync(jsonlPath, 'utf8').split('\n').filter((line) => line.length > 0)
		expect(records).toHaveLength(expectedRecords)
		const first = JSON.parse(records[0]) as { generator: string; rule: string; metrics: { routedCount: number } }
		expect(first.generator).toBe('uniform')
		expect(first.rule).toBe('single-referee')

		const csvLines = readFileSync(csvPath, 'utf8').trimEnd().split('\n')
		expect(csvLines).toHaveLength(expectedRecords + 1) // header + one row per cell
		const header = csvLines[0].split(',')
		expect(header.slice(0, 2)).toEqual(['generator', 'capacity'])
		for (const column of ['rule', 'test', 'trust', 'wellKnownFraction', 'shareAcceptable', 'composition.onRoute.count']) {
			expect(header).toContain(column)
		}
		for (const row of csvLines.slice(1)) {
			expect(row.split(',')).toHaveLength(header.length)
		}
	})

	it('is deterministic — the same spec produces byte-identical JSON-lines', () => {
		const a = join(dir, 'det-a.jsonl')
		const b = join(dir, 'det-b.jsonl')
		runToOutputs(spec, { specPath: 'unused', jsonlPath: a })
		runToOutputs(spec, { specPath: 'unused', jsonlPath: b })
		expect(readFileSync(b, 'utf8')).toBe(readFileSync(a, 'utf8'))
	})
})
