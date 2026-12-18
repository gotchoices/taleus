/**
 * The farm scheduler: the pure, platform-neutral core that keeps a fixed pool of parallel slots busy with a
 * list of jobs and, on full success, concatenates their outputs in **job order**. It touches no filesystem and
 * no Node globals — every side effect (running a job, writing a progress line, reading the clock, building the
 * combined artifact) is injected through {@link Worker} / {@link FarmDeps} — so it lives under `src/` (not
 * `src/cli/`), passes the `no-node-globals` guard, and makes no assumption that jobs run locally. The LAN
 * transport (`feat-tallysim-farm-lan`) plugs a remote {@link Worker} into this same seam.
 *
 * The determinism contract: which worker/slot runs a job, and the order jobs *finish*, never affect a job's
 * output bytes (those come from its argv alone, run by a deterministic CLI) nor the combined artifact
 * (concatenated strictly in job order via {@link FarmDeps.combine}, never finish order).
 *
 * Scheduling discipline:
 * - **Slot pool.** Total parallelism is `Σ worker.slots`. A queue of pending jobs (in job order) and a set of
 *   free (worker, slot) units: whenever a unit is free and a job is pending, dispatch the next pending job;
 *   when a job settles, free its unit and dispatch the next. A fast worker pulls more jobs, a slow one fewer.
 * - **Retry once on a lost host.** A `host-lost` outcome means the job never ran to completion (connection
 *   dropped); requeue it once to any free unit. A second loss for the same job fails the farm.
 * - **Fail-fast, drain-first.** On the first `job-error` (a deterministic failure — never retried) or a second
 *   `host-lost`, stop dispatching new jobs, let the already-running jobs drain, then reject with a
 *   {@link FarmError}. On failure {@link FarmDeps.combine} is NOT called — no combined artifact for a failed farm.
 */

import type { FarmJob } from './spec.js'

export interface Worker {
	/** Host label for the progress prefix and the summary (`'localhost'`, a hostname). */
	readonly name: string
	/** How many jobs this worker runs at once. */
	readonly slots: number
	/** Run one job to completion; forward its own progress lines through `onProgress`. Resolves, never rejects. */
	run(job: FarmJob, onProgress: (line: string) => void): Promise<JobOutcome>
}

export type JobOutcome =
	/** The CLI exited 0 and wrote every declared output file. */
	| { kind: 'ok'; wallMs: number }
	/** The CLI exited non-zero / an output file is missing — a deterministic failure; do NOT retry. */
	| { kind: 'job-error'; wallMs: number; detail: string }
	/** Transport/connection failure — the job never ran to completion; retry elsewhere. */
	| { kind: 'host-lost'; detail: string }

export interface FarmDeps {
	/**
	 * Called once, after every job is `ok`, to build each combined artifact by concatenating the per-job output
	 * files IN JOB ORDER. Injected so the pure scheduler never touches the filesystem.
	 */
	combine(jobIdsInOrder: string[]): void
	/** One host/slot-prefixed progress line, written line-atomically (stderr in the CLI). */
	progress(line: string): void
	/** Monotonic clock, injected for testable summary timings. */
	now(): number
}

/** One finished job's provenance row — host names and timings, so NOT byte-deterministic (kept out of data). */
export interface FarmSummaryJob {
	id: string
	worker: string
	wallMs: number
	retries: number
}

export interface FarmSummary {
	/** The finished jobs, in job order. */
	jobs: FarmSummaryJob[]
	jobCount: number
	totalRetries: number
	/** Total parallelism offered — `Σ worker.slots`. */
	slots: number
	/** Wall-clock span of the whole farm, from the injected `now()`. */
	wallClockMs: number
	/** Per-worker tally (distinct worker names): offered slots and jobs actually run. */
	workers: { name: string; slots: number; jobsRun: number }[]
}

/** Rejection type of {@link runFarm}: names the job that failed, the reason, and the jobs that finished first. */
export class FarmError extends Error {
	constructor(
		readonly jobId: string,
		readonly detail: string,
		readonly completed: FarmSummaryJob[],
	) {
		super(`farm failed on job "${jobId}": ${detail}`)
		this.name = 'FarmError'
	}
}

/** `message` of an unknown thrown value, without assuming it is an `Error`. */
function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

/**
 * Run `jobs` across `workers`, keeping every slot busy, and (on full success) concatenate the outputs in job
 * order via `deps.combine`. Resolves with a {@link FarmSummary}; rejects with a {@link FarmError} on the first
 * `job-error` or a second `host-lost` for one job (after the in-flight jobs drain). Throws synchronously only
 * for a config error (jobs to run but no slots at all).
 */
export function runFarm(jobs: FarmJob[], workers: Worker[], deps: FarmDeps): Promise<FarmSummary> {
	const totalSlots = workers.reduce((sum, worker) => sum + worker.slots, 0)
	if (jobs.length > 0 && totalSlots === 0) {
		throw new Error('runFarm: there are jobs to run but Σ worker.slots is 0 — no slots to dispatch to')
	}

	const startedAt = deps.now()
	// Pending jobs in job order; each carries how many times it has already been requeued after a lost host.
	const pending: { job: FarmJob; retries: number }[] = jobs.map((job) => ({ job, retries: 0 }))
	// Free (worker, slot) units: each worker repeated `slots` times. A job dispatches to any free unit; the
	// worker itself labels which of its own slots is in use (the scheduler only guarantees the concurrency cap).
	const freeUnits: Worker[] = []
	for (const worker of workers) {
		for (let slot = 0; slot < worker.slots; slot++) {
			freeUnits.push(worker)
		}
	}

	const completed = new Map<string, FarmSummaryJob>()
	const jobsRunByWorker = new Map<string, number>()
	let inFlight = 0
	let failure: { jobId: string; detail: string } | undefined
	let finished = false

	return new Promise<FarmSummary>((resolve, reject) => {
		const orderedCompleted = (): FarmSummaryJob[] =>
			jobs.map((job) => completed.get(job.id)).filter((row): row is FarmSummaryJob => row !== undefined)

		const buildSummary = (): FarmSummary => {
			const rows = orderedCompleted()
			const names = workers.map((worker) => worker.name).filter((name, i, all) => all.indexOf(name) === i)
			return {
				jobs: rows,
				jobCount: rows.length,
				totalRetries: rows.reduce((sum, row) => sum + row.retries, 0),
				slots: totalSlots,
				wallClockMs: deps.now() - startedAt,
				workers: names.map((name) => ({
					name,
					slots: workers.filter((worker) => worker.name === name).reduce((sum, worker) => sum + worker.slots, 0),
					jobsRun: jobsRunByWorker.get(name) ?? 0,
				})),
			}
		}

		// Resolve/reject exactly once, only when no job is still running.
		const settleIfIdle = (): void => {
			if (inFlight > 0 || finished) {
				return
			}
			finished = true
			if (failure) {
				reject(new FarmError(failure.jobId, failure.detail, orderedCompleted()))
				return
			}
			try {
				deps.combine(jobs.map((job) => job.id))
			} catch (error) {
				reject(new FarmError('(combine)', `combining outputs failed: ${errorMessage(error)}`, orderedCompleted()))
				return
			}
			resolve(buildSummary())
		}

		const recordFailure = (jobId: string, detail: string): void => {
			if (!failure) {
				failure = { jobId, detail }
				deps.progress(`[farm] failing on job "${jobId}": ${detail} — draining in-flight jobs`)
			}
		}

		const handle = (worker: Worker, item: { job: FarmJob; retries: number }, outcome: JobOutcome): void => {
			if (outcome.kind === 'ok') {
				jobsRunByWorker.set(worker.name, (jobsRunByWorker.get(worker.name) ?? 0) + 1)
				completed.set(item.job.id, { id: item.job.id, worker: worker.name, wallMs: outcome.wallMs, retries: item.retries })
				deps.progress(`[${worker.name}] ${item.job.id}: ok (${outcome.wallMs}ms)`)
				return
			}
			if (outcome.kind === 'host-lost') {
				if (item.retries >= 1) {
					recordFailure(item.job.id, `host lost twice: ${outcome.detail}`)
				} else if (!failure) {
					deps.progress(`[${worker.name}] ${item.job.id}: host lost, requeueing — ${outcome.detail}`)
					pending.unshift({ job: item.job, retries: item.retries + 1 })
				}
				return
			}
			// job-error: a deterministic failure of the job itself; never retried.
			recordFailure(item.job.id, outcome.detail)
		}

		const dispatch = async (worker: Worker, item: { job: FarmJob; retries: number }): Promise<void> => {
			try {
				let outcome: JobOutcome
				try {
					outcome = await worker.run(item.job, (line) => deps.progress(line))
				} catch (error) {
					// The Worker contract says run resolves with a JobOutcome; a throw is a worker bug. Treat it as a
					// deterministic (non-retried) job failure so the farm fails loudly rather than hanging or looping.
					outcome = { kind: 'job-error', wallMs: 0, detail: `worker "${worker.name}" threw: ${errorMessage(error)}` }
				}
				inFlight--
				freeUnits.push(worker)
				handle(worker, item, outcome)
				pump()
			} catch (error) {
				// handle()/pump()/progress() are not expected to throw; if one does, fail the farm rather than leave
				// the promise forever pending on a lost in-flight count.
				if (!finished) {
					finished = true
					reject(error instanceof Error ? error : new Error(String(error)))
				}
			}
		}

		const pump = (): void => {
			while (!failure && freeUnits.length > 0 && pending.length > 0) {
				const worker = freeUnits.pop() as Worker
				const item = pending.shift() as { job: FarmJob; retries: number }
				inFlight++
				// Emit a line the instant a job dispatches, so the farm is never silent even before the child's own
				// per-period/per-cell stderr starts flowing (the idle-timeout discipline the batch CLIs follow).
				deps.progress(`[${worker.name}] ${item.job.id}: started`)
				void dispatch(worker, item)
			}
			settleIfIdle()
		}

		pump()
	})
}
