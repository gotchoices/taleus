/**
 * The **record medium**: the world between parties when every lift step is a record on a tally (docs/design.md
 * § Record medium). A party records on a tally it shares with a partner; the record arrives at the partner
 * after the tally's latency, and the partner takes it up as its next step. Deadlines a step sets come back as a
 * wake time, and the party is woken then. That is all that passes between parties.
 *
 * Time is the run's own virtual clock: a queue of arrivals and wake-ups run strictly one at a time, each step
 * awaited to its end before the clock moves, so a step that does real asynchronous work (a real-schema tally's
 * database) can never let time run ahead of it. Same queue order ⇒ same run.
 *
 * A tally's link condition is read when a record is made. Latency delays its arrival. A dropped link holds it:
 * the medium looks again after a growing interval (a strand syncs when its partner is reachable again) and
 * gives the record up as lost once the horizon passes — so a link dropped for the whole run never delivers, as
 * in the message medium, and one that comes back delivers late.
 */
import type { Logger } from 'tallynet'
import type { LinkCondition } from 'tallynet/testing'
import type { Network } from '../model.js'
import { linkIdForTally } from './naming.js'

/** How the medium treats a dropped link. */
export interface RecordMediumOptions {
	/** The first wait before a held record is offered again (ms). Default 1 000; doubles each time. */
	readonly resyncBaseMs?: number
	/** How long after it was made a held record is still offered (ms). Default 600 000 (one code lifetime). */
	readonly resyncHorizonMs?: number
	/** The most steps one run to idle may take before the medium calls it a loop. Default 1 000 000. */
	readonly maxSteps?: number
}

/** What the medium did, for a run's record. */
export interface RecordMediumStats {
	/** Records that arrived and were taken up. */
	arrivals: number
	/** Records held on a dropped link past the horizon: never arrived. */
	lost: number
	/** Wake-ups run. */
	wakes: number
	/** Steps that threw: a host or entity bug, logged. */
	stepErrors: number
}

interface Queued {
	readonly at: number
	readonly seq: number
	readonly run: () => Promise<void>
}

const DEFAULT_RESYNC_BASE_MS = 1_000
const DEFAULT_RESYNC_HORIZON_MS = 600_000
const DEFAULT_MAX_STEPS = 1_000_000

export class RecordMedium {
	readonly stats: RecordMediumStats = { arrivals: 0, lost: 0, wakes: 0, stepErrors: 0 }
	private virtualNow = 0
	private seq = 0
	private readonly queue: Queued[] = []
	private readonly resyncBaseMs: number
	private readonly resyncHorizonMs: number
	private readonly maxSteps: number

	constructor(
		private readonly network: Network,
		/** The link condition of tally link `linkId` at time `now`. */
		private readonly conditionOf: (linkId: string, now: number) => LinkCondition | undefined,
		private readonly log: Logger,
		options: RecordMediumOptions = {},
	) {
		this.resyncBaseMs = options.resyncBaseMs ?? DEFAULT_RESYNC_BASE_MS
		this.resyncHorizonMs = options.resyncHorizonMs ?? DEFAULT_RESYNC_HORIZON_MS
		this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS
	}

	now(): number {
		return this.virtualNow
	}

	/** The partner of `entity` on `tally`. */
	partnerOf(tally: number, entity: number): number {
		const { stock, foil } = this.network.tallies[tally]
		if (entity !== stock && entity !== foil) throw new Error(`record medium: entity ${entity} holds no side of tally ${tally}`)
		return entity === stock ? foil : stock
	}

	/** `from` recorded on `tally`: when the record arrives, its partner there runs `take`. */
	carry(tally: number, from: number, take: (partner: number) => Promise<void>): void {
		const partner = this.partnerOf(tally, from)
		this.offer(tally, this.virtualNow, this.resyncBaseMs, () => take(partner))
	}

	/** Run `wake` at time `at` (or now, if that has passed). */
	wake(at: number, wake: () => Promise<void>): void {
		this.schedule(Math.max(at, this.virtualNow), async () => {
			this.stats.wakes++
			await wake()
		})
	}

	/** Run every queued step in time order until none is left; a run that never comes to rest is a loop, and throws. */
	async runUntilIdle(): Promise<void> {
		let steps = 0
		for (let next = this.pop(); next !== undefined; next = this.pop()) {
			if (++steps > this.maxSteps) {
				throw new Error(`record medium: ${this.maxSteps} steps without coming to rest at ${this.virtualNow} ms — a step is rescheduling itself`)
			}
			this.virtualNow = Math.max(this.virtualNow, next.at)
			await this.runStep(next.run)
		}
	}

	/** Offer a record across `tally`: deliver it after the link's latency, or hold it while the link is dropped. */
	private offer(tally: number, madeAt: number, retryMs: number, take: () => Promise<void>): void {
		const condition = this.conditionOf(linkIdForTally(tally), this.virtualNow)
		if (!condition?.drop) {
			this.schedule(this.virtualNow + (condition?.latencyMs ?? 0), async () => {
				this.stats.arrivals++
				await take()
			})
			return
		}
		if (this.virtualNow + retryMs - madeAt > this.resyncHorizonMs) {
			this.stats.lost++
			return
		}
		this.schedule(this.virtualNow + retryMs, () => {
			this.offer(tally, madeAt, retryMs * 2, take)
			return Promise.resolve()
		})
	}

	private async runStep(run: () => Promise<void>): Promise<void> {
		try {
			await run()
		} catch (error) {
			this.stats.stepErrors++
			this.log('record medium: a step failed', error)
		}
	}

	private schedule(at: number, run: () => Promise<void>): void {
		const entry: Queued = { at, seq: this.seq++, run }
		const index = this.queue.findIndex((queued) => queued.at > at)
		if (index === -1) this.queue.push(entry)
		else this.queue.splice(index, 0, entry)
	}

	private pop(): Queued | undefined {
		return this.queue.shift()
	}
}
