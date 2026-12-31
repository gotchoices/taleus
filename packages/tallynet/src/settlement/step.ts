/**
 * One step of a lift for one party, on a settlement node that lives only for that step: the binding
 * for a host whose medium is records (docs/integration.md § 3, a step at a time). A host that keeps
 * nothing in memory between a party's steps (Taleus runs each as a cadre task in a fresh sandbox; a
 * simulator's record medium likewise) builds the node over the party's stored lift state, does one thing
 * (start a lift, take in facts that arrived, or wake for a deadline), and disposes it. What the node
 * would have sent comes back to be recorded for its partner; what it would have timed comes back as the
 * not-before of the party's next step.
 */
import type { Clock, TimerHandle } from '../clock.js'
import type { LiftRef } from '../ruleset/chit-proof.js'
import { SettlementNode, type FactDelivery, type SettlementNodeConfig } from './node.js'

/** The member a delivery was for, as TallyNet names it. */
type Address = Parameters<SettlementNodeConfig<unknown, unknown>['updateFacts']>[1]

/** Everything a step's node needs except what the step itself stands in for. */
export type StepPorts<TTerms, TPayload> = Omit<SettlementNodeConfig<TTerms, TPayload>, 'clock' | 'updateFacts' | 'fetchFacts' | 'recovery'> & {
	/** The current time, in the clock the lift's deadlines are written in. */
	readonly now: () => number
}

/** What one step leaves for the party's host to do. */
export interface StepResult {
	/** What the node would have sent, and to whom: facts to record on the tally shared with that member. */
	readonly outgoing: readonly { readonly delivery: FactDelivery; readonly to: Address }[]
	/** The earliest time the lift needs this party again, when it set a deadline. */
	readonly wakeAt?: number
}

/**
 * Run one step: build the node, run `act` on it, collect what it sent and timed, and dispose it.
 * Nothing the node held in memory survives; the next step rebuilds it from the stored state.
 */
export async function runStep<TTerms, TPayload>(
	ports: StepPorts<TTerms, TPayload>,
	act: (node: SettlementNode<TTerms, TPayload>) => Promise<unknown>,
): Promise<StepResult> {
	const timers = new RecordingClock(ports.now)
	const outgoing: { delivery: FactDelivery; to: Address }[] = []
	const { now: _now, ...config } = ports
	const node = new SettlementNode<TTerms, TPayload>({
		...config,
		clock: timers,
		// Replication carries what is recorded, and a quiet lift ends by its rule set's deadlines alone.
		recovery: false,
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

/** A clock that runs no timer: it remembers when each one was due, for the next step's not-before. */
class RecordingClock implements Clock {
	private readonly due = new Map<number, number>()
	private next = 0

	constructor(readonly now: () => number) {}

	setTimer(_fn: () => void | Promise<void>, ms: number): TimerHandle {
		const handle = ++this.next
		this.due.set(handle, this.now() + ms)
		return handle
	}

	clearTimer(handle: TimerHandle): void {
		this.due.delete(handle as number)
	}

	earliest(): number | undefined {
		return this.due.size === 0 ? undefined : Math.min(...this.due.values())
	}
}

/**
 * The nonce of the lift's link between members `a` and `b`, either way round: the tally a delivery from
 * one to the other is recorded on. Members of a linear lift are joined by one link at most.
 */
export function joiningNonce(liftRef: LiftRef, a: string, b: string): string | undefined {
	for (const [nonce, link] of Object.entries(liftRef.topology.links)) {
		if ((link.source === a && link.target === b) || (link.source === b && link.target === a)) return nonce
	}
	return undefined
}
