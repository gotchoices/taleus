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
 *   yarn workspace tallysim trade <scenario.json> ...
 *
 * With no `--jsonl`, JSON-lines stream to stdout. Output is byte-identical run to run for a fixed scenario +
 * seed (the determinism floor the year-long experiment relies on). A `--seed` defaults to 0.
 */

import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
	runTradingRun,
	tradingCsvHeader,
	tradingHeaderToJsonLine,
	tradingRecordToCsvRow,
	tradingRecordToJsonLine,
	type SimScenario,
} from '../index.js'
import { registerRealEntity } from '../sim/register-real.js'

registerRealEntity()

export interface CliArgs {
	specPath: string
	jsonlPath?: string
	csvPath?: string
	/** The run seed (folds across every stream — network, workload, consensus, trading). Default 0. */
	runSeed: number
}

const USAGE = 'usage: trade <scenario.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--seed <n>]'

/** Parse `argv` (without the leading `node script` entries). Throws with a usage message on bad input. */
export function parseArgs(argv: string[]): CliArgs {
	let specPath: string | undefined
	let jsonlPath: string | undefined
	let csvPath: string | undefined
	let runSeed = 0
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
	return { specPath, jsonlPath, csvPath, runSeed }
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
 * Run the trading run described by `spec` at `runSeed`: stream the JSONL header + period lines to
 * `sinks.record` as they are produced, accumulate the CSV rows on the same pass and hand the finished CSV to
 * `sinks.csv`, echoing one `progress` line per period. Filesystem-free: the caller owns every sink. An empty
 * run (`periods: 0`, allowed by the driver) writes the header line alone and a header-only CSV — a valid,
 * well-formed artifact.
 */
export async function runToOutputs(spec: SimScenario, runSeed: number, sinks: TradeSinks): Promise<void> {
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
		sinks.progress?.(
			`period ${record.period + 1}/${periods}: committed ${m.paymentsCommitted}/${m.paymentsAttempted}, ` +
				`cleared ${m.clearingLiftsCommitted}, called-due ${m.debtsCalledDue}, stranded ${m.capacityStranded}`,
		)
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
		await runToOutputs(spec, args.runSeed, sinks)
	} finally {
		close()
	}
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
