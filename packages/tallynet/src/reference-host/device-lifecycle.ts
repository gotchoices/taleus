/**
 * The reference network's devices and their lifecycle (guide § 3): each person's first device wired at
 * build, a crash and restart, a whole device handed over and taken over, and a second device added beside
 * a person's current one, with one lift at a time moved between the two.
 */
import type { PersonKeyCheck } from 'tallynet'
import { SeededRandom, type VirtualClock } from 'tallynet/testing'
import { wireDiscovery } from './discovery-host.js'
import type { DiscoveryWire } from './discovery-wire.js'
import { freshDurableState, moveLift, wireMemberHost, type DurableState, type StartUp } from './member-host.js'
import type { LiftLocks, ParkedDelivery, Seat } from './lift-lock.js'
import type { HostRecorder } from './recorder.js'
import type { ReferenceDevice, ReferenceMember, ReferenceNetwork, ReferenceNetworkOptions } from './reference-network.js'
import { driverRuleSets } from './rule-sets.js'
import type { TallyGraph } from './tally-graph.js'
import type { InProcessTransport } from './transport.js'

/**
 * Spaces one incarnation's seed streams from the next, clear of every `seed * 1 000 + index * 4` stream
 * while `seed < 1 000` (the default is 1).
 */
const INCARNATION_SEED_SPACING = 1_000_000

/** What wiring a member needs besides its own identity and state, fixed for the network's life. */
export interface NetworkWiring {
	readonly options: ReferenceNetworkOptions
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	readonly wire: DiscoveryWire
	readonly locks: LiftLocks
	/** One-way latency of every hop. */
	readonly latencyMs: number
}

/** One incarnation of one person's device. */
interface DeviceWiring {
	/** The person's position in `nodes`. */
	readonly index: number
	readonly deviceId: string
	readonly incarnation: number
	readonly durable: DurableState
	readonly startUp?: StartUp
}

/**
 * Each person's fresh durable state, in `nodes` order — minted before the tally graph, so each tally can
 * register its partners' person keys at build.
 */
export function firstDurableStates(options: ReferenceNetworkOptions): DurableState[] {
	const unknown = Object.keys(options.personKeyCounts ?? {}).filter((person) => !options.nodes.includes(person))
	if (unknown.length > 0) throw new Error(`personKeyCounts names no node: ${unknown.join(', ')}`)
	return options.nodes.map((person, index) => {
		const keys = seedStreams(options, index, 0)
		return freshDurableState(keys(0), keys(3), options.personKeyCounts?.[person])
	})
}

/** Wire each person's first device over its durable state (`durables`, in `nodes` order). */
export async function wireDevices(wiring: NetworkWiring, durables: readonly DurableState[]): Promise<ReferenceNetwork> {
	const members: ReferenceMember[] = []
	for (const [index, deviceId] of wiring.options.nodes.entries()) {
		members.push(await wireMember(wiring, { index, deviceId, incarnation: 0, durable: durables[index] }))
	}
	return new Devices(wiring, members)
}

/** The built network: every device it wired, which of them are down, and the lifecycle calls between them. */
class Devices implements ReferenceNetwork {
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	readonly locks: LiftLocks
	readonly latencyMs: number
	private readonly down = new Set<string>()
	private readonly handedOver = new Map<string, Seat[]>()
	private readonly added: ReferenceDevice[] = []
	/** Per person index, the latest incarnation wired. */
	private readonly incarnations = new Map<number, number>()

	constructor(
		private readonly wiring: NetworkWiring,
		readonly members: ReferenceMember[],
	) {
		this.latencyMs = wiring.latencyMs
		this.clock = wiring.clock
		this.recorder = wiring.recorder
		this.transport = wiring.transport
		this.graph = wiring.graph
		this.locks = wiring.locks
	}

	get devices(): ReferenceDevice[] {
		return [...this.members, ...this.added]
	}

	member(nodeId: string): ReferenceMember {
		return deviceNamed(this.members, nodeId)
	}

	device(nodeId: string): ReferenceDevice {
		return deviceNamed(this.devices, nodeId)
	}

	crash(nodeId: string): void {
		this.takeOffline(nodeId)
	}

	async restart(nodeId: string): Promise<ReferenceMember> {
		if (!this.down.has(nodeId)) throw new Error(`host ${nodeId} is not down`)
		if (this.handedOver.has(nodeId)) throw new Error(`host ${nodeId} handed over; take it over instead`)
		this.assertAlone(nodeId)
		const member = await this.rewire(nodeId, nodeId)
		this.down.delete(nodeId)
		return member
	}

	handOver(nodeId: string): Seat[] {
		this.assertAlone(nodeId)
		this.takeOffline(nodeId)
		const seats = this.locks.heldBy(nodeId)
		for (const seat of seats) this.locks.release(seat, nodeId)
		this.handedOver.set(nodeId, seats)
		return seats
	}

	async takeOver(nodeId: string, deviceId: string): Promise<ReferenceMember> {
		const seats = this.handedOver.get(nodeId)
		if (!seats) throw new Error(`host ${nodeId} has not handed over`)
		this.assertNew(deviceId)
		// Cleared only once wired, so a takeover that throws never reports the old device up.
		const member = await this.rewire(nodeId, deviceId, { kind: 'take-over', seats })
		this.handedOver.delete(nodeId)
		this.down.delete(nodeId)
		return member
	}

	async addDevice(person: string, deviceId: string): Promise<ReferenceDevice> {
		this.assertNew(deviceId)
		const current = this.members.find((member) => member.person === person)
		if (!current) throw new Error(`no person ${person}`)
		if (this.down.has(current.nodeId)) throw new Error(`${person}'s device ${current.nodeId} is down`)
		const index = this.members.indexOf(current)
		const device = await wireDevice(this.wiring, {
			index,
			deviceId,
			incarnation: this.nextIncarnation(index),
			durable: durableOf(current),
			startUp: { kind: 'alongside' },
		})
		this.added.push(device)
		return device
	}

	async moveLift(transactionCode: string, fromDeviceId: string, toDeviceId: string): Promise<ParkedDelivery[]> {
		const from = this.liveDevice(fromDeviceId)
		const to = this.liveDevice(toDeviceId)
		if (from.person !== to.person) throw new Error(`${fromDeviceId} and ${toDeviceId} are different people's devices`)
		return moveLift(this.locks, transactionCode, from, to)
	}

	isDown(nodeId: string): boolean {
		return this.down.has(nodeId)
	}

	private liveDevice(nodeId: string): ReferenceDevice {
		if (this.down.has(nodeId)) throw new Error(`host ${nodeId} is down`)
		return this.device(nodeId)
	}

	private assertNew(deviceId: string): void {
		if (this.devices.some((device) => device.nodeId === deviceId)) throw new Error(`device ${deviceId} is already on the network`)
	}

	/** Out of scope with an added device live: which device the person's seats come back to is unsettled. */
	private assertAlone(nodeId: string): void {
		const { person } = this.member(nodeId)
		const added = this.added.find((device) => device.person === person)
		if (added) throw new Error(`${person} has device ${added.nodeId} live beside ${nodeId}`)
	}

	private nextIncarnation(index: number): number {
		const incarnation = (this.incarnations.get(index) ?? 0) + 1
		this.incarnations.set(index, incarnation)
		return incarnation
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
	private async rewire(nodeId: string, deviceId: string, startUp?: StartUp): Promise<ReferenceMember> {
		const index = this.members.indexOf(this.member(nodeId))
		const incarnation = this.nextIncarnation(index)
		const durable = durableOf(this.members[index])
		this.members[index] = await wireMember(this.wiring, { index, deviceId, incarnation, durable, startUp })
		return this.members[index]
	}
}

/**
 * Four seed streams per host (keys, transaction codes, session codes, the person's keys), so neither
 * starting a lift nor running a search shifts the keys the vault mints. Each incarnation gets its own, or
 * a restarted node would re-mint the codes its predecessor minted; the first incarnation's are unshifted.
 */
function seedStreams(options: ReferenceNetworkOptions, index: number, incarnation: number): (offset: number) => SeededRandom {
	const base = (options.seed ?? 1) * 1_000 + index * 4 + incarnation * INCARNATION_SEED_SPACING
	return (offset) => new SeededRandom(base + offset)
}

/** Wire one incarnation of a person's device over its durable state: settlement host first (it resumes), then discovery. */
async function wireMember(wiring: NetworkWiring, device: DeviceWiring): Promise<ReferenceMember> {
	const { options, clock, recorder, graph, wire } = wiring
	const host = await wireDevice(wiring, device)
	const discovery = wireDiscovery({
		host,
		person: host.person,
		graph,
		wire,
		clock,
		random: seedStreams(options, device.index, device.incarnation)(2),
		trace: recorder.traceFor(host.nodeId),
		log: recorder.logFor(host.nodeId),
		options: options.discovery,
	})
	return { ...host, ...discovery }
}

/** The settlement half of one incarnation of a person's device, registered on the facts wire. */
async function wireDevice(wiring: NetworkWiring, device: DeviceWiring): Promise<ReferenceDevice> {
	const { options, clock, recorder, transport, locks, graph } = wiring
	const person = options.nodes[device.index]
	const host = await wireMemberHost({
		nodeId: device.deviceId,
		clock,
		durable: device.durable,
		transactionRandom: seedStreams(options, device.index, device.incarnation)(1),
		recorder,
		transport,
		locks,
		startUp: device.startUp,
		ruleSets: driverRuleSets(options.driverOptions?.[person]),
		personKeys: tallyPersonKeys(graph, person),
	})
	return { ...host, person }
}

/**
 * The person-key port of `person`'s devices (guide § 3 `personKeys`): `key` is a person key iff the
 * partner registered it on the tally the link nonce names. The node asks only over a tally joining it to
 * the member, so the tally alone says whose keys to read; a nonce naming none of `person`'s tallies answers
 * no. Reads only `person`'s own tallies, never the partner's keyring.
 */
function tallyPersonKeys(graph: TallyGraph, person: string): PersonKeyCheck {
	return {
		isPersonKey: (liftRef, nonce, _member, key) => Promise.resolve(graph.partnerPersonKeys(person, liftRef, nonce).includes(key)),
	}
}

function durableOf({ store, vault, keyring, hold }: DurableState): DurableState {
	return { store, vault, keyring, hold }
}

function deviceNamed<T extends ReferenceDevice>(devices: readonly T[], nodeId: string): T {
	const device = devices.find((candidate) => candidate.nodeId === nodeId)
	if (!device) throw new Error(`no member host ${nodeId}`)
	return device
}
