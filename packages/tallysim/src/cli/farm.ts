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
 * The LAN transport (ssh/rsync to other machines) plugs a {@link RemoteWorker} (`cli/farm-remote.ts`) into the
 * same seam: with `--hosts <file>` this CLI builds a mixed {@link Worker}[] — a `localhost` entry → the
 * {@link LocalWorker} below, any other host → a `RemoteWorker` — and hands it to the unchanged scheduler. Without
 * `--hosts` the single-`localhost` default stands, so the single-machine behaviour is unchanged.
 *
 * Usage:
 *   node dist/cli/farm.js <spec.json> [--slots <n>] [--summary <path>] [--hosts <file>]
 *   yarn workspace tallysim farm <spec.json> [--slots <n>] [--summary <path>] [--hosts <file>]
 *
 * `--slots` defaults to `os.cpus().length` (and, with `--hosts`, is the fallback for a host whose cores cannot
 * be probed); `--summary` defaults to `<outDir>/farm-summary.json`. The summary is provenance (host names +
 * timings), written to a side file — it never enters a combined data artifact. `--hosts <file>` is a JSON host
 * file (see `experiments/farm-demo/hosts.example.json`); real hostnames live only in a gitignored copy.
 */

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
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
import { RemoteWorker, defaultRemoteRunner } from './farm-remote.js'

export interface CliArgs {
	specPath: string
	/** Parallel slots. Undefined ⇒ default `os.cpus().length`, applied in {@link main}. With `--hosts`, this is
	 *  instead the fallback slot count for a host entry that omits `slots` and whose cores cannot be probed. */
	slots?: number
	/** Summary side-file path. Undefined ⇒ default `<outDir>/farm-summary.json`, applied in {@link main}. */
	summaryPath?: string
	/** `--hosts <file>`: a JSON host file spreading the run across LAN machines over ssh. Undefined ⇒ localhost. */
	hostsPath?: string
}

const USAGE = 'usage: farm <spec.json> [--slots <n>] [--summary <path>] [--hosts <file>]'

/** Parse `argv` (without the leading `node script` entries). Throws with a usage message on bad input. */
export function parseArgs(argv: string[]): CliArgs {
	let specPath: string | undefined
	let slots: number | undefined
	let summaryPath: string | undefined
	let hostsPath: string | undefined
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
		} else if (arg === '--hosts') {
			hostsPath = takeValue(arg, argv[++i])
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
	return { specPath, slots, summaryPath, hostsPath }
}

/** The default base scratch dir on each worker; overridable per host file via `remoteRoot`. */
export const DEFAULT_REMOTE_ROOT = '~/.tallysim-farm'

/** `rsync` excludes for the built-tree sync: `.git` (big, not needed) and macOS cruft. Everything else — every
 *  `node_modules/`, every `dist/` — MUST be synced for the workspace symlinks to resolve on the worker. */
export const DEFAULT_RSYNC_EXCLUDES: readonly string[] = ['.git', '.DS_Store']

/** One worker in a host file: a hostname, an optional ssh user, an optional slot count. */
export interface HostFileEntry {
	host: string
	user?: string
	slots?: number
}

/** A parsed `--hosts` file: the worker list plus an optional `remoteRoot` (the base scratch dir on each host). */
export interface HostFile {
	workers: HostFileEntry[]
	remoteRoot?: string
}

/** Parse + validate a host file's JSON text. Throws a plain-language `Error` on any shape mistake. */
export function parseHostFile(text: string): HostFile {
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		throw new Error(`host file is not valid JSON: ${(error as Error).message}`, { cause: error })
	}
	if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { workers?: unknown }).workers)) {
		throw new Error('host file must be a JSON object with a `workers` array')
	}
	const raw = parsed as { workers: unknown[]; remoteRoot?: unknown }
	const workers = raw.workers.map((entry, index) => validateHostEntry(entry, index))
	if (workers.length === 0) {
		throw new Error('host file `workers` is empty — list at least one host')
	}
	if (raw.remoteRoot !== undefined && typeof raw.remoteRoot !== 'string') {
		throw new Error('host file `remoteRoot` must be a string')
	}
	return { workers, remoteRoot: raw.remoteRoot }
}

/** Validate one host-file entry, returning the normalised {@link HostFileEntry}. */
function validateHostEntry(entry: unknown, index: number): HostFileEntry {
	if (typeof entry !== 'object' || entry === null) {
		throw new Error(`host file workers[${index}] must be an object`)
	}
	const e = entry as { host?: unknown; user?: unknown; slots?: unknown }
	if (typeof e.host !== 'string' || e.host.length === 0) {
		throw new Error(`host file workers[${index}] needs a non-empty "host"`)
	}
	if (e.user !== undefined && typeof e.user !== 'string') {
		throw new Error(`host file workers[${index}].user must be a string`)
	}
	if (e.slots !== undefined && (!Number.isInteger(e.slots) || (e.slots as number) < 1)) {
		throw new Error(`host file workers[${index}].slots must be a positive integer`)
	}
	return { host: e.host, user: e.user, slots: e.slots as number | undefined }
}

/** A host with its defaults applied: a `localhost` entry becomes a `local` worker, anything else a `remote` one. */
export interface ResolvedHost {
	kind: 'local' | 'remote'
	host: string
	user: string
	/** Explicit slots from the host file; `undefined` ⇒ probe the host's cores, then fall back to `--slots`. */
	slots?: number
}

/** Apply the host-file defaults: `localhost` ⇒ a `LocalWorker`; a missing `user` ⇒ `defaultUser`. Pure (no I/O). */
export function resolveHosts(hostFile: HostFile, opts: { defaultUser: string }): ResolvedHost[] {
	return hostFile.workers.map((entry) => ({
		kind: entry.host === 'localhost' ? 'local' : 'remote',
		host: entry.host,
		user: entry.user ?? opts.defaultUser,
		slots: entry.slots,
	}))
}

/** Where {@link runFarmToOutputs} runs: how many slots, where the summary lands, and where the dist CLIs live. */
export interface FarmRunOptions {
	slots: number
	summaryPath: string
	/** Directory holding the built CLIs (`dist/cli`). The local worker spawns `node <cliDir>/<cli>.js`. */
	cliDir: string
	/**
	 * Pre-built workers (the `--hosts` path builds a mix of {@link LocalWorker} / {@link RemoteWorker}). When
	 * omitted, {@link runFarmToOutputs} builds the single-`localhost` {@link LocalWorker} with `slots` — the
	 * default single-machine behaviour. When provided, `slots` is ignored.
	 */
	workers?: Worker[]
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
	const workers = options.workers ?? [new LocalWorker(options.slots, options.cliDir, spec)]
	const deps: FarmDeps = {
		combine: (jobIds) => combineOutputs(spec, jobIds),
		progress: (line) => {
			process.stderr.write(`${line}\n`)
		},
		now: () => performance.now(),
	}
	try {
		const summary = await runFarm(jobs, workers, deps)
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
	const summary =
		args.hostsPath !== undefined ? await runAcrossHosts(spec, args, cliDir, summaryPath) : await runOnLocalhost(spec, args, cliDir, summaryPath)
	process.stderr.write(
		`farm: ${summary.jobCount} job(s) ok across ${summary.slots} slot(s) on ${summary.workers.length} worker(s) ` +
			`in ${Math.round(summary.wallClockMs)}ms — summary at ${summaryPath}\n`,
	)
}

/** The default single-machine run: one `LocalWorker`, `--slots` (default the CPU count). */
function runOnLocalhost(spec: FarmSpec, args: CliArgs, cliDir: string, summaryPath: string): Promise<FarmSummary> {
	return runFarmToOutputs(spec, { slots: args.slots ?? cpus().length, summaryPath, cliDir })
}

/**
 * The LAN run (`--hosts`): read the host file, build a mixed {@link Worker}[] (preflighting and dropping any
 * unusable host), fail fast if none survive, run the farm, then best-effort clean up each remote scratch dir on
 * full success (on failure the scratch dirs are left in place for debugging).
 */
async function runAcrossHosts(spec: FarmSpec, args: CliArgs, cliDir: string, summaryPath: string): Promise<FarmSummary> {
	const hostFile = parseHostFile(readFileSync(args.hostsPath as string, 'utf8'))
	const resolved = resolveHosts(hostFile, { defaultUser: defaultUser() })
	const localRoot = findRepoRoot(cliDir)
	const runId = `run-${randomBytes(6).toString('hex')}`
	const remoteRoot = hostFile.remoteRoot ?? DEFAULT_REMOTE_ROOT
	const log = (line: string): void => {
		process.stderr.write(`${line}\n`)
	}

	const workers: Worker[] = []
	const remotes: RemoteWorker[] = []
	for (const host of resolved) {
		if (host.kind === 'local') {
			workers.push(new LocalWorker(host.slots ?? args.slots ?? cpus().length, cliDir, spec))
			continue
		}
		const worker = new RemoteWorker({
			host: host.host,
			user: host.user,
			requestedSlots: host.slots,
			fallbackSlots: args.slots,
			spec,
			localRoot,
			localCwd: process.cwd(),
			localOutDir: spec.outDir,
			remoteRoot,
			runId,
			rsyncExcludes: DEFAULT_RSYNC_EXCLUDES,
			run: defaultRemoteRunner(),
		})
		const pf = await worker.preflight(log)
		if (!pf.ok) {
			log(`farm: dropping host ${host.host} — ${pf.reason}`)
			continue
		}
		workers.push(worker)
		remotes.push(worker)
	}

	if (workers.length === 0) {
		throw new Error(
			'no worker survived preflight — nothing to run (check ssh key auth, node >= 18 and rsync on your hosts)',
		)
	}

	let summary: FarmSummary
	try {
		summary = await runFarmToOutputs(spec, { slots: 0, summaryPath, cliDir, workers })
	} catch (error) {
		log(`farm: run failed — remote scratch dirs left under <remoteRoot>/${runId}/ on each host for debugging`)
		throw error
	}
	for (const remote of remotes) {
		await remote.cleanup(log)
	}
	return summary
}

/** The login user a host entry defaults to — the local `$USER` (`USERNAME` on Windows shells), else `root`. */
function defaultUser(): string {
	return process.env.USER ?? process.env.USERNAME ?? 'root'
}

/**
 * Walk up from `startDir` to the monorepo root — the directory holding both `node_modules/` and `packages/`.
 * That is the rsync source: the relative workspace symlinks in `node_modules/` only resolve on the worker if
 * the whole tree below this root is synced.
 */
function findRepoRoot(startDir: string): string {
	let dir = startDir
	for (;;) {
		if (existsSync(join(dir, 'node_modules')) && existsSync(join(dir, 'packages'))) {
			return dir
		}
		const parent = dirname(dir)
		if (parent === dir) {
			throw new Error(`farm: could not find the repo root (a directory with node_modules/ and packages/) above ${startDir}`)
		}
		dir = parent
	}
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`farm: ${error instanceof Error ? error.message : String(error)}\n`)
		process.exit(1)
	})
}
