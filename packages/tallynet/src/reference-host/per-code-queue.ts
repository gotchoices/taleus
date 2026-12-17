/**
 * The host's ordering duty (integration guide § 3, *Idempotence and ordering*): never run two `ingest`s
 * for one `transactionCode` at once — `ingest` reads, merges, then saves across `await` points. One queue
 * per member host; every host-initiated node call that ingests (a transport delivery, `abort`, a § 6
 * action fact) runs through it, keyed by the lift's code.
 *
 * NOTE: the node's own re-entry — the recovery loop's pull, driver timers — calls `ingest`/`advance`
 * internally and does not pass through here; the host cannot wrap it (question log item 14).
 */
export class PerCodeQueue {
	private readonly tails = new Map<string, Promise<void>>()
	private readonly running = new Map<string, number>()
	private peak = 0

	/** Run `task` after every earlier task for `code` has settled. Rejects exactly when `task` does. */
	run<T>(code: string, task: () => Promise<T>): Promise<T> {
		const prior = this.tails.get(code) ?? Promise.resolve()
		const result = prior.then(() => this.track(code, task))
		// The tail ignores the outcome only so one failed task cannot stall the code's later tasks; the
		// caller still receives the rejection through `result`.
		const tail = result.then(settledEither, settledEither)
		this.tails.set(code, tail)
		void tail.then(() => this.forgetIfLast(code, tail))
		return result
	}

	/**
	 * The most tasks ever in flight at once for any one code. The scenarios assert it never exceeds 1.
	 * NOTE: it counts only work run through this queue, so it checks the queue itself, not the node's
	 * own re-entry (see above); if the scenarios need the node-wide claim, count overlapping ingests at
	 * the store instead.
	 */
	get maxInFlight(): number {
		return this.peak
	}

	private async track<T>(code: string, task: () => Promise<T>): Promise<T> {
		const inFlight = (this.running.get(code) ?? 0) + 1
		this.running.set(code, inFlight)
		this.peak = Math.max(this.peak, inFlight)
		try {
			return await task()
		} finally {
			this.running.set(code, (this.running.get(code) ?? 1) - 1)
		}
	}

	private forgetIfLast(code: string, tail: Promise<void>): void {
		if (this.tails.get(code) !== tail) return
		this.tails.delete(code)
		this.running.delete(code)
	}
}

function settledEither(): void {}
