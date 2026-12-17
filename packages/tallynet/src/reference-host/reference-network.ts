/**
 * A whole reference network on one virtual clock: one member host per node (settlement node + route
 * discovery over one key vault), the tally graph between them, and the in-process wires for facts and
 * for route-search queries, both on the same per-hop latency.
 *
 * A member can crash and restart (guide § 3 *Start-up and shutdown*): the restarted device is a fresh
 * host — node, per-code queue, discovery node — over the {@link DurableState} the crashed one left.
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
import { HostRecorder } from './recorder.js'
import { driverRuleSets, type DriverRuleSetOptions } from './rule-sets.js'
import { TallyGraph, type TallySpec } from './tally-graph.js'
import { InProcessTransport } from './transport.js'

/** One person's device: settlement and discovery under one vault. */
export interface ReferenceMember extends MemberHost, DiscoveryHost {}

export interface ReferenceNetworkOptions {
	readonly nodes: readonly string[]
	readonly tallies: readonly TallySpec[]
	/** Seeds every host's keys and session codes; one seed replays the whole network. Default 1. */
	readonly seed?: number
	/** One-way latency of every hop, facts and queries alike. Default 10 ms. */
	readonly latencyMs?: number
	readonly discovery?: Partial<OriginatorOptions & ParticipantOptions>
	/** Driver options per node id, e.g. a payee that waits instead of voting; default driver options otherwise. */
	readonly driverOptions?: Readonly<Record<string, DriverRuleSetOptions<ReferenceTerms, ReferencePayload>>>
}

export interface ReferenceNetwork {
	readonly clock: VirtualClock
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	readonly graph: TallyGraph
	/** One-way latency of every hop. */
	readonly latencyMs: number
	/** Each node's current host; a crashed node keeps its dead host here until it restarts. */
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
}

export async function buildReferenceNetwork(options: ReferenceNetworkOptions): Promise<ReferenceNetwork> {
	const latencyMs = options.latencyMs ?? DEFAULT_LATENCY_MS
	const clock = new VirtualClock()
	const recorder = new HostRecorder(clock)
	const transport = new InProcessTransport(clock, { defaultLatencyMs: latencyMs })
	const graph = new TallyGraph(options.tallies)
	const wiring: NetworkWiring = { options, clock, recorder, transport, graph, wire: new DiscoveryWire(clock, graph, latencyMs) }
	const members: ReferenceMember[] = []
	for (const index of options.nodes.keys()) {
		const keys = seedStreams(options, index, 0)
		members.push(await wireMember(wiring, index, freshDurableState(keys(0), keys(3)), 0))
	}
	const down = new Set<string>()
	const incarnations = new Map<string, number>()
	return {
		clock,
		recorder,
		transport,
		graph,
		latencyMs,
		members,
		member: (nodeId) => memberNamed(members, nodeId),
		crash: (nodeId) => {
			if (down.has(nodeId)) throw new Error(`host ${nodeId} is already down`)
			memberNamed(members, nodeId).node.dispose()
			transport.unregister(nodeId)
			wiring.wire.unregister(nodeId)
			down.add(nodeId)
		},
		restart: async (nodeId) => {
			if (!down.has(nodeId)) throw new Error(`host ${nodeId} is not down`)
			const index = members.indexOf(memberNamed(members, nodeId))
			const incarnation = (incarnations.get(nodeId) ?? 0) + 1
			incarnations.set(nodeId, incarnation)
			members[index] = await wireMember(wiring, index, durableOf(members[index]), incarnation)
			down.delete(nodeId)
			return members[index]
		},
		isDown: (nodeId) => down.has(nodeId),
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

/** Wire one incarnation of node `index`'s device over `durable`: settlement host first (it resumes), then discovery. */
async function wireMember(wiring: NetworkWiring, index: number, durable: DurableState, incarnation: number): Promise<ReferenceMember> {
	const { options, clock, recorder, transport, graph, wire } = wiring
	const nodeId = options.nodes[index]
	const stream = seedStreams(options, index, incarnation)
	const host = await wireMemberHost({
		nodeId,
		clock,
		durable,
		transactionRandom: stream(1),
		recorder,
		transport,
		ruleSets: driverRuleSets(options.driverOptions?.[nodeId]),
	})
	const discovery = wireDiscovery({
		host,
		graph,
		wire,
		clock,
		random: stream(2),
		trace: recorder.traceFor(nodeId),
		log: recorder.logFor(nodeId),
		options: options.discovery,
	})
	return { ...host, ...discovery }
}

function durableOf({ store, vault, keyring, hold }: DurableState): DurableState {
	return { store, vault, keyring, hold }
}

function memberNamed(members: readonly ReferenceMember[], nodeId: string): ReferenceMember {
	const member = members.find((candidate) => candidate.nodeId === nodeId)
	if (!member) throw new Error(`no member host ${nodeId}`)
	return member
}
