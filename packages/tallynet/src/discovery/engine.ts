/**
 * The per-node discovery bundle. A host constructs one {@link DiscoveryNode} per graph node and uses
 * it in both roles: as the **originator** of its own searches ({@link DiscoveryNode.discover}) and as
 * a **participant** that a neighbour's `queryPeer` reaches ({@link DiscoveryNode.query}). `discover`
 * wires the node's own `query` as the originator's local participant; `query` delegates to the
 * participant from the previous ticket. This is the end-to-end wiring that turns the originator loop
 * and the participant into a working route search.
 *
 * Taleus does not use this request/response engine: it runs the same per-party rules over records on
 * its tallies (`records.ts`, `rules.ts`). This engine serves long-lived, message-passing hosts:
 * TallyNet's reference host and tallysim's message medium.
 *
 * The time-budget growth constants are coarse guesses (no adaptive tuning in v1).
 */

import type { Clock } from '../clock.js'
import type { Hasher, RandomSource } from '../crypto.js'
import type { TraceSink } from '../trace.js'
import type { DiscoveryHooks } from './hooks.js'
import { Participant, type ParticipantOptions, type SessionCodeValidators } from './participant.js'
import { UniOriginator, type DiscoveryResult, type OriginatorOptions, type ScorePlan } from './originator.js'
import type { ParticipantStore } from './store.js'
import type { FindAddressFunc, QueryPeerFunc, QueryRequest, QueryResponse, Target } from './types.js'

/** Everything a {@link DiscoveryNode} is constructed with. Ports default where the participant/originator allow. */
export interface DiscoveryNodeDeps<TTerms, TPayload> {
	/** This node's id, stamped onto every trace event. */
	nodeId: string
	/** Durable per-(session, path) participant context store (one per node). */
	store: ParticipantStore<TTerms, TPayload>
	/** All time and timers. */
	clock: Clock
	/** Randomness for the originator's session codes. */
	random: RandomSource
	/** sha256, for deriving edge nonces. */
	hasher: Hasher
	/** Host callback: resolve this node's role for a query. */
	findAddress: FindAddressFunc<TTerms, TPayload>
	/** Negotiation hooks, shared by both roles (`defaultHooks` for single-unit behaviour). */
	hooks: DiscoveryHooks<TTerms, TPayload>
	/**
	 * Originator-only plan scorer, used when this node starts its own search to rank and choose among
	 * returned routes. NOT a per-hop hook — it never crosses a link. Default: {@link defaultScorePlan}.
	 */
	scorePlan?: ScorePlan<TTerms, TPayload>
	/** Host callback: send a sub-request across a link. */
	queryPeer: QueryPeerFunc<TTerms, TPayload>
	/** Tuning overrides, merged over the participant's and originator's own defaults. */
	options?: Partial<OriginatorOptions & ParticipantOptions>
	/** Optional trace sink; wrapped so a throw can never break the engine. Default: no-op. */
	trace?: TraceSink
	/** Session-code checks; default wraps `session-code.ts`. */
	sessionCodes?: SessionCodeValidators
}

export class DiscoveryNode<TTerms, TPayload> {
	readonly nodeId: string
	private readonly participant: Participant<TTerms, TPayload>
	private readonly originator: UniOriginator<TTerms, TPayload>

	constructor(deps: DiscoveryNodeDeps<TTerms, TPayload>) {
		this.nodeId = deps.nodeId
		this.participant = new Participant<TTerms, TPayload>({
			store: deps.store,
			clock: deps.clock,
			random: deps.random,
			hasher: deps.hasher,
			nodeId: deps.nodeId,
			findAddress: deps.findAddress,
			hooks: deps.hooks,
			queryPeer: deps.queryPeer,
			options: deps.options,
			trace: deps.trace,
			sessionCodes: deps.sessionCodes,
		})
		this.originator = new UniOriginator<TTerms, TPayload>({
			nodeId: deps.nodeId,
			clock: deps.clock,
			random: deps.random,
			hooks: deps.hooks,
			scorePlan: deps.scorePlan,
			// The originator drives this node's own participant with no inbound link.
			localQuery: (request) => this.participant.query(request),
			options: deps.options,
			trace: deps.trace,
		})
	}

	/** Originator role: run one unidirectional search. Never throws for "not found". */
	discover(
		target: Target,
		intents: Record<string, TTerms>,
		options?: Partial<OriginatorOptions>,
	): Promise<DiscoveryResult<TTerms, TPayload>> {
		return this.originator.discover(target, intents, options)
	}

	/** Participant role: what a peer's `queryPeer` calls to pass a request through this node. */
	query(request: QueryRequest<TTerms, TPayload>, inLinkId?: string): Promise<QueryResponse<TTerms, TPayload>> {
		return this.participant.query(request, inLinkId)
	}
}
