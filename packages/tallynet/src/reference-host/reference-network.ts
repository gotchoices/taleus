/**
 * A whole reference network on one virtual clock: one member host per node (settlement node + route
 * discovery over one key vault), the tally graph between them, and the in-process wires for facts and
 * for route-search queries, both on the same per-hop latency.
 *
 * A member can crash and restart (guide § 3 *Start-up and shutdown*): the restarted device is a fresh
 * host — node, discovery node — over the {@link DurableState} the crashed one left. A
 * person's device can also hand over to a second device (guide § 3 *Per-lift identity*): the first lets
 * go of its seats in the per-lift lock, the second acquires them and finishes over the same state. Or a
 * second device runs beside the first over that state, and one lift at a time moves between them. The
 * devices and that lifecycle are `device-lifecycle.ts`; this module is the network's shape and its build.
 */
import type { OriginatorOptions, ParticipantOptions } from 'tallynet'
import { VirtualClock } from 'tallynet/testing'
import type { DiscoveryHost } from './discovery-host.js'
import { DiscoveryWire } from './discovery-wire.js'
import { firstDurableStates, wireDevices, type NetworkWiring } from './device-lifecycle.js'
import type { DurableState, MemberHost, ReferencePayload, ReferenceTerms } from './member-host.js'
import { LiftLocks, type ParkedDelivery, type Seat } from './lift-lock.js'
import { HostRecorder } from './recorder.js'
import type { DriverRuleSetOptions } from './rule-sets.js'
import { registerPersonKeys, TallyGraph, type TallyTerms } from './tally-graph.js'
import { InProcessTransport } from './transport.js'

/** One of a person's devices: a settlement host over the person's vault. */
export interface ReferenceDevice extends MemberHost {
	/** Whose device: the name in `nodes`, which keys the tally graph and driver options; `nodeId` names the device. */
	readonly person: string
}

/** A person's current device: settlement and discovery under one vault. */
export interface ReferenceMember extends ReferenceDevice, DiscoveryHost {}

export interface ReferenceNetworkOptions {
	readonly nodes: readonly string[]
	/** The tallies between them; at build each records both partners' person keys (`TallySpec.personKeys`). */
	readonly tallies: readonly TallyTerms[]
	/**
	 * How many person keys each person holds, by name in `nodes`; default one. Every one is registered on
	 * every tally the person holds, and the person may sign a `key: high` step with any of them.
	 */
	readonly personKeyCounts?: Readonly<Record<string, number>>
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
	/** Every device: each person's current one ({@link members}), then each one {@link addDevice} added. */
	readonly devices: readonly ReferenceDevice[]
	member(nodeId: string): ReferenceMember
	device(nodeId: string): ReferenceDevice
	/**
	 * Kill `nodeId`'s device: its node is disposed — inert, so a recovery pull's reply that lands after
	 * the crash is dropped, not acted on — and it drops off both wires; its durable state stays for
	 * {@link restart}.
	 * NOTE: the dead discovery node is only unregistered, not stopped — a route search it was running
	 * still sends its queries to the end of its budget. Crash only between searches.
	 */
	crash(nodeId: string): void
	/**
	 * Bring `nodeId`'s device back: a fresh host over its durable state, resumed before it rejoins the wires.
	 * Throws while the person has an added device live (its seats would be resumed twice).
	 */
	restart(nodeId: string): Promise<ReferenceMember>
	/**
	 * Device `nodeId` lets go of every seat it holds, as a person moving to another device: its node is
	 * disposed, it drops off both wires and is marked down, and the lock parks every push for those
	 * seats until {@link takeOver}. Returns the seats. The discovery-node NOTE on {@link crash} applies.
	 * Throws while the person has an added device live.
	 * NOTE: per device — every seat at once, the node disposed; {@link moveLift} moves one lift between two
	 * live devices (question 76).
	 */
	handOver(nodeId: string): Seat[]
	/**
	 * The person's device `deviceId` takes over every seat `nodeId` handed over: a fresh host over the
	 * same durable state acquires them, resumes, rejoins the wires, ingests what was parked, and
	 * replaces `nodeId` in {@link members}.
	 */
	takeOver(nodeId: string, deviceId: string): Promise<ReferenceMember>
	/**
	 * Wire device `deviceId` beside `person`'s current one, over the same durable state (store, vault,
	 * keyring, hold) on its own node instance: it registers on the facts wire, resumes nothing and holds no
	 * seat until {@link moveLift} gives it one. No discovery node — the discovery wire is keyed by person, so
	 * the person's lifts are searched and found through the current device.
	 */
	addDevice(person: string, deviceId: string): Promise<ReferenceDevice>
	/**
	 * Move one lift between two live devices of one person (guide § 3 per-lift takeover): `fromDeviceId`
	 * stands it down and lets go of its seat, `toDeviceId` acquires the seat, resumes the lift and ingests
	 * what was parked meanwhile — returned. Neither device leaves the wire; every other lift stays put.
	 */
	moveLift(transactionCode: string, fromDeviceId: string, toDeviceId: string): Promise<ParkedDelivery[]>
	isDown(nodeId: string): boolean
}

const DEFAULT_LATENCY_MS = 10

export async function buildReferenceNetwork(options: ReferenceNetworkOptions): Promise<ReferenceNetwork> {
	const latencyMs = options.latencyMs ?? DEFAULT_LATENCY_MS
	const clock = new VirtualClock()
	const recorder = new HostRecorder(clock)
	const transport = new InProcessTransport(clock, { defaultLatencyMs: latencyMs })
	const durables = firstDurableStates(options)
	const graph = new TallyGraph(registerPersonKeys(options.tallies, personKeysByName(options.nodes, durables)))
	const locks = new LiftLocks(clock)
	transport.register(locks.standIn)
	const wire = new DiscoveryWire(clock, graph, latencyMs)
	const wiring: NetworkWiring = { options, clock, recorder, transport, graph, wire, locks, latencyMs }
	return wireDevices(wiring, durables)
}

/** Each person's person public keys, by name — what each of their tallies registers. */
function personKeysByName(nodes: readonly string[], durables: readonly DurableState[]): Map<string, readonly string[]> {
	return new Map(nodes.map((person, index) => [person, durables[index].keyring.publicKeys()]))
}
