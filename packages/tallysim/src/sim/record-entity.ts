/**
 * The entity interface on the **record medium** (docs/design.md § Record medium): what the record host drives
 * for each party, and what it reads of the tallies. Every lift step is a record on a tally two partners share,
 * never a message (docs/architecture.md § The tally strand is the protocol): a party takes a step when
 * something arrives on a tally it holds, builds what it needs from records, acts, records its results and
 * keeps nothing in memory. Each step a party takes returns what it recorded; the host carries each record to
 * the partner on that tally, which takes it up as its own next step.
 *
 * Both entities implement it: the fast one over plain per-tally records (`record-fast.ts`), the real one over
 * `taleus-core`'s lift code on real-schema tallies (`record-real.ts`). Terms are each entity's own, so the host
 * sees plans and queries as opaque values it hands back to the party that made them.
 */
import { DEFAULT_CONSENSUS_METHOD, type LiftTerms, type Logger, type Plan, type TraceSink, type UniQuery, type Unit } from 'tallynet'
import type { BalanceState } from '../capacity.js'
import type { EntityCapability } from './entity.js'
import type { PromisedLift, RecordBehaviour } from './record-behaviour.js'
import type { Network } from '../model.js'
import type { TallyVerdict } from './settlement-host.js'

/**
 * The unit every tally of a run counts in on the record medium: the simulator's networks carry amounts without units,
 * so both entities give each tally this one.
 */
export const RECORD_UNIT: Unit = { denom: 'CHIP', divisor: 1 }

/**
 * What both entities answer on the record medium: routing, capacity, the search's reach and cost, degraded links and
 * sleeping parties, and the bad actors and deadbeats re-expressed as behaviour on tallies (`record-behaviour.ts`).
 */
export const RECORD_CAPABILITIES: ReadonlySet<EntityCapability> = new Set<EntityCapability>([
	'route-existence',
	'capacity',
	'discovery-reach',
	'discovery-cost',
	'network-conditions',
	'bad-actors',
	'deadbeat',
])

/** A record a step made on one of the party's tallies: it arrives at the partner there. */
export interface Recorded {
	/** The tally index (`network.tallies`). */
	readonly tally: number
	/** A route query, a reverse query (spreading from the payee's end), a route answer, or a lift's core and facts. */
	readonly kind: 'query' | 'reverse' | 'answer' | 'lift'
	/** The search's session code (query, answer) or the lift's transaction code (lift). */
	readonly code: string
}

/** A search step's records, and at the searcher the complete routes that came back. */
export interface SearchStep {
	readonly recorded: readonly Recorded[]
	readonly routes: readonly Plan<unknown, unknown>[]
}

/** What the searcher asks for: a payment of `amount` to the party whose member key is `target`. */
export interface SearchSpec {
	readonly target: string
	readonly amount: number
	readonly maxDepth: number
	readonly sessionCode: string
	/** The rule set's CID and the values the originator proposes for it. */
	readonly ruleSet: string
	readonly ruleSetValues: UniQuery<unknown>['ruleSetValues']
	/** The transaction code's lifetime the search proposes. */
	readonly ttlMs: number
}

/** The searcher's query for `spec`, in TallyNet's standard terms: every party handed the spec builds the same one. */
export function searchQueryOf(spec: SearchSpec): UniQuery<LiftTerms> {
	return {
		target: { address: { key: spec.target } },
		sessionCode: spec.sessionCode,
		intents: { L: { ...RECORD_UNIT, units: spec.amount } },
		maxDepth: spec.maxDepth,
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: spec.ruleSet,
		ruleSetValues: spec.ruleSetValues,
		ttlMs: spec.ttlMs,
	}
}

/** A settlement step's records, when the party needs to wake for a deadline it set, and when an away party comes back. */
export interface LiftStep {
	readonly recorded: readonly Recorded[]
	/** A deadline of the lift's: the party's node wakes then (`RecordParty.resume`). */
	readonly wakeAt?: number
	/** The party is away and comes back then, taking up what its tallies hold (`RecordParty.catchUp`). */
	readonly returnAt?: number
}

/** Several steps' records as one, waking at the earliest any of them named. */
export function mergedSteps(steps: readonly LiftStep[]): LiftStep {
	const recorded = steps.flatMap((step) => step.recorded)
	const earliest = (times: number[]) => (times.length === 0 ? undefined : Math.min(...times))
	const wakeAt = earliest(steps.flatMap((step) => (step.wakeAt === undefined ? [] : [step.wakeAt])))
	const returnAt = earliest(steps.flatMap((step) => (step.returnAt === undefined ? [] : [step.returnAt])))
	return { recorded, ...(wakeAt === undefined ? {} : { wakeAt }), ...(returnAt === undefined ? {} : { returnAt }) }
}

/** One party on the record medium. */
export interface RecordParty {
	readonly entity: number
	/** The party's key in a lift, and the target a payer searches for. */
	readonly memberKey: string
	/** Start a search: record a query on each tally worth one. */
	startSearch(spec: SearchSpec): Promise<SearchStep & { readonly query: UniQuery<unknown> }>
	/** The payee, handed the searcher's query, searches from its own end: a reverse query on each tally it would be paid on. */
	startReverse(spec: SearchSpec): Promise<SearchStep>
	/**
	 * A tally partner of the payee, handed the searcher's query, searches on the payee's behalf from the point the
	 * payee's own reverse query would arrive over `payeeTally`.
	 */
	startReverseFor(spec: SearchSpec, payeeTally: number): Promise<SearchStep>
	/** The partner's query on `tally` has arrived. */
	takeQuery(tally: number, sessionCode: string): Promise<SearchStep>
	/** The partner's reverse query on `tally` has arrived: join it to the searcher's query this party holds, or spread it upstream. */
	takeReverse(tally: number, sessionCode: string): Promise<SearchStep>
	/** The partner's answers to this party's query on `tally` have arrived. */
	takeAnswers(tally: number, sessionCode: string): Promise<SearchStep>
	/** Start a lift along a route this party's search found. */
	startLift(plan: Plan<unknown, unknown>, query: UniQuery<unknown>, ttlMs: number): Promise<LiftStep & { readonly transactionCode: string }>
	/** What the partner recorded of a lift on `tally` has arrived. */
	takeLift(tally: number, transactionCode: string): Promise<LiftStep>
	/** A deadline has come: wake every lift the party holds. */
	resume(): Promise<LiftStep>
	/** The party's decided outcome of a lift: its outcome name, `null` while undecided, `undefined` if unheard of. */
	outcome(transactionCode: string): Promise<string | null | undefined>
	/** The lifts the party has promised in, as its settlement store shows them. */
	liftsPromised(): Promise<readonly PromisedLift[]>
	/** Take up everything its tallies hold of every lift on them, then wake its lifts: a party back from being away. */
	catchUp(): Promise<LiftStep>
}

/** One run's parties and their tallies on the record medium. */
export interface RecordPopulation {
	party(entity: number): RecordParty
	/** The link id a lift's nonces for `tally` are made from (`makeNonce(sessionCode, linkId)`). */
	linkIdOf(tally: number): string
	/** What `tally`'s shared record holds of a lift. */
	verdictOf(tally: number, transactionCode: string): Promise<TallyVerdict>
	/** `tally`'s settled balance and credit limits, as the shared record holds them. */
	balanceOf(tally: number): Promise<BalanceState>
}

/** Everything a record population is built from, "as if handed out at birth". */
export interface RecordSetup {
	readonly network: Network
	/** Seeds every party's settlement key and transaction-code stream. */
	readonly identitySeed: number
	/** The current time on the run's clock. */
	readonly now: () => number
	/** Receives every node's and step's log line. */
	readonly log: Logger
	readonly trace?: TraceSink
	/** How far each party carries a search, each way: the most tallies a route may have for it to spread a query onward. */
	readonly spread?: SearchSpread
	/**
	 * Whether every party has recorded its ID (its member key) as an answerable target on each of its tallies, so a
	 * partner may answer for it on the searcher's way and search on its behalf from the payee's end. Where it has, a
	 * search reaching a payee's partner is answered there.
	 */
	readonly partnersAnswer?: boolean
	/** How each party behaves (`record-behaviour.ts`); every party is cooperative where absent. */
	readonly behaviourOf?: (entity: number) => RecordBehaviour
}

/** How far a party carries a search each way (TallyNet's `spread` search port); unlimited where absent. */
export interface SearchSpread {
	readonly forward?: number
	readonly reverse?: number
}
