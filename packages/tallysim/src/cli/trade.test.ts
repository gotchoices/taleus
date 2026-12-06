/**
 * Smoke test for the Node-only trading CLI (`trade.ts`). Imports `parseArgs`, `profileColumnsOf` and
 * `runToOutputs` directly — safe, because `main()` is guarded to direct invocation (`import.meta.url`), so
 * importing the module runs nothing. `runToOutputs` takes injectable {@link TradeSinks} (in-memory, like
 * `cli/simulate.ts`'s `SimSinks`), so the whole run-to-outputs path is exercised without touching the
 * filesystem. Living under `src/cli/` exempts its reliance on the CLI module from the `no-node-globals` guard.
 */

import type { Profile, ProfileProperties, Range } from '../population/model.js'
import type { SimScenario } from '../scenario.js'
import { parseTradingJsonLine, type TradingPeriodLine, type TradingRunHeader } from '../index.js'
import { parseArgs, profileColumnsOf, runToOutputs, type RunOptions, type TradeSinks } from './trade.js'

/** A fixed (single-value) range. */
const fixed = (v: number): Range => ({ min: v, max: v })

/** A trader that earns, spends, and pays half repeat / half one-off — ample credit both ways. */
const trader: ProfileProperties = {
	creditGiven: fixed(100),
	creditTaken: fixed(100),
	incomePerPeriod: fixed(10),
	spendPerPeriod: fixed(8),
	paymentSizeMean: fixed(4),
	paymentSizeSpread: fixed(2),
	repeatShare: fixed(0.5),
}

/** A tiny 4-entity two-profile closed economy (fast entity), `periods` long — cheap to run. */
function scenario(periods: number): SimScenario {
	const a: Profile = { name: 'a', properties: trader, partners: [{ withProfile: 'b', count: fixed(1), direction: 'give' }] }
	const b: Profile = { name: 'b', properties: trader, partners: [{ withProfile: 'a', count: fixed(1), direction: 'take' }] }
	return {
		network: { population: { size: 4, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }, profiles: { a, b }, seed: 3 },
		workload: { kind: 'payment', queries: 0, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 1 },
		trading: { periods, seed: 5 },
	}
}

/** Collect JSON-line chunks into `lines` (stripping the trailing newline each chunk carries). */
function recordInto(lines: string[]): (chunk: string) => void {
	return (chunk) => lines.push(chunk.replace(/\n$/, ''))
}

describe('parseArgs', () => {
	it('parses the spec path and all flags', () => {
		expect(parseArgs(['spec.json', '--jsonl', 'o.jsonl', '--csv', 'o.csv', '--seed', '3', '--mem', '--heapsnapshot', 'h.heapsnapshot'])).toEqual({
			specPath: 'spec.json',
			jsonlPath: 'o.jsonl',
			csvPath: 'o.csv',
			runSeed: 3,
			mem: true,
			heapsnapshotPath: 'h.heapsnapshot',
		})
	})

	it('defaults the output flags (JSON-lines to stdout, no CSV, seed 0, no memory profiling)', () => {
		expect(parseArgs(['spec.json'])).toEqual({
			specPath: 'spec.json',
			jsonlPath: undefined,
			csvPath: undefined,
			runSeed: 0,
			mem: false,
			heapsnapshotPath: undefined,
		})
	})

	it('treats --mem as a boolean switch (no value) and leaves the snapshot path unset', () => {
		expect(parseArgs(['spec.json', '--mem'])).toMatchObject({ specPath: 'spec.json', mem: true, heapsnapshotPath: undefined })
	})

	it('throws on a missing spec, an unknown flag, a flag missing its value, a bad seed, a stray arg and a bare --heapsnapshot', () => {
		expect(() => parseArgs(['--jsonl', 'o.jsonl'])).toThrow(/missing <scenario.json>/)
		expect(() => parseArgs(['spec.json', '--bogus'])).toThrow(/unknown flag/)
		expect(() => parseArgs(['spec.json', '--csv'])).toThrow(/needs a value/)
		expect(() => parseArgs(['spec.json', '--seed', 'x'])).toThrow(/needs an integer/)
		expect(() => parseArgs(['spec.json', 'extra.json'])).toThrow(/unexpected argument/)
		expect(() => parseArgs(['spec.json', '--heapsnapshot'])).toThrow(/needs a value/)
	})
})

describe('profileColumnsOf', () => {
	it('returns the mix\'s distinct profile names, sorted', () => {
		expect(profileColumnsOf(scenario(1))).toEqual(['a', 'b'])
	})
})

describe('runToOutputs', () => {
	it('streams a trading-run header then one parseable period line per period, and a CSV with per-profile columns', async () => {
		const jsonl: string[] = []
		let csv = ''
		const sinks: TradeSinks = { record: recordInto(jsonl), csv: (text) => (csv = text) }
		await runToOutputs(scenario(2), 0, sinks)

		// JSONL: one header line (kind trading-run, carrying the report), then one period line per period.
		expect(jsonl).toHaveLength(3)
		const header = parseTradingJsonLine(jsonl[0]) as TradingRunHeader
		expect(header.kind).toBe('trading-run')
		expect(header.seed).toBe(0)
		expect(header.periods).toBe(2)
		expect(header.report).toBeDefined()
		const periods = jsonl.slice(1).map((line) => parseTradingJsonLine(line) as TradingPeriodLine)
		expect(periods.map((p) => p.kind)).toEqual(['period', 'period'])
		expect(periods.map((p) => p.period)).toEqual([0, 1])

		// CSV: header + one row per period; the header is exactly the serialiser's for the mix's profiles.
		const csvLines = csv.trimEnd().split('\n')
		expect(csvLines).toHaveLength(3) // header + 2 rows
		const columns = csvLines[0].split(',')
		expect(columns).toContain('a.balanceHeld')
		expect(columns).toContain('b.paymentsCommitted')
		for (const row of csvLines.slice(1)) {
			expect(row.split(',')).toHaveLength(columns.length) // every row is as wide as the header
		}
	})

	it('is byte-identical run to run for a fixed scenario + seed (the determinism floor)', async () => {
		const run = async (): Promise<{ jsonl: string; csv: string }> => {
			const lines: string[] = []
			let csv = ''
			await runToOutputs(scenario(3), 4, { record: recordInto(lines), csv: (text) => (csv = text) })
			return { jsonl: lines.join('\n'), csv }
		}
		const first = await run()
		const second = await run()
		expect(first.jsonl).toBe(second.jsonl)
		expect(first.csv).toBe(second.csv)
	})

	it('a 0-period run writes a well-formed header-only artifact (header line, no report; CSV header row alone)', async () => {
		const jsonl: string[] = []
		let csv = ''
		await runToOutputs(scenario(0), 0, { record: recordInto(jsonl), csv: (text) => (csv = text) })
		expect(jsonl).toHaveLength(1)
		const header = parseTradingJsonLine(jsonl[0]) as TradingRunHeader
		expect(header).toEqual({ kind: 'trading-run', seed: 0, periods: 0 }) // no report on an empty run
		expect(csv.trimEnd().split('\n')).toHaveLength(1) // the CSV header row, no data rows
	})

	it('omits the CSV when no csv sink is given (JSON-lines only)', async () => {
		const jsonl: string[] = []
		await runToOutputs(scenario(1), 0, { record: recordInto(jsonl) })
		expect(jsonl).toHaveLength(2) // header + one period
	})

	describe('measurement hooks (--mem / --heapsnapshot) are output-neutral', () => {
		/** Run and capture every sink + the progress stream, with optional measurement `options`. */
		const run = async (options?: RunOptions): Promise<{ jsonl: string; csv: string; progress: string[] }> => {
			const lines: string[] = []
			const progress: string[] = []
			let csv = ''
			await runToOutputs(scenario(3), 4, { record: recordInto(lines), csv: (text) => (csv = text), progress: (line) => progress.push(line) }, options)
			return { jsonl: lines.join('\n'), csv, progress }
		}

		it('produces byte-identical JSONL/CSV with a --mem sampler on vs off (sampling rides the progress sink only)', async () => {
			let samples = 0
			const withMem = await run({
				memorySample: () => `rss=${(++samples).toFixed(1)}MB heapUsed=0.0MB`, // a stand-in sampler: deterministic, side-effect-free
			})
			const withoutMem = await run()
			expect(withMem.jsonl).toBe(withoutMem.jsonl)
			expect(withMem.csv).toBe(withoutMem.csv)
			// The sample lands on the progress line (stderr), not the artifacts, and once per period.
			expect(samples).toBe(3)
			expect(withMem.progress).toHaveLength(3)
			expect(withMem.progress[0]).toMatch(/rss=1\.0MB heapUsed=0\.0MB$/)
			expect(withoutMem.progress[0]).not.toMatch(/rss=/)
		})

		it('calls the snapshot hook exactly once, during the last period, and leaves the artifacts unchanged', async () => {
			let snapshots = 0
			let snapshotAtProgressCount = -1
			const progressSeen = { count: 0 }
			const lines: string[] = []
			let csv = ''
			await runToOutputs(
				scenario(3),
				4,
				{
					record: recordInto(lines),
					csv: (text) => (csv = text),
					progress: () => {
						progressSeen.count++
					},
				},
				{
					snapshot: () => {
						snapshots++
						snapshotAtProgressCount = progressSeen.count
					},
				},
			)
			const baseline = await run()
			expect(snapshots).toBe(1)
			// Fired during the final (3rd) period's iteration, after that period's progress line — so at the peak.
			expect(snapshotAtProgressCount).toBe(3)
			expect(lines.join('\n')).toBe(baseline.jsonl)
			expect(csv).toBe(baseline.csv)
		})

		it('never calls the snapshot hook on a 0-period run (no retention to capture)', async () => {
			let snapshots = 0
			await runToOutputs(scenario(0), 0, { record: recordInto([]) }, { snapshot: () => snapshots++ })
			expect(snapshots).toBe(0)
		})
	})
})
