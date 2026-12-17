/**
 * A whole reference network on one virtual clock: one member host per node (settlement node + route
 * discovery over one key vault), the tally graph between them, and the in-process wires for facts and
 * for route-search queries, both on the same per-hop latency.
 */
import type { OriginatorOptions, ParticipantOptions } from 'tallynet'
import { SeededRandom, VirtualClock } from 'tallynet/testing'
import { wireDiscovery, type DiscoveryHost } from './discovery-host.js'
import { DiscoveryWire } from './discovery-wire.js'
import { freshDurableState, wireMemberHost, type MemberHost, type ReferencePayload, type ReferenceTerms } from './member-host.js'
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
	readonly members: readonly ReferenceMember[]
	member(nodeId: string): ReferenceMember
}

const DEFAULT_LATENCY_MS = 10

export async function buildReferenceNetwork(options: ReferenceNetworkOptions): Promise<ReferenceNetwork> {
	const latencyMs = options.latencyMs ?? DEFAULT_LATENCY_MS
	const seed = options.seed ?? 1
	const clock = new VirtualClock()
	const recorder = new HostRecorder(clock)
	const transport = new InProcessTransport(clock, { defaultLatencyMs: latencyMs })
	const graph = new TallyGraph(options.tallies)
	const wire = new DiscoveryWire(clock, graph, latencyMs)
	const members: ReferenceMember[] = []
	for (const [index, nodeId] of options.nodes.entries()) {
		// Four streams per host (keys, transaction codes, session codes, the person's high keys), so neither
		// starting a lift nor running a search shifts the keys the vault mints.
		const stream = (offset: number): SeededRandom => new SeededRandom(seed * 1_000 + index * 4 + offset)
		const host = await wireMemberHost({
			nodeId,
			clock,
			durable: freshDurableState(stream(0), stream(3)),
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
		members.push({ ...host, ...discovery })
	}
	return { clock, recorder, transport, graph, latencyMs, members, member: (nodeId) => memberNamed(members, nodeId) }
}

function memberNamed(members: readonly ReferenceMember[], nodeId: string): ReferenceMember {
	const member = members.find((candidate) => candidate.nodeId === nodeId)
	if (!member) throw new Error(`no member host ${nodeId}`)
	return member
}
