/**
 * One recording shared by every host in a scenario: trace events and log lines on one timeline, each
 * tagged with the emitting host's `nodeId`, so a scenario can read what any host saw and in what order.
 */
import type { Clock, Logger, TraceEvent, TraceSink } from 'tallynet'

export interface LogEntry {
	readonly nodeId: string
	readonly time: number
	readonly message: string
	readonly args: readonly unknown[]
}

export class HostRecorder {
	readonly events: TraceEvent[] = []
	readonly logs: LogEntry[] = []

	constructor(private readonly clock: Clock) {}

	/** The `trace` port for host `nodeId`. The engine stamps each event's `nodeId`; a mismatch is logged. */
	traceFor(nodeId: string): TraceSink {
		const log = this.logFor(nodeId)
		return (event) => {
			this.events.push(event)
			if (event.nodeId !== nodeId) log(`trace event ${event.type} carries nodeId ${event.nodeId}`)
		}
	}

	/** The `log` port for host `nodeId`. */
	logFor(nodeId: string): Logger {
		return (message, ...args) => {
			this.logs.push({ nodeId, time: this.clock.now(), message, args })
		}
	}

	eventsOf(nodeId: string): TraceEvent[] {
		return this.events.filter((event) => event.nodeId === nodeId)
	}

	logsOf(nodeId: string): LogEntry[] {
		return this.logs.filter((entry) => entry.nodeId === nodeId)
	}
}
