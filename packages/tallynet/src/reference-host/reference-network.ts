/**
 * A whole reference network on one virtual clock: one member host per node (settlement node + route
 * discovery over one key vault), the tally graph between them, and the in-process wires for facts and
 * for route-search queries, both on the same per-hop latency.
 *
 * A member can crash and restart (guide § 3 *Start-up and shutdown*): the restarted device is a fresh
 * host — node, per-code queue, discovery node — over the {@link DurableState} the crashed one left. A
 * person's device can also hand over to a second device (guide § 3 *Per-lift identity*): the first lets
 * go of its seats in the per-lift lock, the second acquires them and finishes over the same state.
 */
import type { OriginatorOptions, ParticipantOptions } from 'tallynet'
import { SeededRandom, VirtualClock } from 'tallynet/testing'
import { wireDiscovery, type DiscoveryHost } from './discovery-host.js'
import { DiscoveryWire } from './discovery-wire.js'
import {
	freshDurableState,
	wireMemberHost,
	type DurableState,
	type MemberHost,
	type ReferencePayload,
	type ReferenceTerms,
} from './member-host.js'
import { LiftLocks, type Seat } from './lift-lock.js'
import { HostRecorder } from './recorder.js'
import { driverRuleSets, type DriverRuleSetOptions } from './rule-sets.js'
import { TallyGraph, type TallySpec } from './tally-graph.js'
import { InProcessTransport } from './transport.js'

/** One person's device: settlement and discovery under one vault. */
export interface ReferenceMember extends MemberHost, DiscoveryHost {
	/** Whose device: the name in `nodes`, which keys the tally graph and driver options; `nodeId` names the device. */
	readonly person: string
}

export interface ReferenceNetworkOptions {
	readonly nodes: readonly string[]
	readonly tallies: readonly TallySpec[]
	/** Seeds every host's keys and session codes; one seed replays the whole network. Default 1. */
	readonly seed?: number
	/** One-way latency of every hop, facts and queries alike. Default 10 ms. */
	readonly latencyMs?: number
	readonly discovery?: Partial<OriginatorOptions & ParticipantOptions>
	/** Driver options per person, e.g. a payee that waits instead of voting; default driver options otherwise. */
	readonly driverOptions?: Readonly<Record<string, DriverRuleSetOptions<ReferenceTerms, ReferencePayload>>>
}

export interface ReferenceNetwork {
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	/** The per-lift lock every device acts under; its stand-in is registered on the transport. */
	readonly locks: LiftLocks
	/** One-way latency of every hop. */
	readonly latencyMs: number
	/**
	 * Each person's current device; a crashed or handed-over device keeps its dead host here until it
	 * restarts or another device takes over (which then replaces it).
	 */
	readonly members: readonly ReferenceMember[]
	member(nodeId: string): ReferenceMember
	/**
	 * Kill `nodeId`'s device: its node's timers are cancelled and it drops off both wires; its durable
	 * state stays for {@link restart}.
	 * NOTE: `dispose` cancels timers, not a recovery pull already awaiting the wire — that reply still
	 * lands in the dead node, which would ingest into the store, call the hold its successor shares and
	 * re-arm its own recovery timer (node-side arm on `tallynet-settlement-node-serialization`).
	 * Severing the reply instead (never resolving it) trips the clock's idle guard, since the recovery
	 * callback that awaits it is async. So crash only while no recovery tick is in flight (before the
	 * lift's code expires, or between ticks); a scenario's instance-events check catches a violation.
	 * NOTE: the dead discovery node is only unregistered, not stopped — a route search it was running
	 * still sends its queries to the end of its budget. Crash only between searches.
	 */
	crash(nodeId: string): void
	/** Bring `nodeId`'s device back: a fresh host over its durable state, resumed before it rejoins the wires. */
	restart(nodeId: string): Promise<ReferenceMember>
	/**
	 * Device `nodeId` lets go of every seat it holds, as a person moving to another device: its node is
	 * disposed, it drops off both wires and is marked down, and the lock parks every push for those
	 * seats until {@link takeOver}. Returns the seats. The same in-flight NOTEs as {@link crash} apply.
	 * NOTE: per device, not per lift — `dispose` and `resume` are node-wide (question 76).
	 */
	handOver(nodeId: string): Seat[]
	/**
	 * The person's device `deviceId` takes over every seat `nodeId` handed over: a fresh host over the
	 * same durable state acquires them, resumes, rejoins the wires, ingests what was parked, and
	 * replaces `nodeId` in {@link members}.
	 */
	takeOver(nodeId: string, deviceId: string): Promise<ReferenceMember>
	isDown(nodeId: string): boolean
}

const DEFAULT_LATENCY_MS = 10
/**
 * Spaces one incarnation's seed streams from the next, clear of every `seed * 1 000 + index * 4` stream
 * while `seed < 1 000` (the default is 1).
 */
const INCARNATION_SEED_SPACING = 1_000_000

/** What wiring a member needs besides its own identity and state, fixed for the network's life. */
interface NetworkWiring {
	readonly options: ReferenceNetworkOptions
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	readonly wire: DiscoveryWire
	readonly locks: LiftLocks
}

/** One incarnation of one person's device. */
interface DeviceWiring {
	/** The person's position in `nodes`. */
	readonly index: number
	readonly deviceId: string
	readonly incarnation: number
	readonly durable: DurableState
	readonly takeOver?: readonly Seat[]
}

export async function buildReferenceNetwork(options: ReferenceNetworkOptions): Promise<ReferenceNetwork> {
	const latencyMs = options.latencyMs ?? DEFAULT_LATENCY_MS
	const clock = new VirtualClock()
	const recorder = new HostRecorder(clock)
	const transport = new InProcessTransport(clock, { defaultLatencyMs: latencyMs })
	const graph = new TallyGraph(options.tallies)
	const locks = new LiftLocks(clock)
	transport.register(locks.standIn)
	const wire = new DiscoveryWire(clock, graph, latencyMs)
	const wiring: NetworkWiring = { options, clock, recorder, transport, graph, wire, locks }
	const members: ReferenceMember[] = []
	for (const [index, deviceId] of options.nodes.entries()) {
		const keys = seedStreams(options, index, 0)
		members.push(await wireMember(wiring, { index, deviceId, incarnation: 0, durable: freshDurableState(keys(0), keys(3)) }))
	}
	return new Devices(wiring, members, latencyMs)
}

/** The network's devices and their lifecycle: crash, restart, hand-over, takeover. */
class Devices implements ReferenceNetwork {
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	readonly locks: LiftLocks
	private readonly down = new Set<string>()
	private readonly handedOver = new Map<string, Seat[]>()
	/** Per person index, the latest incarnation wired. */
	private readonly incarnations = new Map<number, number>()

	constructor(
		private readonly wiring: NetworkWiring,
		readonly members: ReferenceMember[],
		readonly latencyMs: number,
	) {
		this.clock = wiring.clock
		this.recorder = wiring.recorder
		this.transport = wiring.transport
		this.graph = wiring.graph
		this.locks = wiring.locks
	}

	member(nodeId: string): ReferenceMember {
		return memberNamed(this.members, nodeId)
	}

	crash(nodeId: string): void {
		this.takeOffline(nodeId)
	}

	async restart(nodeId: string): Promise<ReferenceMember> {
		if (!this.down.has(nodeId)) throw new Error(`host ${nodeId} is not down`)
		if (this.handedOver.has(nodeId)) throw new Error(`host ${nodeId} handed over; take it over instead`)
		const member = await this.rewire(nodeId, nodeId)
		this.down.delete(nodeId)
		return member
	}

	handOver(nodeId: string): Seat[] {
		this.takeOffline(nodeId)
		const seats = this.locks.heldBy(nodeId)
		for (const seat of seats) this.locks.release(seat, nodeId)
		this.handedOver.set(nodeId, seats)
		return seats
	}

	async takeOver(nodeId: string, deviceId: string): Promise<ReferenceMember> {
		const seats = this.handedOver.get(nodeId)
		if (!seats) throw new Error(`host ${nodeId} has not handed over`)
		if (this.members.some((member) => member.nodeId === deviceId)) throw new Error(`device ${deviceId} is already on the network`)
		// Cleared only once wired, so a takeover that throws never reports the old device up.
		const member = await this.rewire(nodeId, deviceId, seats)
		this.handedOver.delete(nodeId)
		this.down.delete(nodeId)
		return member
	}

	isDown(nodeId: string): boolean {
		return this.down.has(nodeId)
	}

	private takeOffline(nodeId: string): void {
		if (this.down.has(nodeId)) throw new Error(`host ${nodeId} is already down`)
		const member = this.member(nodeId)
		member.node.dispose()
		this.transport.unregister(nodeId)
		this.wiring.wire.unregister(member.person)
		this.down.add(nodeId)
	}

	/** A fresh incarnation of `nodeId`'s person, as device `deviceId`, over the same durable state. */
	private async rewire(nodeId: string, deviceId: string, takeOver?: readonly Seat[]): Promise<ReferenceMember> {
		const index = this.members.indexOf(this.member(nodeId))
		const incarnation = (this.incarnations.get(index) ?? 0) + 1
		this.incarnations.set(index, incarnation)
		const durable = durableOf(this.members[index])
		this.members[index] = await wireMember(this.wiring, { index, deviceId, incarnation, durable, takeOver })
		return this.members[index]
	}
}

/**
 * Four seed streams per host (keys, transaction codes, session codes, the person's high keys), so neither
 * starting a lift nor running a search shifts the keys the vault mints. Each incarnation gets its own, or
 * a restarted node would re-mint the codes its predecessor minted; the first incarnation's are unshifted.
 */
function seedStreams(options: ReferenceNetworkOptions, index: number, incarnation: number): (offset: number) => SeededRandom {
	const base = (options.seed ?? 1) * 1_000 + index * 4 + incarnation * INCARNATION_SEED_SPACING
	return (offset) => new SeededRandom(base + offset)
}

/** Wire one incarnation of a person's device over its durable state: settlement host first (it resumes), then discovery. */
async function wireMember(wiring: NetworkWiring, device: DeviceWiring): Promise<ReferenceMember> {
	const { options, clock, recorder, transport, graph, wire, locks } = wiring
	const { deviceId: nodeId, durable, takeOver } = device
	const person = options.nodes[device.index]
	const stream = seedStreams(options, device.index, device.incarnation)
	const host = await wireMemberHost({
		nodeId,
		clock,
		durable,
		transactionRandom: stream(1),
		recorder,
		transport,
		locks,
		takeOver,
		ruleSets: driverRuleSets(options.driverOptions?.[person]),
	})
	const discovery = wireDiscovery({
		host,
		person,
		graph,
		wire,
		clock,
		random: stream(2),
		trace: recorder.traceFor(nodeId),
		log: recorder.logFor(nodeId),
		options: options.discovery,
	})
	return { ...host, ...discovery, person }
}

function durableOf({ store, vault, keyring, hold }: DurableState): DurableState {
	return { store, vault, keyring, hold }
}

function memberNamed(members: readonly ReferenceMember[], nodeId: string): ReferenceMember {
	const member = members.find((candidate) => candidate.nodeId === nodeId)
	if (!member) throw new Error(`no member host ${nodeId}`)
	return member
}
