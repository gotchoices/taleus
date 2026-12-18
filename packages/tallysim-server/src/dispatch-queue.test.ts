/**
 * The single-lane {@link DispatchQueue} — the host's guarantee that two in-flight commands (an MCP call and,
 * once 8.24 lands, a websocket frame) can never interleave their re-runs into the one shared `World`. Covers:
 * tasks never overlap and complete in enqueue order; each `run` resolves/rejects with its own task's outcome;
 * and a throwing task does not stall the lane (the next task still runs).
 */

import { DispatchQueue } from './dispatch-queue.js'

/** Resolve after `ms`, used to force a task to still be in flight when the next is enqueued. */
function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('DispatchQueue', () => {
	it('runs tasks one at a time, in enqueue order, never overlapping', async () => {
		const queue = new DispatchQueue()
		const events: string[] = []
		let active = 0
		const task = (id: number, ms: number) => async () => {
			active++
			expect(active).toBe(1) // never more than one task in its critical section at once
			events.push(`start${id}`)
			await delay(ms)
			events.push(`end${id}`)
			active--
			return id
		}
		// Enqueue a slow task first, then two fast ones: order must still be 0, 1, 2 — not fastest-first.
		const results = await Promise.all([queue.run(task(0, 30)), queue.run(task(1, 1)), queue.run(task(2, 1))])
		expect(results).toEqual([0, 1, 2])
		expect(events).toEqual(['start0', 'end0', 'start1', 'end1', 'start2', 'end2'])
	})

	it('resolves each run() with its own task’s value', async () => {
		const queue = new DispatchQueue()
		await expect(queue.run(() => Promise.resolve('a'))).resolves.toBe('a')
		await expect(queue.run(() => Promise.resolve('b'))).resolves.toBe('b')
	})

	it('rejects the failing run() but does not stall the lane: the next task still runs', async () => {
		const queue = new DispatchQueue()
		const failing = queue.run(() => Promise.reject(new Error('boom')))
		const next = queue.run(() => Promise.resolve('survived'))
		await expect(failing).rejects.toThrow('boom')
		await expect(next).resolves.toBe('survived')
	})
})
