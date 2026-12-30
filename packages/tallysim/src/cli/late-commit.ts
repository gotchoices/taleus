/**
 * `late-commit` — a Node driver for the late-commit sweep (sibling of `cli/consensus.ts`). Reads a
 * {@link SimSweepSpec} JSON file whose base scenario carries a `consensus` block, drives the real
 * sign-and-settle lift for every found route, feeds each lift's trace to the late-commit analysis, and streams
 * JSON-lines {@link LateCommitRunRecord}s to stdout/`--jsonl`, building the CSV on the same pass to `--csv`.
 * Sequential only (no `--concurrent`: the runner drives one persistent node set in order — see
 * `sim/late-commit-runner.ts`). Excluded from the neutral build + no-node-globals guard; compiled by
 * `tsconfig.cli.json`.
 *
 * The late-commit sweep runs the message medium on the fast entity. A dark-party spec (`consensus.nonRelayerFraction`
 * or `contactPoints`, `bad-actors` knobs) is refused: no message-medium entity declares `bad-actors`, and the real
 * entity runs on the record medium only.
 *
 * Usage:
 *   node dist/cli/late-commit.js <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
 *   yarn workspace tallysim late-commit <spec.json> ...
 */

import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
	createLateCommitCsvAccumulator,
	lateCommitRecordToJsonLine,
	runLateCommitSweep,
	type SimSweepSpec,
} from '../index.js'
// DIRECT import (not via the neutral `../index.js` barrel): this Node-only CLI registers the real entity, so a
// spec naming `entity: "real"` resolves it — and is refused with the reason (it runs on the record medium only)
// unless the spec runs on the record medium. The barrel must NOT re-export it, or taleus-core would leak into the
// browser bundle.
import { registerRealEntity } from '../sim/register-real.js'

registerRealEntity()

export interface CliArgs {
	specPath: string
	jsonlPath?: string
	csvPath?: string
}

const USAGE = 'usage: late-commit <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]'

export function parseArgs(argv: string[]): CliArgs {
	let specPath: string | undefined
	let jsonlPath: string | undefined
	let csvPath: string | undefined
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
		} else if (arg.startsWith('--')) {
			throw new Error(`unknown flag "${arg}"`)
		} else if (specPath === undefined) {
			specPath = arg
		} else {
			throw new Error(`unexpected argument "${arg}"`)
		}
	}
	if (specPath === undefined) {
		throw new Error('missing <spec.json>')
	}
	return { specPath, jsonlPath, csvPath }
}

/** Injectable sinks so the run-to-outputs path is unit-testable without the filesystem (like consensus.ts). */
export interface LateCommitSinks {
	record(chunk: string): void
	csv?: (text: string) => void
}

/** Stream JSON-lines to `sinks.record` and (when given) build a CSV to `sinks.csv` on the same pass. */
export async function runToOutputs(spec: SimSweepSpec, sinks: LateCommitSinks): Promise<void> {
	const csv = sinks.csv !== undefined ? createLateCommitCsvAccumulator() : undefined
	for await (const record of runLateCommitSweep(spec)) {
		sinks.record(`${lateCommitRecordToJsonLine(record)}\n`)
		csv?.add(record)
	}
	if (csv !== undefined && sinks.csv !== undefined) {
		sinks.csv(`${csv.toCsv()}\n`)
	}
}

function fileSinks(args: CliArgs): { sinks: LateCommitSinks; close: () => void } {
	const jsonlFd = args.jsonlPath !== undefined ? openSync(args.jsonlPath, 'w') : undefined
	const sinks: LateCommitSinks = {
		record:
			jsonlFd !== undefined
				? (chunk): void => {
						writeSync(jsonlFd, chunk)
					}
				: (chunk): void => {
						process.stdout.write(chunk)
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
		process.stderr.write(`late-commit: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	}
	const spec = JSON.parse(readFileSync(args.specPath, 'utf8')) as SimSweepSpec
	const { sinks, close } = fileSinks(args)
	try {
		await runToOutputs(spec, sinks)
	} finally {
		close()
	}
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`late-commit: ${(error as Error).message}\n`)
		process.exit(1)
	})
}
