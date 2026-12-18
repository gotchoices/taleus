/**
 * The **narration line**: the single plain-English sentence the bottom bar shows for whatever just happened —
 * the *head event* (the latest event at or before the current head). One sentence per {@link TraceEvent} kind,
 * in the wording of ux.md (§ First use, § One payment), with entity ids and the counts the event itself carries.
 *
 * ── Pure, and resolves ids two ways ─────────────────────────────────────────────────────────────────
 * {@link narrate} is a pure function of (event, {@link NarrationContext}). Discovery events carry the emitting
 * entity's id directly in `nodeId` (as a string) and are read with `entityId`. Consensus events carry a lift
 * **member key** in `nodeId`/`to`/`from`/`signer` (not an entity id), resolved via the context's
 * {@link NarrationContext.resolveMember} (built from the lift's `memberKeys` — see `createLiftResolver`). A key
 * that does not resolve falls back to a generic "a partner" / "a voter" rather than throwing or leaking the raw
 * key: the narration stays a readable sentence even on an off-route or malformed member.
 *
 * The browser ticket (`tallysim-viewer-task-bottom-ui`) picks the head event with {@link headEvent} and renders
 * {@link narrate}'s string verbatim — no logic of its own.
 */

import { entityId } from 'tallysim'
import type { PruneReason, TraceEvent } from 'tallynet'
import { plural } from './format.js'

/** What {@link narrate} needs to turn an event into a sentence: the payment's ends and the id resolvers. */
export interface NarrationContext {
	/** The payer entity id (for payer-relative wording). */
	payer: number
	/** The recipient entity id (named in the "path found" sentence). */
	recipient: number
	/** Resolve a consensus member key to its entity id, or `undefined` for an off-route/unknown key. */
	resolveMember(key: string): number | undefined
	/** How many partners an entity has, for "asks its N partners"; omit to drop that clause. */
	degreeOf?(entity: number): number
}

/**
 * The **head event**: the latest event at or before `currentTime` — what the narration line describes. Returns
 * `undefined` when no event has happened yet. Picks the greatest-time event (ties broken by the later position),
 * so it is correct whether or not the caller's list is strictly time-sorted.
 */
export function headEvent(events: readonly TraceEvent[], currentTime: number): TraceEvent | undefined {
	let head: TraceEvent | undefined
	for (const event of events) {
		if (event.time <= currentTime && (head === undefined || event.time >= head.time)) {
			head = event
		}
	}
	return head
}

/** "Entity N" for a resolved id, or a generic fallback (capitalised for a sentence start) for an unresolved one. */
function subject(id: number | undefined): string {
	return id !== undefined ? `Entity ${id}` : 'A partner'
}

/** "entity N" / "a partner" — the lower-case, mid-sentence form of {@link subject} (for `to`/`from`/`signer`). */
function object(id: number | undefined): string {
	return id !== undefined ? `entity ${id}` : 'a partner'
}

/**
 * Plain words for each discovery prune reason (ux.md § One payment): why a candidate was dropped. Exported so
 * the inspector (`core/inspector.ts`) words a rejected tally's reason from the same source — this is the one
 * place that maps a {@link PruneReason}. Returns `undefined` for a reason it has no wording for (an unknown or
 * future value), so a caller can omit it rather than surface a raw code.
 */
export function pruneReasonText(reason: PruneReason): string | undefined {
	switch (reason) {
		case 'cycle': {
			return 'a loop back on itself'
		}
		case 'failed': {
			return 'a path that led nowhere'
		}
		case 'timed-out': {
			return 'a partner that did not answer in time'
		}
		case 'max-depth': {
			return 'a path that would run too long'
		}
		case 'expired': {
			return 'a path whose session ran out of time'
		}
		case 'no-reentrance': {
			return 'a partner that offered no way back'
		}
	}
	return undefined
}

/** The sentence for a discovery event (its `nodeId` is the emitting entity's id as a string). */
function narrateDiscovery(event: Exclude<TraceEvent, { transactionCode: string }>, ctx: NarrationContext): string {
	const who = entityId(event.nodeId)
	switch (event.type) {
		case 'query-sent': {
			const degree = ctx.degreeOf?.(who)
			const partners = degree !== undefined ? ` its ${plural(degree, 'partner')}` : ''
			return `${subject(who)} asks${partners} for a path (${plural(event.depth, 'hop')} from the payer).`
		}
		case 'query-received': {
			return `${subject(who)} receives a request to find a path (${plural(event.depth, 'hop')} from the payer).`
		}
		case 'candidate-pruned': {
			return `${subject(who)} drops ${pruneReasonText(event.reason) ?? 'a candidate'}.`
		}
		case 'plan-returned': {
			return `${subject(who)} passes a found path back toward the payer.`
		}
		case 'plan-found': {
			return `The payer has a path to entity ${ctx.recipient}.`
		}
		case 'round-started': {
			return `The search starts round ${event.round}.`
		}
		case 'round-budget-expired': {
			return `Round ${event.round} runs out of time; the search moves on.`
		}
		case 'late-answer-folded': {
			return `A late answer folds into round ${event.round}.`
		}
	}
}

/** The sentence for a consensus event (its member keys resolve via {@link NarrationContext.resolveMember}). */
function narrateConsensus(event: Extract<TraceEvent, { transactionCode: string }>, ctx: NarrationContext): string {
	const who = ctx.resolveMember(event.nodeId)
	switch (event.type) {
		case 'record-pushed': {
			return `${subject(who)} sends its signed promise to ${object(ctx.resolveMember(event.to))} (${plural(event.promiseCount, 'promise')}).`
		}
		case 'record-pulled': {
			return `${subject(who)} fetches the record from ${object(ctx.resolveMember(event.from))}.`
		}
		case 'record-received': {
			return `${subject(who)} receives a signed record (${plural(event.promiseCount, 'promise')}).`
		}
		case 'promise-signed': {
			return event.signatureType === 'P' ? `${subject(who)} promises its part.` : `${subject(who)} refuses to promise.`
		}
		case 'signature-rejected': {
			return `${subject(who)} rejects a signature (${event.reason}).`
		}
		case 'voter-vote': {
			const voter = who !== undefined ? `Voter ${who}` : 'A voter'
			// NOTE: the "(2 of 3)" fraction ux shows is NOT on the event and the quorum is not in the trace, so we
			// state only the vote and never invent a denominator.
			return event.decision === 'C' ? `${voter} votes commit.` : `${voter} votes no-commit.`
		}
		case 'settled': {
			return event.decision === 'commit'
				? 'Committed: every tally on the path is settled.'
				: 'Voided: the payment is called off and the holds are released.'
		}
		case 'resources-released': {
			return `${subject(who)} releases the credit it was holding.`
		}
		case 'equivocation-proof-kept': {
			return `${subject(who)} keeps proof that ${object(ctx.resolveMember(event.signer))} signed both ways.`
		}
		case 'contradiction-detected': {
			return `${subject(who)} spots a conflict: it saw ${event.ourOutcome} but a peer saw ${event.peerOutcome}.`
		}
		case 'deadline-reached': {
			return event.acted ? `${subject(who)} reaches the deadline and acts.` : `${subject(who)} reaches the deadline with nothing left to do.`
		}
		case 'recovery-tick': {
			return `${subject(who)} tries again to recover the outcome (attempt ${event.attempt}).`
		}
		case 'recovery-abandoned': {
			return `${subject(who)} gives up trying to recover the outcome.`
		}
		case 'facts-pushed': {
			return `${subject(who)} sends its signed facts to ${object(ctx.resolveMember(event.to))} (${plural(event.factCount, 'fact')}).`
		}
		case 'facts-pulled': {
			return `${subject(who)} fetches facts from ${object(ctx.resolveMember(event.from))}.`
		}
		case 'facts-received': {
			return `${subject(who)} receives signed facts (${plural(event.factCount, 'fact')}).`
		}
		case 'fact-rejected': {
			return `${subject(who)} rejects a fact (${event.reason}).`
		}
		case 'driver-missing': {
			return `${subject(who)} has no driver for the ${event.ruleSet} rule set.`
		}
		case 'fact-signed': {
			return event.keyClass === 'high'
				? `${subject(who)} signs a ${event.kind} fact with a high-value key.`
				: `${subject(who)} signs a ${event.kind} fact.`
		}
		case 'human-step-offered': {
			return `${subject(who)} waits for a person to handle the ${event.kind} step.`
		}
		case 'tally-released': {
			switch (event.effect) {
				case 'moves': {
					return `${subject(who)} releases a tally: its value moves.`
				}
				case 'none': {
					return `${subject(who)} releases a tally: nothing moves.`
				}
				case 'void': {
					return `${subject(who)} releases a tally: the change is undone.`
				}
			}
			return `${subject(who)} releases a tally.`
		}
		case 'tally-release-conflict': {
			return `${subject(who)} finds a tally release conflict: it stored ${event.stored} but now sees ${event.current}.`
		}
		case 'confirmation-unbacked': {
			return `${subject(who)} sees ${object(ctx.resolveMember(event.signer))} confirm a person-signed step in its name that it never signed.`
		}
	}
}

/**
 * Narrate one event as a single plain-English sentence (ux.md wording). Discovery events read their entity id
 * from `nodeId`; consensus events (those carrying a `transactionCode`) resolve member keys via the context,
 * falling back to a generic subject on an unresolved key rather than throwing.
 */
export function narrate(event: TraceEvent, ctx: NarrationContext): string {
	return 'transactionCode' in event ? narrateConsensus(event, ctx) : narrateDiscovery(event, ctx)
}
