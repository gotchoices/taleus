/**
 * The reference host's in-process wire: the `updateFacts` / `fetchFacts` ports (integration guide § 3)
 * for every member host of a scenario, delivering through the shared clock with per-link latency.
 *
 * Every delivery is canonical DAG-CBOR on the wire (§ 9): encoded when sent, decoded when it lands, so
 * no object reference crosses hosts and a shape that would not survive a real wire fails here.
 *
 * Addressing: a fact delivery names its recipient by per-lift member key (`to.key`), so the transport
 * asks each registered host whether it holds that key in that lift (question log item 18 — on a real
 * network the host dials a link partner over the shared tally and anyone else via `physical`). A seat
 * between two of a person's devices is held by the lock's stand-in (`lift-lock.ts`), so it is not lost.
 */
import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, type Address, type Clock, type DigestValue, type FactDelivery, type FetchFactsFunc, type LiftRef, type UpdateFactsFunc } from 'tallynet'

/** A host as the wire sees it from the receiving side. */
export interface InboundHost {
	readonly nodeId: string
	/**
	 * Whether this host receives for member key `memberKey` in lift `transactionCode`: its vault holds the
	 * key and the per-lift lock lets this device receive for that seat (`LiftLocks.mayHold`).
	 */
	holds(memberKey: string, transactionCode: string): boolean
	/**
	 * Hand a landed delivery, addressed to member `to`, to the host's node. Must not reject: the host logs
	 * its own ingest failures.
	 */
	receive(delivery: FactDelivery, from: Address | undefined, to: Address): Promise<void>
	/** The pull responder: the host node's current delivery for a lift (`SettlementNode.serveFacts`). */
	serve(transactionCode: string): Promise<FactDelivery | undefined>
}

/** A host as the wire sees it from the sending side. */
export interface OutboundHost {
	readonly nodeId: string
	/** The sender's `selfIn` port: its member in the lift, sent as the delivery's `from`. */
	selfIn(liftRef: LiftRef): Promise<Address | undefined>
}

export interface TransportPorts {
	readonly updateFacts: UpdateFactsFunc
	readonly fetchFacts: FetchFactsFunc
}

/** A push that found no single holder of its recipient key when it landed — the message is lost. */
export interface LostDelivery {
	readonly transactionCode: string
	readonly memberKey: string
	/** The host the push was sent toward. */
	readonly toNodeId: string
	readonly at: number
}

export interface InProcessTransportOptions {
	/** One-way latency for a pair of hosts with no `setLatency` entry. Default 0. */
	readonly defaultLatencyMs?: number
}

export class InProcessTransport {
	/** Every push lost in flight: nothing held its recipient key when it landed (a crashed device's, say). */
	readonly lost: LostDelivery[] = []
	private readonly hosts = new Map<string, InboundHost>()
	private readonly latencies = new Map<string, number>()
	private readonly defaultLatencyMs: number

	constructor(
		private readonly clock: Clock,
		options: InProcessTransportOptions = {},
	) {
		this.defaultLatencyMs = options.defaultLatencyMs ?? 0
	}

	/** Start accepting deliveries for `host`. Re-registering a `nodeId` replaces it (a restarted node). */
	register(host: InboundHost): void {
		this.hosts.set(host.nodeId, host)
	}

	/** Stop delivering to `nodeId` — a crashed or handed-over device. */
	unregister(nodeId: string): void {
		this.hosts.delete(nodeId)
	}

	/** One-way latency from host `fromNodeId` to host `toNodeId`; call twice for a symmetric link. */
	setLatency(fromNodeId: string, toNodeId: string, ms: number): void {
		this.latencies.set(linkKey(fromNodeId, toNodeId), ms)
	}

	/** The transport ports for `sender`'s node config. Outbound works before the sender registers. */
	portsFor(sender: OutboundHost): TransportPorts {
		return {
			updateFacts: (delivery, to) => this.push(sender, delivery, to),
			fetchFacts: (transactionCode, from) => this.pull(sender, transactionCode, from),
		}
	}

	/**
	 * Resolves once the delivery is scheduled — never after the recipient's `ingest` (guide § 3,
	 * `updateFacts`). Awaiting the recipient would tie the sender's call to the recipient's lane and to every
	 * push the recipient makes in turn, back to the sender included; two hosts that wrapped node calls in a
	 * per-lift lock of their own would wait on each other for ever.
	 *
	 * The recipient is resolved again when the delivery lands: a host unregistered in flight (a crash)
	 * must not have its discarded node ingest — that would re-arm the timers `dispose` cancelled — and a
	 * host registered in its place (a restart, a takeover) receives it instead.
	 */
	private async push(sender: OutboundHost, delivery: FactDelivery, to: Address): Promise<void> {
		const recipient = this.recipientFor(to, delivery.liftRef.transactionCode)
		const bytes = encodeDelivery(delivery)
		const from = await sender.selfIn(delivery.liftRef)
		this.clock.setTimer(() => this.land(bytes, to, recipient.nodeId, from), this.latencyMs(sender.nodeId, recipient.nodeId))
	}

	private land(bytes: Uint8Array, to: Address, toNodeId: string, from: Address | undefined): Promise<void> | undefined {
		const delivery = decodeDelivery(bytes)
		const holders = this.holdersOf(to.key, delivery.liftRef.transactionCode)
		if (holders.length === 1) return holders[0].receive(delivery, from, to)
		this.lost.push({ transactionCode: delivery.liftRef.transactionCode, memberKey: to.key, toNodeId, at: this.clock.now() })
		return undefined
	}

	/**
	 * A request/response round trip: one latency out, the responder's `serveFacts`, one latency back.
	 * NOTE: this awaits virtual timers, so a caller outside the clock's fire loop (a test calling
	 * `node.pullFacts` directly) must advance the clock or the pull never returns.
	 */
	private async pull(requester: OutboundHost, transactionCode: string, from: Address): Promise<FactDelivery | undefined> {
		const target = this.recipientFor(from, transactionCode)
		await this.delay(this.latencyMs(requester.nodeId, target.nodeId))
		// Resolved again on arrival, as a push is: a responder gone in flight fails the pull.
		const responder = this.recipientFor(from, transactionCode)
		const served = await responder.serve(transactionCode)
		const bytes = served === undefined ? undefined : encodeDelivery(served)
		await this.delay(this.latencyMs(responder.nodeId, requester.nodeId))
		return bytes === undefined ? undefined : decodeDelivery(bytes)
	}

	/** The one registered host holding `address.key` in the lift. Rejecting makes the node log and trace the failure. */
	private recipientFor(address: Address, transactionCode: string): InboundHost {
		const holders = this.holdersOf(address.key, transactionCode)
		if (holders.length === 0) throw new Error(`no registered host holds member key ${address.key}`)
		if (holders.length > 1) {
			throw new Error(`member key ${address.key} is held by ${holders.length} hosts (${holders.map((host) => host.nodeId).join(', ')})`)
		}
		return holders[0]
	}

	private holdersOf(memberKey: string, transactionCode: string): InboundHost[] {
		return [...this.hosts.values()].filter((host) => host.holds(memberKey, transactionCode))
	}

	private latencyMs(fromNodeId: string, toNodeId: string): number {
		return this.latencies.get(linkKey(fromNodeId, toNodeId)) ?? this.defaultLatencyMs
	}

	private delay(ms: number): Promise<void> {
		return new Promise((resolve) => {
			this.clock.setTimer(resolve, ms)
		})
	}
}

/**
 * `FactDelivery` is a plain DAG-CBOR shape but its interfaces are not assignable to `DigestValue`'s
 * index signature, so the cast is unavoidable; `canonicalEncode` still throws on a non-encodable value.
 */
function encodeDelivery(delivery: FactDelivery): Uint8Array {
	return canonicalEncode(delivery as unknown as DigestValue)
}

/** TallyNet ships no decoder (question log item 12); its own DAG-CBOR dependency decodes. */
function decodeDelivery(bytes: Uint8Array): FactDelivery {
	return decode<FactDelivery>(bytes)
}

function linkKey(fromNodeId: string, toNodeId: string): string {
	return `${fromNodeId}\u0000${toNodeId}`
}
