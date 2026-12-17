/**
 * Where one of this device's transactions stands, read from the strand database's offline queue
 * and its commit reports (sereus `docs/strands/writes.md`, "Offline mode" and "A commit's
 * durability"; `design/specs/domain/rules.md` § Delivery).
 *
 * The queue reports attempts, not progress: while the counterparty's side cannot take a
 * transaction, it submits it every few seconds and puts it back each time, so its kinds alternate
 * `submitting`, `queued`, `submitting`. What the party is told is progress, taken only from facts
 * the queue states and never takes back:
 *
 * - **waiting**: saved on this device, and nothing says any of it has reached them, however many
 *   attempts were made.
 * - **sending**: it may already be with them: an attempt may have landed (`inDoubt`), or part of it
 *   committed (`partially-committed`).
 *
 * Those facts, and the outlook, ride on some statuses and not others (`submitting` carries
 * neither), so a store keeps them once stated (`Kept`).
 */
import type { StrandDatabase } from '@serfab/cadre-core'
import type { DeliveryStatus } from 'taleus-core'

type Queue = NonNullable<StrandDatabase['offline']>
export type QueueStatus = ReturnType<Queue['status']>
export type CommitDurability = ReturnType<StrandDatabase['commitDurability']>

/** What the queue has said of a transaction that its current status may not repeat. */
export interface Kept {
	/** Its last judgement of whether another writer could make the transaction fail. */
	outlook?: string
	/** It may have reached them: once said, never unsaid. */
	mayHaveLanded?: true
}

/** What this status adds to what is kept of its transaction. */
export function keptFrom(queued: QueueStatus, kept: Kept): Kept {
	const outlook = queued?.kind === 'queued' || queued?.kind === 'outlook-changed' ? queued.outlook?.kind : undefined
	const landed = (queued?.kind === 'queued' && queued.inDoubt) || queued?.kind === 'partially-committed'
	return {
		...kept,
		...(outlook ? { outlook } : {}),
		...(landed ? { mayHaveLanded: true as const } : {}),
	}
}

/** Where one transaction stands, from its queue status, its commit report and what is kept of it. */
export function deliveryOf(queued: QueueStatus, durability: CommitDurability, kept: Kept): DeliveryStatus | undefined {
	switch (queued?.kind) {
		case 'queued':
		case 'outlook-changed':
		case 'submitting':
		case 'partially-committed':
			return kept.mayHaveLanded ? { state: 'sending' } : waiting(kept.outlook)
		case 'failed':
			return { state: 'not-recorded', reason: queued.reason }
		default:
			break
	}
	if (durability) {
		if (durability.heldElsewhere) return { state: 'delivered' }
		return { state: durability.followed ? 'here-only' : 'unconfirmed' }
	}
	// Sent and committed, but no longer in the database's last 256 reports.
	return queued?.kind === 'committed' ? { state: 'unconfirmed' } : undefined
}

function waiting(outlook: string | undefined): DeliveryStatus {
	return { state: 'waiting', ...(outlook === 'exposed' ? { mayFail: true as const } : {}) }
}
