/**
 * `farm` — the Node-only shim that *farms out* a batch of independent tallysim CLI jobs across parallel slots
 * on this machine. It is the sibling of the batch CLIs (`sweep` / `simulate` / `trade` / `consensus`) but does
 * not replace any of them: a **job** simply *is* one invocation of one of those CLIs against a spec file. The
 * farm reads a {@link FarmSpec}, expands it to an ordered job list, runs each job as a child `node` process,
 * and (optionally) concatenates the per-job outputs into a combined artifact in **job order** — byte-identical
 * to running the same jobs sequentially and `cat`-ing them in order, no matter how many slots are used.
 *
 * The pure scheduling/determinism/retry logic lives in the platform-neutral core (`farm/scheduler.ts`,
 * `farm/spec.ts`, imported via `../index.js`). This file is the one place Node globals appear — child
 * processes, the filesystem, process args, the clock — exactly as the sibling CLIs confine theirs. It is
 * excluded from the neutral build (`tsconfig.build.json`) and the `no-node-globals` guard, and compiled with
 * node types by `tsconfig.cli.json`.
 *
 * The LAN transport (ssh/rsync to other machines) is the follow-on ticket `feat-tallysim-farm-lan`: it plugs a
 * remote {@link Worker} into the same seam. Nothing here assumes jobs run locally beyond the one
 * {@link LocalWorker} this CLI builds.
 *
 * Usage:
 *   node dist/cli/farm.js <spec.json> [--slots <n>] [--summary <path>]
 *   yarn workspace tallysim farm <spec.json> [--slots <n>] [--summary <path>]
 *
 * `--slots` defaults to `os.cpus().length`; `--summary` defaults to `<outDir>/farm-summary.json`. The summary
 * is provenance (host names + timings), written to a side file — it never enters a combined data artifact.
 */

import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
	FarmError,
	expandJobs,
	partPath,
	runFarm,
	type FarmDeps,
	type FarmJob,
	type FarmSpec,
	type FarmSummary,
	type JobOutcome,
	type Worker,
} from '../index.js'

export interface CliArgs {
	specPath: string
	/** Parallel slots. Undefined ⇒ default `os.cpus().length`, applied in {@link main}. */
	slots?: number
	/** Summary side-file path. Undefined ⇒ default `<outDir>/farm-summary.json`, applied in {@link main}. */
	summaryPath?: string
}

const USAGE = 'usage: farm <spec.json> [--slots <n>] [--summary <path>]'

/** Parse `argv` (without the leading `node script` entries). Throws with a usage message on bad input. */
export function parseArgs(argv: string[]): CliArgs {
	let specPath: string | undefined
	let slots: number | undefined
	let summaryPath: string | undefined
	const takeValue = (flag: string, value: string | undefined): string => {
		if (value === undefined) {
			throw new Error(`${flag} needs a value`)
		}
		return value
	}
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--slots') {
			const parsed = Number(takeValue(arg, argv[++i]))
			if (!Number.isInteger(parsed) || parsed < 1) {
				throw new Error(`--slots needs a positive integer, got "${String(argv[i])}"`)
			}
			slots = parsed
		} else if (arg === '--summary') {
			summaryPath = takeValue(arg, argv[++i])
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
	return { specPath, slots, summaryPath }
}

/** Where {@link runFarmToOutputs} runs: how many slots, where the summary lands, and where the dist CLIs live. */
export interface FarmRunOptions {
	slots: number
	summaryPath: string
	/** Directory holding the built CLIs (`dist/cli`). The local worker spawns `node <cliDir>/<cli>.js`. */
	cliDir: string
}

/**
 * The local worker: runs each job as a child `node dist/cli/<cli>.js …` process on this machine, forwarding the
 * child's stderr lines to `onProgress` prefixed `[localhost#<slot>] `. It returns `ok` (exit 0 AND every
 * declared output file exists and is non-empty) or `job-error` (non-zero exit, or a declared output missing /
 * empty — with a tail of the child's stderr in `detail`). It never raises `host-lost`: a local job either runs
 * to completion or its process exits non-zero. There is no copy-back — a local job writes straight into `outDir`.
 */
class LocalWorker implements Worker {
	readonly name = 'localhost'
	/** Free display-slot numbers (1-based), handed out per concurrent `run` for the progress prefix. */
	private readonly freeSlots: number[]

	constructor(
		readonly slots: number,
		private readonly cliDir: string,
		private readonly spec: FarmSpec,
	) {
		this.freeSlots = Array.from({ length: slots }, (_unused, i) => i + 1)
	}

	async run(job: FarmJob, onProgress: (line: string) => void): Promise<JobOutcome> {
		// The scheduler never runs more than `slots` jobs on this worker at once, so a free slot always exists.
		const slot = this.freeSlots.pop() ?? 1
		const prefix = `[${this.name}#${slot}] `
		const start = performance.now()
		try {
			const script = join(this.cliDir, `${this.spec.cli}.js`)
			const childArgv = [...job.argv, ...this.outputFlags(job)]
			const { code, stderrTail } = await spawnJob(script, childArgv, prefix, onProgress)
			const wallMs = Math.round(performance.now() - start)
			if (code !== 0) {
				return { kind: 'job-error', wallMs, detail: `${this.spec.cli} exited ${code ?? 'null'}: ${stderrTail}` }
			}
			const missing = this.firstMissingOutput(job)
			if (missing !== undefined) {
				return { kind: 'job-error', wallMs, detail: `${this.spec.cli} exited 0 but output ${missing} is missing or empty` }
			}
			return { kind: 'ok', wallMs }
		} finally {
			this.freeSlots.push(slot)
		}
	}

	/** The `--jsonl <part>` / `--csv <part>` flags the farm injects for this job's declared outputs. */
	private outputFlags(job: FarmJob): string[] {
		const flags: string[] = []
		for (const ext of this.spec.outputs) {
			flags.push(ext === 'jsonl' ? '--jsonl' : '--csv', partPath(this.spec.outDir, job.id, ext))
		}
		return flags
	}

	/** The first declared output path that is missing or empty after a 0-exit run, or `undefined` if all present. */
	private firstMissingOutput(job: FarmJob): string | undefined {
		// NOTE: an empty (zero-byte) output counts as a failure — for the batch CLIs it means the child exited 0
		// without writing any records (a silent failure). A CLI that can legitimately emit an empty artifact would
		// be misread here; relax to an existence-only check if such a job shape ever appears.
		for (const ext of this.spec.outputs) {
			const path = partPath(this.spec.outDir, job.id, ext)
			if (!isNonEmptyFile(path)) {
				return path
			}
		}
		return undefined
	}
}

/**
 * Spawn `node <script> <argv…>`, forwarding each stderr line to `onProgress` (prefixed) and keeping a rolling
 * tail of the last lines for a failure `detail`. Resolves with the child's exit code; rejects only if the
 * process could not be started at all (the caller turns that into a `job-error`).
 */
function spawnJob(
	script: string,
	argv: string[],
	prefix: string,
	onProgress: (line: string) => void,
): Promise<{ code: number | null; stderrTail: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [script, ...argv], { stdio: ['ignore', 'ignore', 'pipe'] })
		const tail: string[] = []
		let buffer = ''
		const emit = (line: string): void => {
			onProgress(`${prefix}${line}`)
			tail.push(line)
			if (tail.length > 20) {
				tail.shift()
			}
		}
		child.stderr?.setEncoding('utf8')
		child.stderr?.on('data', (chunk: string) => {
			buffer += chunk
			let nl = buffer.indexOf('\n')
			while (nl >= 0) {
				emit(buffer.slice(0, nl))
				buffer = buffer.slice(nl + 1)
				nl = buffer.indexOf('\n')
			}
		})
		child.on('error', (error) => reject(error))
		child.on('close', (code) => {
			if (buffer.length > 0) {
				emit(buffer) // flush a trailing partial line
			}
			resolve({ code, stderrTail: tail.join('\n') })
		})
	})
}

/** True iff `path` exists and is a non-empty file. A missing file (ENOENT) is `false`; other stat errors rethrow. */
function isNonEmptyFile(path: string): boolean {
	try {
		return statSync(path).size > 0
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return false
		}
		throw error
	}
}

/**
 * Concatenate each per-job output file in `jobIds` order into the configured combined artifact(s) — the exact
 * `cat part >> combined` the experiment `regenerate.sh` scripts do. A no-op when the spec has no `combine`.
 * With zero jobs it still creates an empty combined file (a valid no-op artifact).
 */
function combineOutputs(spec: FarmSpec, jobIds: string[]): void {
	if (spec.combine === undefined) {
		return
	}
	for (const ext of ['jsonl', 'csv'] as const) {
		const target = spec.combine[ext]
		if (target === undefined) {
			continue
		}
		const fd = openSync(target, 'w')
		try {
			for (const id of jobIds) {
				writeSync(fd, readFileSync(partPath(spec.outDir, id, ext)))
			}
		} finally {
			closeSync(fd)
		}
	}
}

/**
 * Create the parent directory of each configured combined artifact up front, so a `combine` target in a fresh
 * nested directory fails immediately — before any job runs — instead of after every job has already finished.
 * Idempotent (`recursive`); a no-op when the spec has no `combine`.
 */
function ensureCombineDirs(spec: FarmSpec): void {
	if (spec.combine === undefined) {
		return
	}
	for (const ext of ['jsonl', 'csv'] as const) {
		const target = spec.combine[ext]
		if (target !== undefined) {
			mkdirSync(dirname(target), { recursive: true })
		}
	}
}

/**
 * Run the farm described by `spec`: expand the jobs, make `outDir`, build one {@link LocalWorker}, drive
 * {@link runFarm}, and write the {@link FarmSummary} to `options.summaryPath`. Returns the summary on success.
 * On a {@link FarmError} it writes a summary recording the failure, then rethrows — the caller sets the exit code.
 */
export async function runFarmToOutputs(spec: FarmSpec, options: FarmRunOptions): Promise<FarmSummary> {
	const jobs = expandJobs(spec)
	mkdirSync(spec.outDir, { recursive: true })
	ensureCombineDirs(spec)
	const worker = new LocalWorker(options.slots, options.cliDir, spec)
	const deps: FarmDeps = {
		combine: (jobIds) => combineOutputs(spec, jobIds),
		progress: (line) => {
			process.stderr.write(`${line}\n`)
		},
		now: () => performance.now(),
	}
	try {
		const summary = await runFarm(jobs, [worker], deps)
		writeFileSync(options.summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
		return summary
	} catch (error) {
		if (error instanceof FarmError) {
			const failed = {
				failed: { jobId: error.jobId, detail: error.detail },
				jobs: error.completed,
			}
			writeFileSync(options.summaryPath, `${JSON.stringify(failed, null, 2)}\n`)
		}
		throw error
	}
}

async function main(): Promise<void> {
	let args: CliArgs
	try {
		args = parseArgs(process.argv.slice(2))
	} catch (error) {
		process.stderr.write(`farm: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	}
	const spec = JSON.parse(readFileSync(args.specPath, 'utf8')) as FarmSpec
	const cliDir = dirname(fileURLToPath(import.meta.url))
	const summaryPath = args.summaryPath ?? join(spec.outDir, 'farm-summary.json')
	const slots = args.slots ?? cpus().length
	const summary = await runFarmToOutputs(spec, { slots, summaryPath, cliDir })
	process.stderr.write(
		`farm: ${summary.jobCount} job(s) ok across ${summary.slots} slot(s) in ${Math.round(summary.wallClockMs)}ms ` +
			`— summary at ${summaryPath}\n`,
	)
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`farm: ${error instanceof Error ? error.message : String(error)}\n`)
		process.exit(1)
	})
}
