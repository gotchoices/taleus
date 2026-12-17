/**
 * Route discovery for one member host: a `DiscoveryNode` sharing the host's key vault, so the member key
 * a node offers during a search is the per-lift key its settlement node later signs with.
 *
 * The identity rule (question log items 3, 4, 15): when this host's vault holds the search target's key,
 * this host IS the target and that key is its member key; otherwise it mints a fresh key under the
 * search's `sessionCode`, idempotently, so every visit in one search offers the one key.
 */
import {
	DiscoveryNode,
	MemberTypes,
	defaultHooks,
	nobleHasher,
	type Clock,
	type DiscoveryHooks,
	type FindAddressFunc,
	type FindResult,
	type Logger,
	type OriginatorOptions,
	type ParticipantOptions,
	type RandomSource,
	type TraceSink,
	type UniQuery,
} from 'tallynet'
import { MemoryParticipantStore } from 'tallynet/testing'
import type { DiscoveryWire } from './discovery-wire.js'
import type { MemberHost, ReferencePayload, ReferenceTerms } from './member-host.js'
import type { TallyGraph } from './tally-graph.js'

export type ReferenceDiscoveryNode = DiscoveryNode<ReferenceTerms, ReferencePayload>

export interface DiscoveryHost {
	readonly discovery: ReferenceDiscoveryNode
	/**
	 * The query a search carried, as this host's `findAddress` saw it — how an originator gets the
	 * `UniQuery` that `start` needs, since `discover` returns only `{ sessionCode, plans }` (log item 2).
	 */
	queryOf(sessionCode: string): UniQuery<ReferenceTerms> | undefined
}

export interface DiscoveryHostOptions {
	readonly host: MemberHost
	readonly graph: TallyGraph
	readonly wire: DiscoveryWire
	readonly clock: Clock
	/** Seeds this host's session codes. */
	readonly random: RandomSource
	readonly trace: TraceSink
	readonly log: Logger
	readonly options?: Partial<OriginatorOptions & ParticipantOptions>
}

export function wireDiscovery(options: DiscoveryHostOptions): DiscoveryHost {
	const { host, graph, wire } = options
	// NOTE: every host records every query it sees, never evicted; fine for a scenario, but a long-running
	// host should keep only its own searches' queries and drop each once `start` has taken it.
	const queries = new Map<string, UniQuery<ReferenceTerms>>()
	const findAddress: FindAddressFunc<ReferenceTerms, ReferencePayload> = (query, inLinkId) => {
		queries.set(query.sessionCode, query)
		return Promise.resolve(findResultFor(host, graph, query, inLinkId))
	}
	const discovery = new DiscoveryNode<ReferenceTerms, ReferencePayload>({
		nodeId: host.nodeId,
		store: new MemoryParticipantStore<ReferenceTerms, ReferencePayload>(),
		clock: options.clock,
		random: options.random,
		hasher: nobleHasher,
		findAddress,
		hooks: acceptingHooks(host, options.log),
		queryPeer: wire.portFor(host.nodeId),
		options: options.options,
		trace: options.trace,
	})
	wire.register(host.nodeId, discovery)
	return { discovery, queryOf: (sessionCode) => queries.get(sessionCode) }
}

/**
 * This host's role in one search. No `peerMatch`: a neighbour's per-lift target key is known only to the
 * payee and its payer, so this host cannot claim a neighbour is the target (log item 29); the target is
 * reached by entering it over one of its in-tallies instead — a circular lift closes that way too.
 */
function findResultFor(
	host: MemberHost,
	graph: TallyGraph,
	query: UniQuery<ReferenceTerms>,
	inLinkId: string | undefined,
): FindResult<ReferenceTerms, ReferencePayload> {
	const isTarget = host.vault.holds(query.target.address.key)
	const key = isTarget ? query.target.address.key : host.vault.mint(query.sessionCode).routine
	return {
		self: { member: { address: { key }, types: isTarget ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant] } },
		selfIsMatch: isTarget,
		candidates: graph.outLinks(host.nodeId).filter((link) => link.id !== inLinkId),
	}
}

/**
 * The single-unit default hooks, with two host overrides: the § 4 acceptance policy as the discovery-time
 * gate, and a capacity check on each candidate tally (log item 33).
 */
function acceptingHooks(host: MemberHost, log: Logger): DiscoveryHooks<ReferenceTerms, ReferencePayload> {
	return {
		...defaultHooks<ReferenceTerms, ReferencePayload>(),
		negotiateIntent: ({ code, linkTerms, query }) => liftTermsOver(linkTerms, query.intents[code]),
		acceptsQuery: (query) => {
			const verdict = host.ruleSets.acceptance.accepts(query.ruleSet, { cid: query.ruleSet, values: query.ruleSetValues })
			if (!verdict.accepted) log(`declined search ${query.sessionCode}: ${verdict.reason ?? 'no reason given'}`)
			return verdict.accepted
		},
	}
}

/**
 * The terms a tally offers a search: the lift's own amount when the tally can carry it, else nothing.
 * The default hook passes the tally's terms through — and with them its capacity, to the originator, in
 * the returned plan — and never compares values, so a lift larger than any tally still finds a route.
 * Amounts are integer decimal strings here, so `BigInt` is the parser. The wanted amount arrives in a
 * remote originator's query, so it is checked before parsing: a malformed amount cannot be carried, and
 * another node's input should never make this host's hook throw.
 */
function liftTermsOver(link: ReferenceTerms, wanted: ReferenceTerms | undefined): ReferenceTerms | undefined {
	if (!wanted || !isIntegerUnits(wanted.units)) return undefined
	return BigInt(link.units) >= BigInt(wanted.units) ? { units: wanted.units } : undefined
}

function isIntegerUnits(units: unknown): units is string {
	return typeof units === 'string' && /^\d+$/.test(units)
}
