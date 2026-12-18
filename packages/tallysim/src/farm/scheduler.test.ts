/**
 * Scheduler tests, driven entirely by **fake workers** — no child processes, no filesystem. They prove the
 * determinism contract and the retry/fail-fast discipline without any real transport, so the scheduling logic
 * is pinned independently of the Node-only {@link LocalWorker} (whose end-to-end behaviour is covered in
 * `cli/farm.test.ts`).
 *
 * The headline test is the determinism anchor: a 2-slot worker whose jobs FINISH in a deliberately scrambled
 * order, asserting `combine` is still called with ids in strict **job order**, not finish order.
 */

import { runFarm, FarmError, type FarmDeps, type JobOutcome, type Worker } from './scheduler.js'
import type { FarmJob } from './spec.js'

const job = (id: string): FarmJob => ({ id, argv: [id] })
const ok = (wallMs = 1): JobOutcome => ({ kind: 'ok', wallMs })
const hostLost = (detail = 'connection dropped'): JobOutcome => ({ kind: 'host-lost', detail })
const jobError = (detail = 'bad spec'): JobOutcome => ({ kind: 'job-error', wallMs: 1, detail })

/** A monotonic clock: 0, 1, 2, … on each call, so `wallClockMs` is a stable, testable number. */
function mkClock(): () => number {
	let t = 0
	return () => t++
}

/** Collecting deps: records the ids `combine` saw (or `undefined` if never called) and every progress line. */
function mkDeps(now: () => number = mkClock()): FarmDeps & { combinedWith?: string[]; lines: string[] } {
	const deps = {
		lines: [] as string[],
		combinedWith: undefined as string[] | undefined,
		combine(ids: string[]): void {
			this.combinedWith = ids
		},
		progress(line: string): void {
			this.lines.push(line)
		},
		now,
	}
	return deps
}

/** Flush the microtask queue so the scheduler processes every settled `run` promise before we assert. */
const drain = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * A worker the test drives by hand: each `run` parks until the test calls {@link finish} for that job id, so
 * the test controls the exact finish order. `active` is the ids currently dispatched to it but not yet finished.
 */
class ControlledWorker implements Worker {
	private readonly parked = new Map<string, (outcome: JobOutcome) => void>()
	constructor(
		readonly name: string,
		readonly slots: number,
	) {}

	run(j: FarmJob): Promise<JobOutcome> {
		return new Promise<JobOutcome>((resolve) => {
			this.parked.set(j.id, resolve)
		})
	}

	get active(): string[] {
		return [...this.parked.keys()]
	}

	finish(id: string, outcome: JobOutcome): void {
		const resolve = this.parked.get(id)
		if (!resolve) {
			throw new Error(`test bug: no parked job "${id}" (active: ${this.active.join(', ') || 'none'})`)
		}
		this.parked.delete(id)
		resolve(outcome)
	}
}

/** A worker that resolves immediately from a per-id script of outcomes (a list ⇒ one per attempt). */
class ScriptedWorker implements Worker {
	private readonly calls = new Map<string, number>()
	constructor(
		readonly name: string,
		readonly slots: number,
		private readonly script: Record<string, JobOutcome | JobOutcome[]>,
	) {}

	run(j: FarmJob): Promise<JobOutcome> {
		const attempt = this.calls.get(j.id) ?? 0
		this.calls.set(j.id, attempt + 1)
		const scripted = this.script[j.id]
		const outcome = Array.isArray(scripted) ? (scripted[attempt] ?? scripted[scripted.length - 1]) : scripted
		return Promise.resolve(outcome ?? ok())
	}

	ranCount(id: string): number {
		return this.calls.get(id) ?? 0
	}
}

describe('runFarm — determinism contract', () => {
	it('concatenates in JOB order regardless of finish order (the determinism anchor)', async () => {
		const jobs = [job('a'), job('b'), job('c'), job('d')]
		const worker = new ControlledWorker('w', 2) // two slots: a, b dispatched first
		const deps = mkDeps()

		const run = runFarm(jobs, [worker], deps)
		await drain()
		expect(worker.active).toEqual(['a', 'b'])

		// Slot B (b) finishes before slot A (a); then the two late jobs finish d-before-c.
		worker.finish('b', ok(10))
		await drain()
		expect(worker.active).toEqual(['a', 'c']) // b freed a unit → c dispatched
		worker.finish('a', ok(20))
		await drain()
		expect(worker.active).toEqual(['c', 'd'])
		worker.finish('d', ok(30))
		await drain()
		worker.finish('c', ok(40))

		const summary = await run
		// Finish order was b, a, d, c — the merge must still be a, b, c, d.
		expect(deps.combinedWith).toEqual(['a', 'b', 'c', 'd'])
		expect(summary.jobs.map((row) => row.id)).toEqual(['a', 'b', 'c', 'd'])
		expect(summary.jobCount).toBe(4)
		expect(summary.slots).toBe(2)
	})

	it('a single-slot run is strictly sequential and still merges in job order', async () => {
		const jobs = [job('a'), job('b'), job('c')]
		const worker = new ScriptedWorker('w', 1, {})
		const deps = mkDeps()
		const summary = await runFarm(jobs, [worker], deps)
		expect(deps.combinedWith).toEqual(['a', 'b', 'c'])
		expect(summary.jobs.map((row) => row.id)).toEqual(['a', 'b', 'c'])
	})
})

describe('runFarm — edge cases', () => {
	it('zero jobs is a well-formed no-op: combine([]), empty summary, success', async () => {
		const worker = new ScriptedWorker('w', 2, {})
		const deps = mkDeps()
		const summary = await runFarm([], [worker], deps)
		expect(deps.combinedWith).toEqual([])
		expect(summary.jobs).toEqual([])
		expect(summary.jobCount).toBe(0)
	})

	it('slots > jobs leaves surplus slots idle without error', async () => {
		const worker = new ScriptedWorker('w', 4, {})
		const deps = mkDeps()
		const summary = await runFarm([job('a')], [worker], deps)
		expect(deps.combinedWith).toEqual(['a'])
		expect(summary.slots).toBe(4)
		expect(summary.jobCount).toBe(1)
	})

	it('pools slots across multiple workers and tallies each in the summary', async () => {
		const fast = new ScriptedWorker('fast', 2, {})
		const slow = new ScriptedWorker('slow', 1, {})
		const deps = mkDeps()
		const summary = await runFarm([job('a'), job('b'), job('c')], [fast, slow], deps)
		expect(summary.slots).toBe(3)
		expect(deps.combinedWith).toEqual(['a', 'b', 'c'])
		const total = summary.workers.reduce((sum, w) => sum + w.jobsRun, 0)
		expect(total).toBe(3)
		expect(summary.workers.map((w) => w.name).sort()).toEqual(['fast', 'slow'])
	})

	it('throws synchronously when there are jobs but no slots', () => {
		const deps = mkDeps()
		expect(() => runFarm([job('a')], [new ScriptedWorker('w', 0, {})], deps)).toThrow(/no slots/)
	})
})

describe('runFarm — retry on a lost host', () => {
	it('requeues a lost job once and succeeds on the retry (summary records retries: 1)', async () => {
		const worker = new ScriptedWorker('w', 1, { a: [hostLost(), ok(7)] })
		const deps = mkDeps()
		const summary = await runFarm([job('a')], [worker], deps)
		expect(deps.combinedWith).toEqual(['a'])
		expect(summary.jobs[0]).toMatchObject({ id: 'a', worker: 'w', retries: 1 })
		expect(worker.ranCount('a')).toBe(2)
	})

	it('a second host-lost for one job fails the farm (no combine)', async () => {
		const worker = new ScriptedWorker('w', 1, { a: [hostLost('drop 1'), hostLost('drop 2')] })
		const deps = mkDeps()
		await expect(runFarm([job('a')], [worker], deps)).rejects.toMatchObject({
			name: 'FarmError',
			jobId: 'a',
		})
		expect(deps.combinedWith).toBeUndefined()
		expect(worker.ranCount('a')).toBe(2)
	})
})

describe('runFarm — fail-fast, drain-first', () => {
	it('a job-error is never retried, fails fast, drains in-flight jobs, and skips combine', async () => {
		const jobs = [job('a'), job('b'), job('c')]
		const worker = new ControlledWorker('w', 2) // a, b dispatched; c pending
		const deps = mkDeps()
		const run = runFarm(jobs, [worker], deps)
		await drain()
		expect(worker.active).toEqual(['a', 'b'])

		worker.finish('a', jobError('exit 1'))
		await drain()
		// Fail-fast: c must NOT be dispatched after the failure; b stays in-flight to drain.
		expect(worker.active).toEqual(['b'])

		worker.finish('b', ok(5))
		await expect(run).rejects.toBeInstanceOf(FarmError)
		await run.catch((error: FarmError) => {
			expect(error.jobId).toBe('a')
			expect(error.detail).toContain('exit 1')
			// b drained to completion before the farm rejected, so it is in `completed`; a and c are not.
			expect(error.completed.map((row) => row.id)).toEqual(['b'])
		})
		expect(deps.combinedWith).toBeUndefined()
	})

	it('a worker that throws is treated as a (non-retried) job-error', async () => {
		const worker: Worker = {
			name: 'w',
			slots: 1,
			run: () => Promise.reject(new Error('kaboom')),
		}
		const deps = mkDeps()
		await expect(runFarm([job('a')], [worker], deps)).rejects.toMatchObject({ name: 'FarmError', jobId: 'a' })
		expect(deps.combinedWith).toBeUndefined()
	})
})
