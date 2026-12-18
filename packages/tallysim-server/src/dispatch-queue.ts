/**
 * A single-lane async queue that **serialises** command dispatch into the one {@link import('tallysim').World}.
 * MCP stdio is request/response, but nothing stops two tool calls (or, once 8.24 lands, an MCP call and a
 * websocket frame) from being in flight at once — and a {@link import('tallysim').World} command such as
 * `injectFault` re-runs the whole attempt, which must never interleave with another command's re-run. The
 * queue makes every enqueued task wait for the previous one to **settle** before it starts, so the shared
 * world is only ever touched by one command at a time, in enqueue order.
 *
 * It is deliberately transport-agnostic and holds no world state: the host (`world-host.ts`) owns the world
 * and routes every dispatch through one of these, and the 8.24 websocket path enqueues onto the **same**
 * instance so the two transports can never interleave.
 */
export class DispatchQueue {
	/** The tail of the chain: resolves once the last-enqueued task has settled (its outcome swallowed). */
	private tail: Promise<unknown> = Promise.resolve()

	/**
	 * Enqueue `task`, running it only after every previously-enqueued task has settled. Returns a promise that
	 * resolves or rejects with `task`'s own outcome; a task that throws does not stall the lane (the next task
	 * still runs), because the internal tail swallows every outcome.
	 */
	run<T>(task: () => Promise<T>): Promise<T> {
		// `.then(task, task)` runs `task` whether the prior task resolved or rejected — one lane, never skipped.
		const result = this.tail.then(task, task)
		this.tail = result.then(
			() => undefined,
			() => undefined,
		)
		return result
	}
}
