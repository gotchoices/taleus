/**
 * The settlement path's in-process wire: the `updateFacts` / `fetchFacts` ports (integration guide § 3) for
 * every entity's `SettlementNode`, delivering through the run's clock under the same per-tally link
 * conditions discovery sees — latency, drops, sleeping nodes and timed faults alike.
 *
 * Copied from TallyNet's reference host (`reference-host/transport.ts` and `per-code-queue.ts`), which is on
 * no public entry, and narrowed to the simulator: one static member key per entity, so recipients are found
 * by key alone, with no per-lift seat lock and no restart or takeover. Every delivery is canonical DAG-CBOR
 * on the wire (§ 9): encoded when sent, decoded when it lands, so no object reference crosses entities and a
 * shape that would not survive a real wire fails here.
 *
 * A hop's condition is that of the tally it rides: the lift topology's link joining the sender's and the
 * recipient's member keys, whose nonce the sender maps back to its own tally ({@link EntityLinkNonces}). A
 * pair no link joins (a `physical` address) is delivered at once and reliably, as the legacy consensus wire
 * does.
 */
import { decode } from '@ipld/dag-cbor'
import {
	canonicalEncode,
	makeNonce,
	type Address,
	type Clock,
	type DigestValue,
	type FactDelivery,
	type FetchFactsFunc,
	type LiftRef,
	type Logger,
	type UpdateFactsFunc,
} from 'tallynet'
import type { LinkCondition } from 'tallynet/testing'
import type { Network } from '../model.js'
import { entityName, linkIdForTally } from './naming.js'

/** The receiving side of one entity: its node, which ingests landed deliveries and answers pulls. */
export interface FactReceiver {
	ingest(delivery: FactDelivery, from?: Address): Promise<unknown>
	serveFacts(transactionCode: string): Promise<FactDelivery | undefined>
}

/** The sending side of one entity, as the wire needs it to address a hop. */
export interface FactSender {
	readonly entity: number
	/** The sender's `selfIn` port: its member in the lift, sent as the delivery's `from`. */
	selfIn(liftRef: LiftRef): Promise<Address | undefined>
	/** The sender's stored lift core for a code (`SettlementStore.getLiftRef`): a pull carries only the code. */
	liftRef(transactionCode: string): Promise<LiftRef | undefined>
}

export interface TransportPorts {
	readonly updateFacts: UpdateFactsFunc
	readonly fetchFacts: FetchFactsFunc
}

/**
 * Each entity's own `nonce → tally` lookup for a lift's session code, over only the tallies the entity is
 * party to: an entity can invert its own links' nonces and no one else's. The fact transport reads a hop's
 * condition through it, and the host books each tally from the hold's link nonces through it.
 */
export class EntityLinkNonces {
	private readonly incident: number[][]
	private readonly bySession = new Map<string, Map<number, Map<string, number>>>()

	constructor(network: Network) {
		this.incident = Array.from({ length: network.entityCount }, () => [])
		network.tallies.forEach((tally, index) => {
			this.incident[tally.stock].push(index)
			if (tally.foil !== tally.stock) this.incident[tally.foil].push(index)
		})
	}

	/** The tally index of `entity`'s own link with `nonce` under `sessionCode`, or `undefined` if it has none. */
	tallyOf(entity: number, sessionCode: string, nonce: string): number | undefined {
		return this.mapFor(entity, sessionCode).get(nonce)
	}

	/** Drop the maps cached for `sessionCode` once nothing will read that lift's nonces again. */
	forget(sessionCode: string): void {
		this.bySession.delete(sessionCode)
	}

	// NOTE: a session's maps stay cached until `forget`; a long run that never forgets grows one small map per
	// route entity per lift — if that shows in memory, have the host forget each lift once it is booked.
	private mapFor(entity: number, sessionCode: string): Map<string, number> {
		let session = this.bySession.get(sessionCode)
		if (session === undefined) {
			session = new Map()
			this.bySession.set(sessionCode, session)
		}
		let map = session.get(entity)
		if (map === undefined) {
			map = new Map(this.incident[entity].map((tally) => [makeNonce(sessionCode, linkIdForTally(tally)), tally]))
			session.set(entity, map)
		}
		return map
	}
}

interface Registered {
	readonly entity: number
	readonly node: FactReceiver
	readonly queue: PerCodeQueue
}

export class SettlementTransport {
	private readonly byKey = new Map<string, Registered>()

	constructor(
		private readonly clock: Clock,
		/** The run's link conditions, read per hop (`SimNetwork.resolveCondition`). */
		private readonly resolveCondition: (linkId: string) => LinkCondition | undefined,
		private readonly nonces: EntityLinkNonces,
		private readonly log: Logger,
	) {}

	/**
	 * Start delivering to `entity`'s node under its static member key. Throws on a key another entity holds:
	 * two entities sharing a key would make every delivery to it ambiguous.
	 */
	register(entity: number, memberKey: string, node: FactReceiver): void {
		const holder = this.byKey.get(memberKey)
		if (holder !== undefined) {
			throw new Error(`member key ${memberKey} is held by entity ${entityName(holder.entity)} and ${entityName(entity)}`)
		}
		this.byKey.set(memberKey, { entity, node, queue: new PerCodeQueue() })
	}

	/** The transport ports for `sender`'s node config. Outbound works before the sender registers. */
	portsFor(sender: FactSender): TransportPorts {
		return {
			updateFacts: (delivery, to) => this.push(sender, delivery, to),
			fetchFacts: (transactionCode, from) => this.pull(sender, transactionCode, from),
		}
	}

	/**
	 * Resolves once the delivery is scheduled — never after the recipient's `ingest`. Awaiting the recipient
	 * would nest one entity's ingest inside another's, and with per-code serialization at both ends two
	 * entities pushing to each other would wait on each other forever. A dropped hop schedules nothing and
	 * still resolves: the sender cannot tell a lost message from a slow one.
	 */
	private async push(sender: FactSender, delivery: FactDelivery, to: Address): Promise<void> {
		const recipient = this.recipientFor(to)
		const bytes = encodeDelivery(delivery)
		const from = await sender.selfIn(delivery.liftRef)
		const condition = this.hopCondition(sender.entity, delivery.liftRef, from, to)
		if (condition?.drop) return
		this.clock.setTimer(() => this.land(recipient, bytes, from), condition?.latencyMs ?? 0)
	}

	/** Never rejects: an ingest failure is the recipient's to log, not the sender's to see. */
	private land(recipient: Registered, bytes: Uint8Array, from: Address | undefined): Promise<void> {
		const delivery = decodeDelivery(bytes)
		const code = delivery.liftRef.transactionCode
		return recipient.queue.run(code, () => recipient.node.ingest(delivery, from)).then(
			() => undefined,
			(error: unknown) => this.log(`entity ${entityName(recipient.entity)}: ingest of a delivery for ${code} failed`, error),
		)
	}

	/**
	 * A request/response round trip: one hop's latency out, the responder's `serveFacts`, one latency back.
	 * Rejects when either leg's link is dropped, so the node logs and traces a failed pull.
	 */
	private async pull(requester: FactSender, transactionCode: string, from: Address): Promise<FactDelivery | undefined> {
		const responder = this.recipientFor(from)
		const liftRef = await requester.liftRef(transactionCode)
		const self = liftRef === undefined ? undefined : await requester.selfIn(liftRef)
		const leg = (): LinkCondition | undefined => (liftRef === undefined ? undefined : this.hopCondition(requester.entity, liftRef, self, from))
		await this.traverse(leg(), from)
		const served = await responder.node.serveFacts(transactionCode)
		const bytes = served === undefined ? undefined : encodeDelivery(served)
		await this.traverse(leg(), from)
		return bytes === undefined ? undefined : decodeDelivery(bytes)
	}

	/** Wait out one leg of a pull; throws on a dropped link. */
	private async traverse(condition: LinkCondition | undefined, peer: Address): Promise<void> {
		if (condition?.drop) throw new Error(`the link to member ${peer.key} is dropped`)
		await this.delay(condition?.latencyMs ?? 0)
	}

	/**
	 * The condition of the tally a hop rides, read now. `undefined` (instant, reliable) when the sender is no
	 * member or no topology link joins the pair. Throws when the joining link is not one of the sender's own
	 * tallies — the plan's keys and nonces disagree, a translation bug to surface, not a hop to guess.
	 */
	private hopCondition(senderEntity: number, liftRef: LiftRef, from: Address | undefined, to: Address): LinkCondition | undefined {
		if (from === undefined) return undefined
		const nonce = joiningNonce(liftRef, from.key, to.key)
		if (nonce === undefined) return undefined
		const tally = this.nonces.tallyOf(senderEntity, liftRef.sessionCode, nonce)
		if (tally === undefined) {
			throw new Error(`lift ${liftRef.transactionCode}: link ${nonce} to member ${to.key} is no tally of entity ${entityName(senderEntity)}`)
		}
		return this.resolveCondition(linkIdForTally(tally))
	}

	/** The one entity holding `address.key`. Throwing makes the node log and trace a failed push or pull. */
	private recipientFor(address: Address): Registered {
		const recipient = this.byKey.get(address.key)
		if (recipient === undefined) throw new Error(`no entity holds member key ${address.key}`)
		return recipient
	}

	private delay(ms: number): Promise<void> {
		return new Promise((resolve) => {
			this.clock.setTimer(resolve, ms)
		})
	}
}

/**
 * The nonce of the topology link joining member keys `a` and `b`, either way round, or `undefined`.
 * NOTE: takes the first such link; only a two-member circular lift has two, and the host accepts only
 * linear plans — if circular lifts come to this path, pick the link by the hop's direction instead.
 */
function joiningNonce(liftRef: LiftRef, a: string, b: string): string | undefined {
	for (const [nonce, link] of Object.entries(liftRef.topology.links)) {
		if ((link.source === a && link.target === b) || (link.source === b && link.target === a)) return nonce
	}
	return undefined
}

/**
 * `FactDelivery` is a plain DAG-CBOR shape but its interfaces are not assignable to `DigestValue`'s index
 * signature, so the cast is unavoidable; `canonicalEncode` still throws on a non-encodable value.
 */
function encodeDelivery(delivery: FactDelivery): Uint8Array {
	return canonicalEncode(delivery as unknown as DigestValue)
}

/** TallyNet exports an encoder but no decoder; its own DAG-CBOR dependency decodes. */
function decodeDelivery(bytes: Uint8Array): FactDelivery {
	return decode<FactDelivery>(bytes)
}

/**
 * The host's ordering duty (guide § 3, *Idempotence and ordering*): never run two `ingest`s for one
 * transaction code at once on one node — `ingest` reads, merges, then saves across `await` points.
 * NOTE: the node's own re-entry (its recovery pull, driver timers) does not pass through here; harmless over
 * the memory store, and the open TallyNet fix is `tallynet-settlement-node-serialization`.
 */
class PerCodeQueue {
	private readonly tails = new Map<string, Promise<void>>()

	/** Run `task` after every earlier task for `code` has settled. Rejects exactly when `task` does. */
	run<T>(code: string, task: () => Promise<T>): Promise<T> {
		const prior = this.tails.get(code) ?? Promise.resolve()
		const result = prior.then(task)
		// The tail ignores the outcome only so one failed task cannot stall the code's later tasks; the caller
		// still receives the rejection through `result`.
		const tail = result.then(settledEither, settledEither)
		this.tails.set(code, tail)
		void tail.then(() => this.forgetIfLast(code, tail))
		return result
	}

	private forgetIfLast(code: string, tail: Promise<void>): void {
		if (this.tails.get(code) === tail) this.tails.delete(code)
	}
}

function settledEither(): void {}
