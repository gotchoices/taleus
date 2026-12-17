/**
 * The clock one node instance is handed: the scenario's shared clock, with this instance's own timers
 * counted. A scenario that disposes an instance (a crash, a hand-over) can then check that none of its
 * timers is still armed and none fired afterwards — trace silence alone would miss a timer callback
 * that traces nothing.
 */
import type { Clock, TimerHandle } from 'tallynet'

/** One node instance's timers, as a scenario reads them. */
export interface InstanceTimers {
	/** When each of this instance's timers fired, in order. */
	readonly fired: readonly number[]
	/** How many of this instance's timers are armed — set, not yet fired, not cleared. */
	readonly pending: number
}

export class InstanceClock implements Clock, InstanceTimers {
	readonly fired: number[] = []
	private readonly live = new Set<TimerHandle>()

	constructor(private readonly clock: Clock) {}

	get pending(): number {
		return this.live.size
	}

	now(): number {
		return this.clock.now()
	}

	/** Returns `fn`'s own result, so the shared virtual clock still sees an async callback it must wait on. */
	setTimer(fn: () => void | Promise<void>, ms: number): TimerHandle {
		const handle = this.clock.setTimer(() => {
			this.live.delete(handle)
			this.fired.push(this.clock.now())
			return fn()
		}, ms)
		this.live.add(handle)
		return handle
	}

	clearTimer(handle: TimerHandle): void {
		this.live.delete(handle)
		this.clock.clearTimer(handle)
	}
}
