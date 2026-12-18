/**
 * The trace port. An optional {@link TraceSink} receives a typed {@link TraceEvent} at every step of
 * discovery and consensus, so a simulator can record a run and a viewer can animate a query
 * spreading through the graph. The default sink is a no-op; a host opts in by injecting one.
 *
 * **Tracing is local instrumentation and adds no disclosure.** Every event holds only what the
 * emitting node already knows: its own id, a nonce it already holds, the session code, and a
 * depth/round counter. It never carries a peer's link id, a neighbour's identity, or anything a
 * node would not otherwise have. The discovery and consensus engines must honour this invariant --
 * if an event would need a neighbour's secret to populate, it does not belong here.
 *
 * **One sanctioned exception: `plan-found` carries the originator's own plan.** The `plan-found`
 * event — emitted *only* by the originator loop (`originator.ts`), the node that drove the search —
 * carries that plan's ordered link **nonces** (`path`) and its per-hop negotiated terms (`terms`).
 * This discloses nothing new: the originator already holds the whole plan discovery handed back, and
 * a nonce is the anonymised `makeNonce(sessionCode, linkId)` hash (only each edge's owner can map it
 * to a tally). Every *other* event still carries only what its emitter already knows and never a
 * peer's link id — the invariant above is unchanged for them.
 *
 * **Tracing must never change engine behaviour.** A sink that throws is caught, logged once, and
 * swallowed (see {@link safeTraceSink}); the engine always calls the *wrapped* sink.
 *
 * Note: {@link PruneReason} here is the discovery-prune enum. It is **distinct** from
 * `taleus-core`'s accumulator `PruneReason` (`missing-quote` / `zero-capacity` /
 * `insufficient-capacity`); the two live in different packages and never meet.
 *
 * This is ONE union across both milestones: discovery emits the query/plan/round events, consensus
 * emits the record/promise/vote/settle/release events. The simulator consumes the single union; do
 * not fork it per milestone.
 */

import type { SignatureRejectReason } from './consensus/types.js'

/** Common envelope on every trace event: the clock time, the emitting node's own id, the session. */
export interface TraceBase {
	time: number
	/** The emitting node's id exactly as the host gave it to the engine. */
	nodeId: string
	sessionCode: string
}

/** Why a discovery candidate was dropped rather than pursued. */
export type PruneReason =
	| 'cycle'          // candidate nonce already in the path
	| 'failed'         // sub-query errored or returned nothing usable
	| 'timed-out'      // no answer inside the round budget
	| 'max-depth'      // would exceed maxDepth
	| 'expired'        // session code expired / too little life left
	| 'no-reentrance'  // candidate returned no reentrance ticket and no plan

/**
 * The consensus events additionally carry `transactionCode` (the lift this concerns). It is NOT added
 * to {@link TraceBase} — discovery events have no transaction — but to each consensus variant below.
 * The disclosure invariant still holds: `to`/`from` are member **addresses** (public by default in
 * the route), never a neighbour's link id or nonce; signature counts are the emitting node's own.
 *
 * `promise-signed`'s signature-kind field is named `signatureType`, not `type`, because `type` is the
 * union discriminant (`'promise-signed'`); the field it would otherwise shadow is the `'P'`/`'NP'` it
 * just cast.
 */
export type TraceEvent =
	| (TraceBase & { type: 'query-sent';           nonce: string; depth: number; round: number })
	| (TraceBase & { type: 'query-received';       nonce: string; depth: number; round: number })
	| (TraceBase & { type: 'candidate-pruned';     nonce: string; reason: PruneReason })
	| (TraceBase & { type: 'plan-returned';        nonce: string })
	| (TraceBase & { type: 'plan-found'; path: string[]; terms: unknown[] })
	| (TraceBase & { type: 'round-started';        round: number; budgetMs: number })
	| (TraceBase & { type: 'round-budget-expired'; round: number })
	| (TraceBase & { type: 'late-answer-folded';   nonce: string; round: number })
	| (TraceBase & { type: 'record-pushed';        transactionCode: string; to: string; promiseCount: number; commitCount: number; ok: boolean })
	| (TraceBase & { type: 'record-pulled';        transactionCode: string; from: string; ok: boolean })
	| (TraceBase & { type: 'record-received';      transactionCode: string; from?: string; promiseCount: number; commitCount: number })
	| (TraceBase & { type: 'promise-signed';       transactionCode: string; signatureType: 'P' | 'NP' })
	| (TraceBase & { type: 'signature-rejected';   transactionCode: string; reason: SignatureRejectReason })
	| (TraceBase & { type: 'voter-vote';           transactionCode: string; decision: 'C' | 'NC' })
	| (TraceBase & { type: 'settled';              transactionCode: string; decision: 'commit' | 'void' })
	| (TraceBase & { type: 'resources-released';   transactionCode: string; success: boolean })
	| (TraceBase & { type: 'equivocation-proof-kept'; transactionCode: string; signer: string })
	| (TraceBase & { type: 'contradiction-detected';  transactionCode: string; ourOutcome: 'commit' | 'void'; peerOutcome: 'commit' | 'void' })
	| (TraceBase & { type: 'deadline-reached';      transactionCode: string; acted: boolean })
	| (TraceBase & { type: 'recovery-tick';         transactionCode: string; attempt: number; changed: boolean })
	| (TraceBase & { type: 'recovery-abandoned';    transactionCode: string })
	// The settlement node's fact-delivery events (`settlement/node.ts`) — the FactDelivery analogues of
	// the record-* events above. Same disclosure invariant: counts are the emitting node's own,
	// `to`/`from` are member addresses, and a rejection reason names only the fault code the node's own
	// verification produced.
	| (TraceBase & { type: 'facts-received';        transactionCode: string; from?: string; factCount: number })
	| (TraceBase & { type: 'facts-pushed';          transactionCode: string; to: string; factCount: number; ok: boolean })
	| (TraceBase & { type: 'facts-pulled';          transactionCode: string; from: string; ok: boolean })
	| (TraceBase & { type: 'fact-rejected';         transactionCode: string; reason: string; signer?: string })
	// Purely observational (never a drop): a tally partner (`signer`) confirmed a person-signed step in
	// this node's own name (`member`) that this node holds no raw high fact for — either the step is
	// still in flight to us, or someone holding a key registered on our tally signed it without us. The
	// confirmation stays STORED and counts; the trace is the person's cue to look.
	| (TraceBase & { type: 'confirmation-unbacked'; transactionCode: string; signer: string; member: string })
	| (TraceBase & { type: 'driver-missing';        transactionCode: string; ruleSet: string })
	// The settlement node's behavioural events (`settlement/node.ts` advance loop): a driver-proposed
	// fact signed, a human-only step surfaced to a person, a tally's value released, and a late veto
	// arriving against an already-locked release decision. Same disclosure invariant: every field is
	// the emitting node's own knowledge (its own signature, its own tally, its own stored decision).
	| (TraceBase & { type: 'fact-signed';            transactionCode: string; kind: string; keyClass: 'routine' | 'high' })
	// `tally` / `arc` / `slot`: the offered fact's binding, when it has one, so a bare step and its
	// per-tally form (`abandon` vs `abandon(e)`) trace apart.
	| (TraceBase & { type: 'human-step-offered';     transactionCode: string; kind: string; tally?: string; arc?: string[]; slot?: number })
	| (TraceBase & { type: 'tally-released';         transactionCode: string; tally: string; effect: 'moves' | 'none' | 'void'; success: boolean })
	| (TraceBase & { type: 'tally-release-conflict'; transactionCode: string; tally: string; stored: 'moves' | 'none' | 'void'; current: 'moves' | 'none' | 'void' })

/** A trace sink receives every event. Default is a no-op. A throwing sink must never break the engine. */
export type TraceSink = (event: TraceEvent) => void

/** The no-op sink (default when the host injects none). */
export const noopTraceSink: TraceSink = () => {}

/**
 * Wrap a sink so a throw is caught, logged **once per sink**, and swallowed -- tracing is
 * instrumentation and must never change engine behaviour. The engine calls the wrapped sink.
 *
 * The first throw from a given wrapped sink is logged; every subsequent throw from that same sink
 * is swallowed silently, so a persistently broken sink cannot flood the log.
 */
export function safeTraceSink(sink: TraceSink): TraceSink {
	let logged = false
	return (event) => {
		try {
			sink(event)
		} catch (error) {
			if (!logged) {
				logged = true
				console.error('[tallynet] trace sink threw; further errors from this sink are swallowed', error)
			}
		}
	}
}
