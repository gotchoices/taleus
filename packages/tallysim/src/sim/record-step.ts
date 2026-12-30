/**
 * One step of a party's lift work on a settlement node that lives for that step alone — the record medium's
 * settlement step (docs/design.md § Record medium). The node is built over the party's stored lift state, does
 * one thing (start a lift, take in what arrived on a tally, wake for a deadline), and is disposed. What it
 * would send to a partner comes back as deliveries for the host to record on the tally the two share; what it
 * would time comes back as the earliest wake time. Nothing the node held in memory survives the step.
 *
 * The same pattern as `taleus-core`'s `runStep` (`src/lifts/step.ts`), kept here because the fast entity is in
 * the platform-neutral build, which never imports `taleus-core`; the real entity uses `taleus-core`'s own.
 */
import { SettlementNode, type Address, type Clock, type FactDelivery, type LiftRef, type SettlementNodeConfig, type TimerHandle } from 'tallynet'

/** Everything a step's node needs except what the step stands in for: its clock and its two transport ports. */
export type RecordStepPorts = Omit<SettlementNodeConfig<unknown, unknown>, 'clock' | 'updateFacts' | 'fetchFacts'> & {
	/** The current time, in the clock the lift's deadlines are written in. */
	readonly now: () => number
}

/** One delivery the node would have sent, and the member it was for. */
export interface Outgoing {
	readonly delivery: FactDelivery
	readonly to: Address
}

/** What one step leaves its host: deliveries to record, and when the party is next needed. */
export interface RecordStepResult {
	readonly outgoing: readonly Outgoing[]
	readonly wakeAt?: number
}

/** Build the node, run `act` on it, collect what it sent and timed, and dispose it. */
export async function runRecordStep(
	ports: RecordStepPorts,
	act: (node: SettlementNode<unknown, unknown>) => Promise<unknown>,
): Promise<RecordStepResult> {
	const timers = new RecordingClock(ports.now)
	const outgoing: Outgoing[] = []
	const { now: _now, ...config } = ports
	const node = new SettlementNode<unknown, unknown>({
		...config,
		clock: timers,
		updateFacts: (delivery, to) => {
			outgoing.push({ delivery, to })
			return Promise.resolve()
		},
	})
	let wakeAt: number | undefined
	try {
		await act(node)
		// Read before disposing: dispose cancels every timer the node armed.
		wakeAt = timers.earliest()
	} finally {
		node.dispose()
	}
	return wakeAt === undefined ? { outgoing } : { outgoing, wakeAt }
}

/**
 * The nonce of the lift's link between members `a` and `b`, either way round. A linear lift joins two members
 * by one link at most; the record host takes linear lifts only.
 */
export function joiningNonce(liftRef: LiftRef, a: string, b: string): string | undefined {
	for (const [nonce, link] of Object.entries(liftRef.topology.links)) {
		if ((link.source === a && link.target === b) || (link.source === b && link.target === a)) return nonce
	}
	return undefined
}

/** A clock that runs no timer: it remembers when each was due, for the party's next wake. */
class RecordingClock implements Clock {
	private readonly due = new Map<TimerHandle, number>()
	private next = 0

	constructor(readonly now: () => number) {}

	setTimer(_fn: () => void | Promise<void>, ms: number): TimerHandle {
		const handle = ++this.next
		this.due.set(handle, this.now() + ms)
		return handle
	}

	clearTimer(handle: TimerHandle): void {
		this.due.delete(handle)
	}

	earliest(): number | undefined {
		return this.due.size === 0 ? undefined : Math.min(...this.due.values())
	}
}
