/**
 * The per-lift lock (integration guide § 3, *Per-lift identity and key custody*): only one device acts
 * for one member position — a **seat**, `(transactionCode, memberKey)` — at a time. A person's devices
 * share one key vault, so the vault alone cannot say which of them may act; this table can.
 *
 * A seat is free until a device first acts in it (`claim`, through the host's `selfIn`), then held by
 * that device's `nodeId`. Every live device of a person could receive for a free seat, since they share
 * the vault; only the person's primary device does (`mayHold`), so a lift's first delivery has exactly one
 * holder and first contact claims the seat there. Takeover is the seat moving between devices: the first
 * lets go (`release`) and the seat sits in hand-over until the second `acquire`s it — the whole device at
 * once, or one lift between two live devices. Meanwhile the table's stand-in host — one registered on
 * the transport per table — holds exactly the seats in hand-over: a push landing for one is parked, not
 * lost, and handed to the device that acquires it; a pull toward one fails, as toward an offline host.
 * So the transport stays a plain wire: a delivery is lost only when nothing holds its key.
 *
 * Member keys are fresh per lift, so one table serves every person on the network.
 */
import type { Address, Clock, FactDelivery } from 'tallynet'
import type { InboundHost } from './transport.js'

export interface Seat {
	readonly transactionCode: string
	readonly memberKey: string
}

/**
 * Which seats a device receives for besides the ones it holds:
 * - `primary` — the person's device that receives for free seats too (first contact claims them there);
 * - `alongside` — a device added beside the primary over the same vault, receiving only for seats it holds.
 */
export type DeviceRole = 'primary' | 'alongside'

/** A push that landed on a seat in hand-over, kept for the device that acquires it. */
export interface ParkedDelivery {
	readonly seat: Seat
	readonly delivery: FactDelivery
	readonly from: Address | undefined
	readonly parkedAt: number
}

/** The stand-in host's `nodeId` on the transport. */
export const HAND_OVER_NODE_ID = 'hand-over'

type SeatState =
	| { readonly kind: 'held'; readonly seat: Seat; readonly nodeId: string }
	| { readonly kind: 'hand-over'; readonly seat: Seat; readonly parked: ParkedDelivery[] }

export class LiftLocks {
	/** Every delivery the stand-in parked, in landing order, across all seats — append-only. */
	readonly parked: ParkedDelivery[] = []
	/** The transport-side stand-in: register it once, before any lift runs. */
	readonly standIn: InboundHost
	// NOTE: a seat is never freed, so the table grows by one entry per lift a device acts in — fine for a
	// scenario; a long-lived host drops a seat once its lift is settled and its code has expired.
	private readonly seats = new Map<string, SeatState>()

	constructor(private readonly clock: Clock) {
		this.standIn = {
			nodeId: HAND_OVER_NODE_ID,
			holds: (memberKey, transactionCode) => this.stateOf({ transactionCode, memberKey })?.kind === 'hand-over',
			receive: (delivery, from, to) => Promise.resolve(this.park(delivery, from, to)),
			serve: (transactionCode) => Promise.reject(new Error(`lift ${transactionCode}: seat in hand-over, no device to serve it`)),
		}
	}

	/**
	 * Device `nodeId` acts in `seat`: a free seat becomes its own, one it holds stays so. A seat held by
	 * another device or in hand-over throws — a device acting without having taken the seat over is a
	 * broken host invariant, never a lift outcome.
	 */
	claim(seat: Seat, nodeId: string): void {
		const state = this.stateOf(seat)
		if (state === undefined) this.hold(seat, nodeId)
		else if (state.kind === 'hand-over') throw new Error(`${nodeId} acted in ${describe(seat)}, which is in hand-over`)
		else if (state.nodeId !== nodeId) throw new Error(`${nodeId} acted in ${describe(seat)}, which ${state.nodeId} holds`)
	}

	/**
	 * Whether device `nodeId`, in `role`, may receive for `seat`: a seat it holds, or a free one when it is
	 * the person's primary device. An alongside device matching free seats too would give a free seat two
	 * holders, and the transport loses a delivery it cannot resolve to one.
	 */
	mayHold(seat: Seat, nodeId: string, role: DeviceRole): boolean {
		const state = this.stateOf(seat)
		if (state === undefined) return role === 'primary'
		return state.kind === 'held' && state.nodeId === nodeId
	}

	/** The seats device `nodeId` holds. */
	heldBy(nodeId: string): Seat[] {
		return [...this.seats.values()].flatMap((state) => (state.kind === 'held' && state.nodeId === nodeId ? [state.seat] : []))
	}

	/** The device holding `seat`, the stand-in's id while it is in hand-over, `undefined` while free. */
	holderOf(seat: Seat): string | undefined {
		const state = this.stateOf(seat)
		if (state === undefined) return undefined
		return state.kind === 'held' ? state.nodeId : HAND_OVER_NODE_ID
	}

	/** Device `nodeId` lets go of `seat`, which waits in hand-over. Throws unless `nodeId` holds it. */
	release(seat: Seat, nodeId: string): void {
		if (this.holderOf(seat) !== nodeId) throw new Error(`${nodeId} cannot release ${describe(seat)}: it does not hold it`)
		this.seats.set(seatKey(seat), { kind: 'hand-over', seat, parked: [] })
	}

	/**
	 * Device `nodeId` takes `seat` over: a seat in hand-over (or a free one) becomes its own, and the
	 * deliveries parked for it come back in landing order for the device to ingest. Kept apart from
	 * {@link claim} on purpose — a `selfIn` that could take a seat in hand-over would drop its parcels.
	 */
	acquire(seat: Seat, nodeId: string): ParkedDelivery[] {
		const state = this.stateOf(seat)
		if (state?.kind === 'held') {
			if (state.nodeId === nodeId) return []
			throw new Error(`${nodeId} cannot acquire ${describe(seat)}: ${state.nodeId} holds it`)
		}
		this.hold(seat, nodeId)
		return state?.parked ?? []
	}

	// NOTE: parks per seat, so a push for a lift the old device never saw (no seat yet) finds no holder and
	// is lost; a host taking over mid-proposal parks by member key instead (integration guide § 3).
	private park(delivery: FactDelivery, from: Address | undefined, to: Address): void {
		const state = this.stateOf({ transactionCode: delivery.liftRef.transactionCode, memberKey: to.key })
		// The transport resolved the stand-in as this key's holder just now, so the seat is in hand-over.
		if (state?.kind !== 'hand-over') throw new Error(`stand-in received lift ${delivery.liftRef.transactionCode} for no seat in hand-over`)
		const parked: ParkedDelivery = { seat: state.seat, delivery, from, parkedAt: this.clock.now() }
		state.parked.push(parked)
		this.parked.push(parked)
	}

	private hold(seat: Seat, nodeId: string): void {
		this.seats.set(seatKey(seat), { kind: 'held', seat, nodeId })
	}

	private stateOf(seat: Seat): SeatState | undefined {
		return this.seats.get(seatKey(seat))
	}
}

function seatKey({ transactionCode, memberKey }: Seat): string {
	return `${transactionCode}\u0000${memberKey}`
}

function describe({ transactionCode, memberKey }: Seat): string {
	return `seat ${memberKey} of lift ${transactionCode}`
}
