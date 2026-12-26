/**
 * The originator half of unidirectional discovery: the payer's own node drives a route search. It
 * mints a session code, builds the {@link UniQuery}, then drives its **own local participant** in
 * rounds -- an `entrance` first, then the `reentrance` each round returns -- one level deeper each
 * round, on a per-round time budget, until a plan satisfies the query, the search is exhausted (no
 * reentrance), or `maxDepth` is reached. The participant half (`participant.ts`) and the data model
 * (`types.ts`) are the previous ticket's; this module is the originator loop plus the budget rule.
 *
 * **Differences from ChipNet's `UniOriginator`** (docs/design.md § Route search):
 *
 *   - **No histogram budget.** ChipNet grew the per-round budget from peers' reported timing
 *     histograms (`sparstogram` + a Pareto quantile) with a `validatedStats` TODO that trusted peers
 *     outright. TallyNet drops that entirely: the budget is `initialBudgetMs + round * perHopBudgetMs`,
 *     computed solely from the originator's own options -- never from peer-reported stats. Peer
 *     {@link QueryStats} stay in the protocol as informational only (trace/diagnostics); nothing in
 *     control flow trusts them, so there is nothing to validate. The adaptive, histogram-based
 *     budget is parked as backlog `feat-tallynet-adaptive-budget`.
 *   - **No `UniOriginatorState`.** ChipNet kept a per-originator state that learned a budget growth
 *     rate across searches. A linear budget needs no history, so there is no originator state object;
 *     the options fold straight into the constructor.
 *   - **No target encryption.** ChipNet encrypted `target.unsecret` through an `AsymmetricVault`.
 *     TallyNet has no asymmetric-encryption port (only hash/sign/verify/random), and {@link Target}'s
 *     `secret` is already the host-encrypted secret, so the originator passes the `Target` through
 *     unchanged.
 *
 * A partial round is a normal, possibly-empty result -- the originator **never throws for "not
 * found"**. The final result is `{ sessionCode, query, plans }` with `plans` possibly empty.
 */

import type { Clock } from '../clock.js'
import type { RandomSource } from '../crypto.js'
import { cidOf, payeeDecidesRuleSet, type ParamValue } from '../ruleset/index.js'
import { generate } from '../session-code.js'
import { noopTraceSink, safeTraceSink, type TraceBase, type TraceSink } from '../trace.js'
import type { DiscoveryHooks } from './hooks.js'
import { DEFAULT_CONSENSUS_METHOD, MemberTypes, type ConsensusMethod, type Plan, type QueryRequest, type QueryResponse, type Target, type UniQuery } from './types.js'

/**
 * Originator tuning. The whole time budget lives here: a round's budget is
 * `initialBudgetMs + round * perHopBudgetMs`, so a deeper round -- whose round-trip is longer -- gets
 * a larger budget. These constants are coarse (there is no adaptive tuning in v1); see
 * `feat-tallynet-adaptive-budget`.
 */
export interface OriginatorOptions {
	/** Search-depth ceiling: the originator drives at most this many reentrance rounds. Rides on the query. */
	maxDepth: number
	/** The round-0 / round-1 budget, in ms. */
	initialBudgetMs: number
	/** Added to the budget for each round deeper. */
	perHopBudgetMs: number
	/** Lifetime of the session code this search mints, in ms. Must exceed a participant's `minSessionMs`. */
	sessionTtlMs: number
	/** The consensus method the eventual lift settles under; stamped onto the query. Default: a plain strict majority. */
	method: ConsensusMethod
	/** The CID of the lift rule set the eventual lift runs under; stamped onto the query. */
	ruleSet: string
	/**
	 * The proposer's lift- and hop-scoped parameter values for `ruleSet` (node-scoped values never
	 * ride a query — each node supplies its own). Empty map for a rule set with no lift/hop params.
	 */
	ruleSetValues: Record<string, ParamValue | ParamValue[]>
	/**
	 * The transaction-code lifetime (ms) the originator intends for the eventual lift; stamped onto the
	 * query as its `ttlMs` hint, so a node can judge the window during the search (`acceptsQuery`) and
	 * `SettlementNode.start` mints from it when not handed a `ttlMs` of its own. Unset: the query carries
	 * no hint.
	 */
	ttlMs?: number
}

export const defaultOriginatorOptions: OriginatorOptions = {
	maxDepth: 7,
	initialBudgetMs: 2_000,
	perHopBudgetMs: 1_500,
	sessionTtlMs: 600_000,
	method: DEFAULT_CONSENSUS_METHOD,
	// The one shortlist rule set with no required parameters, so {} is a legal value map — the only
	// candidate for a zero-config default. A real deployment overrides both fields deliberately.
	ruleSet: cidOf(payeeDecidesRuleSet),
	ruleSetValues: {},
}

/** The result of a search: the minted session code, the query it carried, and the satisfying plans found (possibly empty). */
export interface DiscoveryResult<TTerms, TPayload> {
	sessionCode: string
	/** The exact query this search sent — the one `SettlementNode.start` takes with the chosen plan. */
	query: UniQuery<TTerms>
	plans: Plan<TTerms, TPayload>[]
}

/**
 * Score a returned plan for the originator's own choice among the routes a round found. **Higher is
 * better**: the originator drives the highest-scoring plan. A score of `-Infinity` (or `NaN`) means
 * "never pick this one" — it is dropped from the result entirely. Pure **originator** policy: it never
 * crosses a hop, so it is NOT a {@link DiscoveryHooks} entry; each node's per-hop refusals live in the
 * hooks (`acceptsQuery`, `negotiatePlan`). The **default** is {@link defaultScorePlan}.
 */
export type ScorePlan<TTerms, TPayload> = (plan: Plan<TTerms, TPayload>, query: UniQuery<TTerms>) => number

/**
 * The default plan score: prefer **fewer voters**, then a **shorter path**, then first-found. Returned
 * as one scalar so "fewer voters" strictly dominates "shorter path": the hop term is divided by
 * `maxDepth + 1`, and a plan's path length never exceeds `maxDepth`, so the fractional hop penalty is
 * always `< 1` and can never outweigh one extra voter. Negated so higher = better. A lean voter set
 * therefore outranks a stacked one, and among equal voter counts the shorter route wins; exact ties
 * (same voters, same hops) fall to the first-found tiebreak the ranker applies.
 */
export function defaultScorePlan<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, query: UniQuery<TTerms>): number {
	const voters = plan.members.filter((member) => member.types.includes(MemberTypes.voter)).length
	const hops = plan.path.length
	return -(voters + hops / (query.maxDepth + 1))
}

/**
 * Rank satisfying plans best-first by `scorePlan`, dropping any the score rejects. A plan is rejected
 * when its score is not strictly greater than `-Infinity` — which drops both `-Infinity` ("never pick")
 * and `NaN` (a `> -Infinity` test is false for `NaN`), while letting `+Infinity` through. Survivors sort
 * by score **descending**; exact ties fall back to the original index (ascending), so the first plan
 * found wins a tie deterministically (no reliance on sort stability).
 */
export function rankPlans<TTerms, TPayload>(
	plans: readonly Plan<TTerms, TPayload>[],
	query: UniQuery<TTerms>,
	scorePlan: ScorePlan<TTerms, TPayload> = defaultScorePlan,
): Plan<TTerms, TPayload>[] {
	const scored = plans.map((plan, index) => ({ plan, index, score: scorePlan(plan, query) }))
	const acceptable = scored.filter((entry) => entry.score > Number.NEGATIVE_INFINITY)
	acceptable.sort((a, b) => (a.score !== b.score ? (a.score > b.score ? -1 : 1) : a.index - b.index))
	return acceptable.map((entry) => entry.plan)
}

/**
 * The originator's one dependency on its node: a function that runs the node's **own** participant
 * `query` for a request (always with no inbound link -- the originator is the start of the route).
 * {@link DiscoveryNode} wires this to its local participant.
 */
export type LocalQuery<TTerms, TPayload> = (request: QueryRequest<TTerms, TPayload>) => Promise<QueryResponse<TTerms, TPayload>>

export interface OriginatorConfig<TTerms, TPayload> {
	/** This node's id, stamped onto trace events. */
	nodeId: string
	/** All time: used to stamp the session code's mint time and trace events. */
	clock: Clock
	/** Randomness for the session code. */
	random: RandomSource
	/** Negotiation hooks; the originator reads {@link DiscoveryHooks.planSatisfies} to decide when to stop. */
	hooks: DiscoveryHooks<TTerms, TPayload>
	/** Scores returned plans so the originator can rank and choose among them. Default: {@link defaultScorePlan}. */
	scorePlan?: ScorePlan<TTerms, TPayload>
	/** Runs the node's own participant query (see {@link LocalQuery}). */
	localQuery: LocalQuery<TTerms, TPayload>
	/** Tuning overrides merged over {@link defaultOriginatorOptions}. */
	options?: Partial<OriginatorOptions>
	/** Optional trace sink; wrapped so a throw can never break the search. Default: no-op. */
	trace?: TraceSink
}

export class UniOriginator<TTerms, TPayload> {
	readonly options: OriginatorOptions
	private readonly clock: Clock
	private readonly random: RandomSource
	private readonly hooks: DiscoveryHooks<TTerms, TPayload>
	private readonly scorePlan: ScorePlan<TTerms, TPayload>
	private readonly localQuery: LocalQuery<TTerms, TPayload>
	private readonly nodeId: string
	private readonly traceSink: TraceSink

	constructor(config: OriginatorConfig<TTerms, TPayload>) {
		this.options = { ...defaultOriginatorOptions, ...config.options }
		this.clock = config.clock
		this.random = config.random
		this.hooks = config.hooks
		this.scorePlan = config.scorePlan ?? defaultScorePlan
		this.localQuery = config.localQuery
		this.nodeId = config.nodeId
		this.traceSink = safeTraceSink(config.trace ?? noopTraceSink)
	}

	/**
	 * Run one unidirectional search for `target` carrying `intents`. Drives the local participant in
	 * rounds on the linear time budget; stops at the first round that yields a satisfying plan, when
	 * the search is exhausted, or at `maxDepth`. Never throws for "not found" -- returns empty plans.
	 *
	 * The result's `plans` are returned **best-first**: `plans[0]` is the winner (the plan
	 * {@link ScorePlan} scored highest), and `plans[1..]` are the passed-over routes, still best-first.
	 * That ordering is how a simulator or viewer reads which plan won and which were passed over, with
	 * no new trace event. Plans the score rejected (`-Infinity`/`NaN`) are dropped; if every satisfying
	 * plan is rejected, `plans` is empty (a "no acceptable route" result, never a throw).
	 */
	async discover(
		target: Target,
		intents: Record<string, TTerms>,
		options?: Partial<OriginatorOptions>,
	): Promise<DiscoveryResult<TTerms, TPayload>> {
		const opts = options ? { ...this.options, ...options } : this.options
		const sessionCode = generate(opts.sessionTtlMs, { now: this.clock.now(), random: this.random })
		const query: UniQuery<TTerms> = {
			target,
			sessionCode,
			intents,
			maxDepth: opts.maxDepth,
			method: opts.method,
			ruleSet: opts.ruleSet,
			ruleSetValues: opts.ruleSetValues,
			...(opts.ttlMs !== undefined && { ttlMs: opts.ttlMs }),
		}

		// Round 0 is the entrance (the local participant enumerates its own links; it ignores the
		// budget). Every later round feeds back the previous round's reentrance ticket.
		let request: QueryRequest<TTerms, TPayload> = { entrance: { plan: { path: [], members: [] }, query }, budgetMs: opts.initialBudgetMs }

		for (let round = 0; round <= opts.maxDepth; round++) {
			const budgetMs = opts.initialBudgetMs + round * opts.perHopBudgetMs
			if (round > 0) {
				this.traceSink({ ...this.base(sessionCode), type: 'round-started', round, budgetMs })
			}
			const response = await this.localQuery({ ...request, budgetMs })

			const satisfying = (response.plans ?? []).filter((plan) => this.hooks.planSatisfies(query, plan))
			if (satisfying.length) {
				// Rank+filter FIRST, then trace exactly one `plan-found` per **returned** (ranked + deduped)
				// plan. The originator is the one place that knows the final returned set — `rankPlans` may drop
				// satisfying plans by score — so this is where "paths found" is made honest: the net `plan-found`
				// count equals `plans.length` (and `discover`'s returned count), in both live mode and a saved-trace
				// replay. The originator's own local participant deliberately emits NO `plan-found` for these same
				// plans (it has no inbound link; see `participant.ts`), so this count is not double-reported.
				const ranked = rankPlans(satisfying, query, this.scorePlan)
				for (const plan of ranked) {
					// The originator owns this plan, so attaching its own ordered link nonces + per-hop terms discloses
					// nothing a relay did not already contribute (see `trace.ts`'s sanctioned-exception note). A viewer
					// draws the winning route's exact path from these instead of only a marker. A 0-hop plan yields
					// empty arrays; a circular plan's hops may carry empty intents `{}` — both round-trip fine.
					this.traceSink({
						...this.base(sessionCode),
						type: 'plan-found',
						path: plan.path.map((link) => link.nonce),
						terms: plan.path.map((link) => link.intents),
					})
				}
				return { sessionCode, query, plans: ranked }
			}
			if (!response.reentrance) {
				break // the search is exhausted: no node has a deeper step to take
			}
			request = { reentrance: response.reentrance, budgetMs }
		}
		return { sessionCode, query, plans: [] }
	}

	private base(sessionCode: string): TraceBase {
		return { time: this.clock.now(), nodeId: this.nodeId, sessionCode }
	}
}
