/**
 * `trade` — a Node-specific driver for the **trading run**, the sibling of `cli/simulate.ts` (the discovery
 * sweep) and `cli/consensus.ts` (the consensus sweep). It reads ONE {@link SimScenario} JSON file (a scenario
 * with a `population` network source and a `trading` block — not a sweep spec: a trading run is a time series
 * of one run, not a grid of cells), runs `runTradingRun` at the `--seed` run seed, and **streams** as each
 * period completes (never buffering the run):
 *
 * - **JSON-lines** — a header line carrying the run seed, period count and the profiled generator's
 *   {@link GenerationReport} (so a non-closing mix is visible in the artifact), then one self-describing
 *   period line (`{ kind: 'period', period, metrics }`) per period;
 * - **CSV** — one row per period with the headline columns plus per-profile columns (written after the run,
 *   accumulated on the same streaming pass);
 * - a one-line progress echo per period on stderr, so a long run never goes silent (the idle-timeout
 *   discipline for agent-driven runs).
 *
 * The platform-neutral core (`sim/trading-run.ts`, `serialize-trading-records.ts`) does the work; this file
 * only wires `node:fs` and process args to it, and is excluded from the neutral build like its siblings
 * (`tsconfig.build.json` excludes `src/cli/**`; `tsconfig.cli.json` compiles it with node types).
 *
 * Usage:
 *   node dist/cli/trade.js <scenario.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--seed <n>]
 *                          [--mem] [--heapsnapshot <path>]
 *   yarn workspace tallysim trade <scenario.json> ...
 *
 * With no `--jsonl`, JSON-lines stream to stdout. Output is byte-identical run to run for a fixed scenario +
 * seed (the determinism floor the year-long experiment relies on). A `--seed` defaults to 0.
 *
 * ── Memory profiling (opt-in, output-neutral) ────────────────────────────────────────────────────────────
 * `--mem` appends `rss=<MB> heapUsed=<MB>` (from `process.memoryUsage()`) to the per-period stderr progress
 * line — one sample per period, never per payment. `--heapsnapshot <path>` writes ONE V8 heap snapshot to
 * `<path>` near the end of the run (during the last period, at peak retention, while the run's persistent node
 * set and shared strands are still live). Both are strictly measurement: they go to stderr / a snapshot file,
 * never into the JSONL/CSV artifacts, and never touch the RNG or draw order — a run with and without them
 * produces byte-identical JSONL/CSV (asserted in `trade.test.ts`). See the ticket
 * `debt-tallysim-trading-memory-profile`.
 */

import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { writeHeapSnapshot } from 'node:v8'
import {
	runTradingRun,
	tradingCsvHeader,
	tradingHeaderToJsonLine,
	tradingRecordToCsvRow,
	tradingRecordToJsonLine,
	type SimScenario,
} from '../index.js'
// Registers the real entity so a spec naming `entity: "real"` is refused with the reason — the trading run drives
// the message medium, and the real entity runs on the record medium only — rather than as an unknown name.
import { registerRealEntity } from '../sim/register-real.js'

registerRealEntity()

export interface CliArgs {
	specPath: string
	jsonlPath?: string
	csvPath?: string
	/** The run seed (folds across every stream — network, workload, consensus, trading). Default 0. */
	runSeed: number
	/** `--mem`: append an `rss`/`heapUsed` sample to each per-period progress line (stderr only). Default off. */
	mem: boolean
	/** `--heapsnapshot <path>`: write one V8 heap snapshot there, near run end. Undefined ⇒ no snapshot. */
	heapsnapshotPath?: string
}

const USAGE =
	'usage: trade <scenario.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--seed <n>] [--mem] [--heapsnapshot <path>]'

/** Parse `argv` (without the leading `node script` entries). Throws with a usage message on bad input. */
export function parseArgs(argv: string[]): CliArgs {
	let specPath: string | undefined
	let jsonlPath: string | undefined
	let csvPath: string | undefined
	let runSeed = 0
	let mem = false
	let heapsnapshotPath: string | undefined
	const takeValue = (flag: string, value: string | undefined): string => {
		if (value === undefined) {
			throw new Error(`${flag} needs a value`)
		}
		return value
	}
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--jsonl') {
			jsonlPath = takeValue(arg, argv[++i])
		} else if (arg === '--csv') {
			csvPath = takeValue(arg, argv[++i])
		} else if (arg === '--seed') {
			const parsed = Number(takeValue(arg, argv[++i]))
			if (!Number.isInteger(parsed)) {
				throw new Error(`--seed needs an integer, got "${String(argv[i])}"`)
			}
			runSeed = parsed
		} else if (arg === '--mem') {
			mem = true
		} else if (arg === '--heapsnapshot') {
			heapsnapshotPath = takeValue(arg, argv[++i])
		} else if (arg.startsWith('--')) {
			throw new Error(`unknown flag "${arg}"`)
		} else if (specPath === undefined) {
			specPath = arg
		} else {
			throw new Error(`unexpected argument "${arg}"`)
		}
	}
	if (specPath === undefined) {
		throw new Error('missing <scenario.json>')
	}
	return { specPath, jsonlPath, csvPath, runSeed, mem, heapsnapshotPath }
}

/**
 * Where the run writes, injected so the whole path is unit-testable without the filesystem (as
 * `cli/simulate.ts` does). `record` receives each already-newline-terminated JSON-line chunk; `csv` (when
 * present) the final CSV text; `progress` (when present) one short line per period.
 */
export interface TradeSinks {
	record(chunk: string): void
	csv?: (text: string) => void
	progress?: (line: string) => void
}

/**
 * The distinct profile names of a scenario's population mix, sorted — the CSV's per-profile column set,
 * known before the run so the header never waits on data. Empty for a non-population source (the run would
 * refuse it anyway; the empty list keeps this function total).
 */
export function profileColumnsOf(spec: SimScenario): string[] {
	if (!('population' in spec.network)) {
		return []
	}
	return [...new Set(spec.network.population.mix.map((entry) => entry.profile))].sort()
}

/**
 * Opt-in **measurement** hooks for {@link runToOutputs}, kept OFF the {@link TradeSinks} contract so the
 * filesystem-free sink path is unchanged. Both are injected (not read off `process`/`node:v8` here) so the
 * whole path stays unit-testable and the neutral-ish core carries no node dependency it did not already have.
 */
export interface RunOptions {
	/**
	 * When set, called once per period and its text appended to that period's progress line — the `--mem`
	 * sample (`rss=… heapUsed=…`). It never changes the JSONL/CSV bytes (those come from the record alone).
	 */
	memorySample?: () => string
	/**
	 * When set, called ONCE near run end — during the last period, after that period's record is written, so
	 * the run's persistent node set + shared strands are still live at peak retention. The CLI wires this to
	 * `v8.writeHeapSnapshot(path)`; a test wires a counter. Not called on a 0-period run (no retention to see).
	 */
	snapshot?: () => void
}

/**
 * Run the trading run described by `spec` at `runSeed`: stream the JSONL header + period lines to
 * `sinks.record` as they are produced, accumulate the CSV rows on the same pass and hand the finished CSV to
 * `sinks.csv`, echoing one `progress` line per period. Filesystem-free: the caller owns every sink. An empty
 * run (`periods: 0`, allowed by the driver) writes the header line alone and a header-only CSV — a valid,
 * well-formed artifact.
 *
 * `options` (optional) carries the opt-in measurement hooks (see {@link RunOptions}); omitted ⇒ the path is
 * byte-for-byte the pre-measurement one. The hooks only ever touch the `progress` sink or a side-channel
 * snapshot file, never the JSONL/CSV bytes.
 */
export async function runToOutputs(spec: SimScenario, runSeed: number, sinks: TradeSinks, options?: RunOptions): Promise<void> {
	const periods = spec.trading?.periods ?? 0
	const profiles = profileColumnsOf(spec)
	const csvRows: string[] = []
	let headerWritten = false
	for await (const record of runTradingRun(spec, runSeed)) {
		if (!headerWritten) {
			// The report rides on every record by reference; the first record supplies it for the one header line.
			sinks.record(`${tradingHeaderToJsonLine(runSeed, periods, record.report)}\n`)
			headerWritten = true
		}
		sinks.record(`${tradingRecordToJsonLine(record)}\n`)
		if (sinks.csv) {
			csvRows.push(tradingRecordToCsvRow(record, profiles))
		}
		const m = record.metrics
		const mem = options?.memorySample ? ` ${options.memorySample()}` : ''
		sinks.progress?.(
			`period ${record.period + 1}/${periods}: committed ${m.paymentsCommitted}/${m.paymentsAttempted}, ` +
				`cleared ${m.clearingLiftsCommitted}, called-due ${m.debtsCalledDue}, stranded ${m.capacityStranded}${mem}`,
		)
		// The snapshot is taken DURING the last period's iteration: the generator is suspended at its `yield`, so
		// its `ctx` (→ persistent nodes, discovery stores, shared strands) is live at peak retention. Taken after
		// the loop, that frame may already be collectible. Guarded to the last period so exactly one is written.
		if (options?.snapshot && record.period + 1 >= periods) {
			options.snapshot()
		}
	}
	if (!headerWritten) {
		sinks.record(`${tradingHeaderToJsonLine(runSeed, periods)}\n`) // 0-period run: the header alone, no report
	}
	if (sinks.csv) {
		sinks.csv(`${[tradingCsvHeader(profiles), ...csvRows].join('\n')}\n`)
	}
}

/** Build the filesystem sinks for `args`; returns them plus a `close` thunk for any file descriptor opened. */
function fileSinks(args: CliArgs): { sinks: TradeSinks; close: () => void } {
	const jsonlFd = args.jsonlPath !== undefined ? openSync(args.jsonlPath, 'w') : undefined
	const sinks: TradeSinks = {
		record:
			jsonlFd !== undefined
				? (chunk): void => {
						writeSync(jsonlFd, chunk)
					}
				: (chunk): void => {
						process.stdout.write(chunk)
					},
		progress: (line): void => {
			process.stderr.write(`${line}\n`)
		},
	}
	if (args.csvPath !== undefined) {
		const csvPath = args.csvPath
		sinks.csv = (text): void => writeFileSync(csvPath, text)
	}
	const close = (): void => {
		if (jsonlFd !== undefined) {
			closeSync(jsonlFd)
		}
	}
	return { sinks, close }
}

async function main(): Promise<void> {
	let args: CliArgs
	try {
		args = parseArgs(process.argv.slice(2))
	} catch (error) {
		process.stderr.write(`trade: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	}
	const spec = JSON.parse(readFileSync(args.specPath, 'utf8')) as SimScenario
	const { sinks, close } = fileSinks(args)
	try {
		await runToOutputs(spec, args.runSeed, sinks, measurementOptions(args))
	} finally {
		close()
	}
}

/** Megabytes, one decimal, for the `--mem` progress sample (a representative sample, not a byte-pinned number). */
function mb(bytes: number): string {
	return (bytes / 1024 / 1024).toFixed(1)
}

/** Build the opt-in {@link RunOptions} from the CLI flags: a `process.memoryUsage()` sampler and/or a heap-snapshot writer. */
function measurementOptions(args: CliArgs): RunOptions | undefined {
	if (!args.mem && args.heapsnapshotPath === undefined) {
		return undefined
	}
	const options: RunOptions = {}
	if (args.mem) {
		options.memorySample = (): string => {
			const { rss, heapUsed } = process.memoryUsage()
			return `rss=${mb(rss)}MB heapUsed=${mb(heapUsed)}MB`
		}
	}
	if (args.heapsnapshotPath !== undefined) {
		const path = args.heapsnapshotPath
		let written = false
		options.snapshot = (): void => {
			if (written) {
				return // belt-and-braces: the caller already guards to one call, but never write twice
			}
			written = true
			const file = writeHeapSnapshot(path)
			process.stderr.write(`trade: wrote heap snapshot to ${file}\n`)
		}
	}
	return options
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly =
	process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`trade: ${(error as Error).message}\n`)
		process.exit(1)
	})
}
