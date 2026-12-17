/**
 * The discovery half of the in-process wire: each host's `queryPeer` port (a `DiscoveryNode` dependency)
 * carries a route-search request across one tally to the partner's `DiscoveryNode.query` and brings the
 * answer back — one latency out, one back, both on the scenario's clock, so a search is deterministic.
 *
 * Requests and answers cross as canonical DAG-CBOR, as fact deliveries do, so a shape that could not
 * survive a real wire fails here. Unlike a fact push, a query is addressed by tally, not by member key:
 * the sender names the tally and both partners share its id.
 */
import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, type Clock, type DigestValue, type QueryPeerFunc, type QueryRequest, type QueryResponse } from 'tallynet'
import type { ReferencePayload, ReferenceTerms } from './member-host.js'
import type { TallyGraph } from './tally-graph.js'

type Request = QueryRequest<ReferenceTerms, ReferencePayload>
type Response = QueryResponse<ReferenceTerms, ReferencePayload>

/** The participant role of a host's `DiscoveryNode`, as the wire reaches it. */
export interface QueryResponder {
	query(request: Request, inLinkId?: string): Promise<Response>
}

export class DiscoveryWire {
	private readonly responders = new Map<string, QueryResponder>()

	constructor(
		private readonly clock: Clock,
		private readonly graph: TallyGraph,
		private readonly latencyMs: number,
	) {}

	/** Re-registering a `nodeId` replaces its responder (a restarted device). */
	register(nodeId: string, responder: QueryResponder): void {
		this.responders.set(nodeId, responder)
	}

	/** Stop answering for `nodeId` — a crashed device. */
	unregister(nodeId: string): void {
		this.responders.delete(nodeId)
	}

	/** The `queryPeer` port for host `nodeId`. */
	portFor(nodeId: string): QueryPeerFunc<ReferenceTerms, ReferencePayload> {
		return (request, linkId) => this.ask(nodeId, request, linkId)
	}

	private async ask(nodeId: string, request: Request, linkId: string): Promise<Response> {
		const sent = encode(request)
		await this.delay()
		const partner = this.responderFor(this.graph.partnerOf(linkId, nodeId))
		const answer = encode(await partner.query(decode<Request>(sent), linkId))
		await this.delay()
		return decode<Response>(answer)
	}

	private responderFor(nodeId: string): QueryResponder {
		const responder = this.responders.get(nodeId)
		if (!responder) throw new Error(`no discovery node registered for host ${nodeId}`)
		return responder
	}

	private delay(): Promise<void> {
		return new Promise((resolve) => {
			this.clock.setTimer(resolve, this.latencyMs)
		})
	}
}

/** The discovery shapes are plain DAG-CBOR data but not assignable to `DigestValue`'s index signature. */
function encode(value: Request | Response): Uint8Array {
	return canonicalEncode(value as unknown as DigestValue)
}
