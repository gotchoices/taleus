/**
 * `RemoteWorker` — a farm {@link Worker} that runs jobs on another machine on the developer's LAN over `ssh`,
 * copying the built code out and each job's output back with `rsync`. It plugs into the exact seam the farm
 * core already defines (`farm/scheduler.ts`): the scheduler, job model, job-order determinism and the
 * retry-once-on-`host-lost` logic are reused unchanged — this file only has to *raise* `host-lost` on the
 * right transport failures and `job-error` on a genuine (deterministic) job failure.
 *
 * It is Node-only (it shells out to `ssh` / `rsync`), so it lives under `src/cli/` beside `farm.ts`: excluded
 * from the platform-neutral build (`tsconfig.build.json`) and exempt from the `no-node-globals` guard, compiled
 * with node types by `tsconfig.cli.json`.
 *
 * ── Build distribution (rsync the built tree) ──────────────────────────────────────────────────────────────
 * The farm runs from the locally-built tree (you build first, as for any farm run — the farm never builds), then
 * `rsync -a`s the whole repo tree to a per-run scratch dir on each worker.
 * It works with no per-host install because the yarn workspace symlinks in `node_modules/` are **relative**
 * (`taleus-core -> ../packages/taleus-core`) under `nodeLinker: node-modules`: syncing with symlinks preserved
 * keeps them pointing inside the synced tree, so on the worker `node <scratch>/packages/tallysim/dist/cli/<cli>.js`
 * resolves `taleus-core` / `tallynet` / `@noble/curves` out of `<scratch>/node_modules` with no `yarn install`.
 * The one-time first sync is the only expensive one; later runs are incremental (rsync delta transfer).
 *
 * ── Failure → outcome mapping (what the scheduler's retry keys off) ────────────────────────────────────────
 * - `ssh` connection failure (exit 255 / killed) → `host-lost`: the job never ran to completion, so the
 *   scheduler retries it once (on the next free slot — not guaranteed a different host; see `farm/scheduler.ts`).
 * - The remote CLI exited non-zero, OR it exited 0 but wrote no (non-empty) output — both folded into one `ssh`
 *   command whose trailing `test -s <part>` checks turn a missing output into a non-zero exit → `job-error`: a
 *   deterministic failure (a bad spec fails identically on every host), never retried.
 * - Copy-back `rsync` failed for any reason → `host-lost`: the output never arrived locally, so retry it once
 *   rather than leave a silently missing part in the merge.
 *
 * Every external process goes through an injected {@link RemoteRunner}, so the exact command built for a job —
 * and the outcome classification it drives — is unit-testable with a fake runner and no real network.
 */

import { spawn } from 'node:child_process'
import { isAbsolute, posix, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { partPath, type FarmJob, type FarmSpec, type JobOutcome, type Worker } from '../index.js'

/** Base `ssh` options: never prompt (key auth is assumed; a prompt would hang) and fail fast on connect. */
const SSH_OPTS: readonly string[] = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']

/**
 * The preflight probe: print the node version, then the core count (`nproc` on Linux, `sysctl` on macOS). The
 * version check gates with `&&` so a missing `node` exits non-zero *before* the core probe; the probe itself is
 * `|| true` so a box without either tool still exits 0 (the slot count then falls back to `--slots`).
 */
const PROBE_CMD = 'node --version && (nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || true)'

/** One external command the worker shells out to (`ssh` or `rsync`), as a program kind + argv — injected so
 *  the exact command, and the classification it drives, are assertable in a test without a real network. */
export interface RemoteCommand {
	readonly tool: 'ssh' | 'rsync'
	/** The full argument vector (without the leading `ssh` / `rsync` binary name). */
	readonly argv: string[]
}

/** The result of one {@link RemoteCommand}. */
export interface RemoteResult {
	/** Process exit code; `null` when killed by a signal (e.g. an interrupt) — both treated as a lost host. */
	readonly code: number | null
	/** Full stdout (small — version/core probe; a job writes its data to a file, not stdout). */
	readonly stdout: string
	/** A short tail of stderr, for a failure `detail`. */
	readonly stderrTail: string
}

/**
 * Runs one {@link RemoteCommand}, forwarding each stderr line to `onLine` (so a running job's progress streams
 * back prefixed). Resolves with the exit code — a spawn failure is reported as `code: null`, never a rejection,
 * so the worker's `run` honours the scheduler's "resolve, never reject" contract.
 */
export type RemoteRunner = (command: RemoteCommand, onLine?: (line: string) => void) => Promise<RemoteResult>

/** Everything a {@link RemoteWorker} needs; the Node CLI (`farm.ts`) fills it in from the host file + flags. */
export interface RemoteWorkerConfig {
	/** The worker's hostname — also its {@link Worker.name} and progress prefix. */
	readonly host: string
	/** The ssh login user (`<user>@<host>`). */
	readonly user: string
	/** Slots the host file gave explicitly; `undefined` ⇒ preflight probes the core count, then `fallbackSlots`. */
	readonly requestedSlots?: number
	/** The `--slots` fallback when slots are neither given nor probeable. */
	readonly fallbackSlots?: number
	/** The farm spec — only `cli` and `outputs` are read here. */
	readonly spec: FarmSpec
	/** Absolute local repo root: the rsync source, and the base for rewriting a repo-tree spec path to scratch. */
	readonly localRoot: string
	/** Absolute local cwd that a job's (possibly relative) spec-path argv resolves against. */
	readonly localCwd: string
	/** Where copy-back lands locally — the spec's `outDir` as given (relative paths resolve against the cwd). */
	readonly localOutDir: string
	/** Base scratch dir on the remote (may start with `~`, expanded by the remote shell). */
	readonly remoteRoot: string
	/** This farm run's id; the per-run scratch dir is `<remoteRoot>/<runId>` (fresh per run ⇒ no collision). */
	readonly runId: string
	/** `rsync` excludes for the built-tree sync (at least `.git`). */
	readonly rsyncExcludes: readonly string[]
	/** The injected ssh/rsync runner ({@link defaultRemoteRunner} in production). */
	readonly run: RemoteRunner
}

/** `message` of an unknown thrown value, without assuming it is an `Error`. */
function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

/** POSIX single-quote `s` for a remote shell command (wrap in `'…'`, escaping any embedded `'`). */
function shQuote(s: string): string {
	return `'${s.split("'").join("'\\''")}'`
}

/** Rewrite an OS path to POSIX separators (the remote is Linux/macOS). A no-op on a POSIX host. */
function toPosix(path: string): string {
	return path.split(/[\\/]/).join('/')
}

/** The node MAJOR version in `v20.11.0`-style text, or `undefined` if none is present. */
export function parseNodeMajor(stdout: string): number | undefined {
	const match = /v(\d+)\./.exec(stdout)
	return match ? Number(match[1]) : undefined
}

/** The first all-digits line in the probe output — the `nproc` / `sysctl` core count — or `undefined`. */
export function parseCoreCount(stdout: string): number | undefined {
	for (const line of stdout.split('\n')) {
		if (/^\d+$/.test(line.trim())) {
			return Number(line.trim())
		}
	}
	return undefined
}

/**
 * A farm worker backed by one LAN machine over ssh/rsync. Call {@link preflight} once (liveness, node-version +
 * core probe, scratch-dir create, built-tree sync, dependency-resolution smoke test) before handing the worker
 * to the scheduler; a host that fails preflight is dropped by the caller. {@link run} then dispatches one job,
 * and {@link cleanup} best-effort removes the scratch dir on full success.
 */
export class RemoteWorker implements Worker {
	private slotCount: number
	/** Free display-slot numbers (1-based), handed out per concurrent `run` for the progress prefix. */
	private readonly freeSlots: number[] = []

	constructor(private readonly cfg: RemoteWorkerConfig) {
		this.slotCount = cfg.requestedSlots ?? cfg.fallbackSlots ?? 1
		this.rebuildSlots()
	}

	get name(): string {
		return this.cfg.host
	}

	get slots(): number {
		return this.slotCount
	}

	/** `<remoteRoot>/<runId>` — this run's scratch dir on the worker (kept with any leading `~` for the shell). */
	// NOTE: the scratch path is left UNQUOTED in `cd`/`mkdir`/`rm -rf` so a leading `~` expands remotely — so
	// `remoteRoot` must be a shell-safe path (no spaces/metacharacters). The default `~/.tallysim-farm` is safe;
	// if a UI ever lets a user set an arbitrary remoteRoot, validate it or expand `~` another way before trusting it.
	get scratch(): string {
		return posix.join(this.cfg.remoteRoot, this.cfg.runId)
	}

	private get target(): string {
		return `${this.cfg.user}@${this.cfg.host}`
	}

	/** (Re)fill `freeSlots` to `slotCount` — called on construction and again once preflight resolves the count. */
	private rebuildSlots(): void {
		this.freeSlots.length = 0
		for (let i = 1; i <= this.slotCount; i++) {
			this.freeSlots.push(i)
		}
	}

	/** Run a command through the injected runner, turning a spawn rejection into a `code: null` result so the
	 *  caller never has to catch (it maps `null` to the same lost-host outcome a dropped connection would). */
	private async exec(command: RemoteCommand, onLine?: (line: string) => void): Promise<RemoteResult> {
		try {
			return await this.cfg.run(command, onLine)
		} catch (error) {
			return { code: null, stdout: '', stderrTail: `could not spawn ${command.tool}: ${errorMessage(error)}` }
		}
	}

	private ssh(command: string, onLine?: (line: string) => void): Promise<RemoteResult> {
		return this.exec({ tool: 'ssh', argv: [...SSH_OPTS, this.target, command] }, onLine)
	}

	/**
	 * Preflight this host once per run. Returns `{ ok: true }` if the host is usable, or `{ ok: false, reason }`
	 * with a plain-language reason the caller logs before dropping the host. Steps, in order: probe node version
	 * + core count, create the scratch dir, rsync the built tree, smoke-test dependency resolution.
	 */
	async preflight(log: (line: string) => void): Promise<{ ok: boolean; reason?: string }> {
		log(`farm: [${this.name}] preflight — checking node and probing cores`)
		const probe = await this.ssh(PROBE_CMD)
		if (probe.code === null || probe.code === 255) {
			return { ok: false, reason: `unreachable over ssh (${probe.stderrTail || 'connection failed'})` }
		}
		if (probe.code !== 0) {
			return { ok: false, reason: `node not runnable (exit ${probe.code}: ${probe.stderrTail || probe.stdout.trim()})` }
		}
		const major = parseNodeMajor(probe.stdout)
		if (major === undefined) {
			return { ok: false, reason: `could not read a node version from "${probe.stdout.trim()}"` }
		}
		if (major < 18) {
			return { ok: false, reason: `node ${major} is too old (need >= 18)` }
		}
		this.slotCount = this.cfg.requestedSlots ?? parseCoreCount(probe.stdout) ?? this.cfg.fallbackSlots ?? 1
		this.rebuildSlots()

		log(`farm: [${this.name}] node ${major}, ${this.slotCount} slot(s); creating scratch ${this.scratch}`)
		const mk = await this.ssh(`mkdir -p ${this.scratch}/out ${this.scratch}/specs`)
		if (mk.code !== 0) {
			return { ok: false, reason: `could not create scratch dir (exit ${mk.code}: ${mk.stderrTail})` }
		}

		log(`farm: [${this.name}] syncing built tree (first sync copies the repo; later runs are incremental)`)
		const sync = await this.exec({ tool: 'rsync', argv: this.syncArgv() }, (line) => log(`farm: [${this.name}] rsync: ${line}`))
		if (sync.code !== 0) {
			return { ok: false, reason: `rsync of the built tree failed (exit ${sync.code}: ${sync.stderrTail})` }
		}

		log(`farm: [${this.name}] smoke-testing dependency resolution`)
		const smoke = await this.ssh(this.smokeCmd())
		if (smoke.code !== 0) {
			return {
				ok: false,
				reason:
					`dependency resolution smoke test failed (exit ${smoke.code}: ${smoke.stderrTail}) — ` +
					`if a toolchain emitted absolute workspace symlinks, re-run the farm after adding rsync --copy-links`,
			}
		}
		return { ok: true }
	}

	/** The `rsync -a` of the whole built tree, source → `<target>:<scratch>/`, with the configured excludes. */
	private syncArgv(): string[] {
		const excludes = this.cfg.rsyncExcludes.flatMap((pattern) => ['--exclude', pattern])
		return ['-a', ...excludes, `${this.cfg.localRoot}/`, `${this.target}:${this.scratch}/`]
	}

	/** Resolve the two workspace deps the CLI needs, from the tallysim package dir, against the synced tree. */
	private smokeCmd(): string {
		return `cd ${this.scratch}/packages/tallysim && node -e 'require.resolve("taleus-core"); require.resolve("tallynet")'`
	}

	async run(job: FarmJob, onProgress: (line: string) => void): Promise<JobOutcome> {
		// The scheduler never runs more than `slots` jobs on this worker at once, so a free slot always exists.
		const slot = this.freeSlots.pop() ?? 1
		const prefix = `[${this.name}#${slot}] `
		const emit = (line: string): void => onProgress(`${prefix}${line}`)
		const started = performance.now()
		try {
			const { argv, pushFile } = this.remoteArgv(job)
			if (pushFile !== undefined) {
				const push = await this.exec({ tool: 'rsync', argv: ['-a', pushFile.localPath, `${this.target}:${pushFile.remotePath}`] }, emit)
				if (push.code !== 0) {
					return { kind: 'host-lost', detail: `pushing out-of-tree spec for ${job.id} to ${this.name} failed (exit ${push.code}): ${push.stderrTail}` }
				}
			}
			const result = await this.ssh(this.jobCommand(job, argv), emit)
			const wallMs = Math.round(performance.now() - started)
			if (result.code === null || result.code === 255) {
				return { kind: 'host-lost', detail: `ssh to ${this.name} lost (exit ${result.code ?? 'signal'}): ${result.stderrTail}` }
			}
			if (result.code !== 0) {
				return { kind: 'job-error', wallMs, detail: `${this.cfg.spec.cli} on ${this.name} exited ${result.code} or wrote no output: ${result.stderrTail}` }
			}
			const lost = await this.copyBack(job, emit)
			return lost ?? { kind: 'ok', wallMs }
		} finally {
			this.freeSlots.push(slot)
		}
	}

	/**
	 * The remote argv for a job: rewrite its spec path (argv[0], the batch CLIs' first positional) to where the
	 * spec lives on the worker. A spec inside the repo tree rides the whole-tree sync (same repo-relative path
	 * under the scratch root); an ad-hoc spec outside the tree is pushed into `<scratch>/specs/<id>.json` per job.
	 */
	private remoteArgv(job: FarmJob): { argv: string[]; pushFile?: { localPath: string; remotePath: string } } {
		// NOTE: this rewrites argv[0] only, on the assumption it is the spec path — true for every batch CLI
		// (trade/sweep/simulate/consensus all take <spec> as the first positional). A future farm `cli` whose
		// first positional is not a repo path would need a smarter (per-arg) path rewrite here.
		const [specArg, ...rest] = job.argv
		if (specArg === undefined) {
			return { argv: [] } // defensive: the batch CLIs always take a spec; an empty argv just runs nothing useful
		}
		const absSpec = resolve(this.cfg.localCwd, specArg)
		const rel = relative(this.cfg.localRoot, absSpec)
		const insideTree = rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)
		if (insideTree) {
			return { argv: [toPosix(rel), ...rest] }
		}
		const remoteRel = posix.join('specs', `${job.id}.json`)
		return { argv: [remoteRel, ...rest], pushFile: { localPath: absSpec, remotePath: posix.join(this.scratch, remoteRel) } }
	}

	/**
	 * The one ssh command for a job: `cd <scratch>`, run the CLI with the rewritten argv + the injected output
	 * flags (relative to the scratch cwd), then `test -s` each declared output. Folding the output checks into
	 * the same command makes "CLI exited 0 but wrote nothing" a non-zero exit — a `job-error`, not a false `ok`.
	 */
	private jobCommand(job: FarmJob, argv: string[]): string {
		const cli = `packages/tallysim/dist/cli/${this.cfg.spec.cli}.js`
		const outFlags = this.cfg.spec.outputs.flatMap((ext) => [ext === 'jsonl' ? '--jsonl' : '--csv', `out/${job.id}.${ext}`])
		const node = `node ${shQuote(cli)} ${[...argv, ...outFlags].map(shQuote).join(' ')}`
		const checks = this.cfg.spec.outputs.map((ext) => `test -s ${shQuote(`out/${job.id}.${ext}`)}`)
		// `cd <scratch>` is left unquoted so the remote shell expands any leading `~` in the scratch path.
		return [`cd ${this.scratch}`, node, ...checks].join(' && ')
	}

	/** Copy each declared output file back to the local `outDir`. A failed copy → `host-lost` (never arrived). */
	private async copyBack(job: FarmJob, emit: (line: string) => void): Promise<JobOutcome | undefined> {
		for (const ext of this.cfg.spec.outputs) {
			const remote = posix.join(this.scratch, 'out', `${job.id}.${ext}`)
			const local = partPath(this.cfg.localOutDir, job.id, ext)
			const back = await this.exec({ tool: 'rsync', argv: ['-a', `${this.target}:${remote}`, local] }, emit)
			if (back.code !== 0) {
				return { kind: 'host-lost', detail: `copy-back of ${job.id}.${ext} from ${this.name} failed (exit ${back.code}): ${back.stderrTail}` }
			}
		}
		return undefined
	}

	/** Best-effort remove the scratch dir on full success. On failure the farm leaves it for debugging (not us). */
	async cleanup(log: (line: string) => void): Promise<void> {
		const result = await this.ssh(`rm -rf ${this.scratch}`)
		if (result.code !== 0) {
			log(`farm: [${this.name}] could not remove scratch ${this.scratch} (exit ${result.code}) — remove it by hand if needed`)
		}
	}
}

/**
 * The production {@link RemoteRunner}: spawn `ssh` / `rsync` directly (never through a shell, so no local-shell
 * quoting), stream each stderr line to `onLine`, capture stdout and a rolling stderr tail. Resolves with the
 * exit code; a spawn error resolves as `code: null` rather than rejecting.
 */
export function defaultRemoteRunner(): RemoteRunner {
	return (command, onLine) => spawnCommand(command.tool, command.argv, onLine)
}

function spawnCommand(bin: string, argv: string[], onLine?: (line: string) => void): Promise<RemoteResult> {
	return new Promise((resolveResult) => {
		const child = spawn(bin, argv, { stdio: ['ignore', 'pipe', 'pipe'] })
		let stdout = ''
		let buffer = ''
		const tail: string[] = []
		const emit = (line: string): void => {
			onLine?.(line)
			tail.push(line)
			if (tail.length > 40) {
				tail.shift()
			}
		}
		child.stdout?.setEncoding('utf8')
		child.stdout?.on('data', (chunk: string) => {
			stdout += chunk
		})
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
		child.on('error', (error) => {
			resolveResult({ code: null, stdout, stderrTail: `${tail.join('\n')}\n${errorMessage(error)}`.trim() })
		})
		child.on('close', (code) => {
			if (buffer.length > 0) {
				emit(buffer) // flush a trailing partial line
			}
			resolveResult({ code, stdout, stderrTail: tail.join('\n') })
		})
	})
}
