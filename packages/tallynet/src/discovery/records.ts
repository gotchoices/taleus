/**
 * Route search over records (docs/design.md § Route search). A party takes part in a search only when
 * something arrives on a tally it holds: a **route query** its partner recorded there, or a **route
 * answer** to a query it recorded itself. These two steps are what it decides then, as pure functions
 * of what it holds — no request awaited, no timer, no state kept between them beyond the records. The
 * host records what they return: onward queries on the party's other tallies, answers on the tally the
 * query came in on. Each runs the same rules as {@link Participant} (`rules.ts`), so a search over
 * records finds the routes the request/response engine finds.
 *
 * Policy stays the host's: whether a query is too old for it, which of its tallies are worth a query
 * (its `findAddress`, steered by its own earlier records), when the searcher stops waiting and which
 * route it chooses ({@link rankPlans}).
 */

import type { Hasher } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import type { DiscoveryHooks } from './hooks.js'
import { defaultParticipantOptions, defaultSessionCodeValidators, type SessionCodeValidators } from './participant.js'
import { matchPlans, planKey, queryRules, returnPlan, routeCandidates } from './rules.js'
import { appendPath, type FindAddressFunc, type FindResult, type Match, type Plan, type UniQuery } from './types.js'

/** A route query as recorded on a tally: the searcher's query, and the route so far. */
export interface RouteQuery<TTerms, TPayload> {
	/** The searcher's query, unchanged at every hop. */
	readonly query: UniQuery<TTerms>
	/** The route so far, ending with the tally this query is recorded on; empty for the searcher's own start. */
	readonly plan: Plan<TTerms, TPayload>
}

/** What a party's steps consult: its hooks and its host's view of its own tallies. */
export interface SearchPorts<TTerms, TPayload> {
	readonly hooks: DiscoveryHooks<TTerms, TPayload>
	readonly hasher: Hasher
	/**
	 * This party's part in a search: its member identity for the search (a per-lift key, made once per
	 * session), whether it is the target, which partners are, and which of its tallies are worth a query.
	 */
	readonly findAddress: FindAddressFunc<TTerms, TPayload>
	/** The current time on this party's clock. */
	readonly now: () => number
	/** This party's static keys, so it knows a hint that names it. */
	readonly ownKeys?: readonly string[]
	/** Minimum session life (ms) left for this party to take a query up. Default 30 000. */
	readonly minSessionMs?: number
	readonly sessionCodes?: SessionCodeValidators
}

/**
 * A query to record on one of the party's tallies. A search records one query per tally, never changed:
 * when queries of one search reach a party by several routes, the host records an onward query only on a
 * tally that carries none of that search yet, so every answer there replies to the one query it extends.
 */
export interface OnwardQuery<TTerms, TPayload> {
	readonly linkId: string
	readonly record: RouteQuery<TTerms, TPayload>
}

/** What a party does with a query: nothing (and why), or join the search. */
export type QueryStep<TTerms, TPayload> =
	| { readonly taken: false; readonly reason: string }
	| {
			readonly taken: true
			/** Who this party is in the search. */
			readonly self: Match
			/** Queries to record on its other tallies; none when it can answer at once or the depth is spent. */
			readonly onward: readonly OnwardQuery<TTerms, TPayload>[]
			/** Routes to record as its answer on the tally the query came in on; at the searcher, routes found. */
			readonly answer: readonly Plan<TTerms, TPayload>[]
	  }

/** What a party does with an answer to its query: nothing (and why), or answer on in its turn. */
export type AnswerStep<TTerms, TPayload> =
	| { readonly taken: false; readonly reason: string }
	| {
			readonly taken: true
			/** Routes to record as its answer on the tally its own query came in on; at the searcher, routes found. */
			readonly answer: readonly Plan<TTerms, TPayload>[]
	  }

/**
 * A query has arrived on the tally `inLinkId` (omitted for the searcher starting its own search, with
 * an empty route). Check it, and either decline or join: answer with what this party can reach at once,
 * or spread the query onward over its other tallies while the query's depth allows.
 */
export async function considerQuery<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	record: RouteQuery<TTerms, TPayload>,
	inLinkId?: string,
): Promise<QueryStep<TTerms, TPayload>> {
	const { query, plan } = record
	const refused = await ruleFailure(ports, record, inLinkId)
	if (refused) {
		return { taken: false, reason: refused }
	}
	if (!(ports.hooks.acceptsQuery?.(query) ?? true)) {
		return { taken: false, reason: 'declined' }
	}
	const found = await ports.findAddress(query, inLinkId)
	const inboundNonce = inLinkId === undefined ? undefined : makeNonce(query.sessionCode, inLinkId, ports.hasher)
	const answer = withinDepth(matchPlans(ports.hooks, ports.hasher, found, plan, inboundNonce, query), query)
	if (answer.length === 0 && hintedAtUs(ports, query)) {
		return { taken: false, reason: 'hinted-unanswerable' }
	}
	const onward = answer.length > 0 || plan.path.length >= query.maxDepth ? [] : onwardQueries(ports, found, record)
	return { taken: true, self: found.self, onward, answer }
}

/**
 * Answers have arrived to `onward`, the query this party recorded on one of its tallies, which it
 * spread from a query that came in on `inLinkId` (omitted at the searcher). Keep each route that
 * extends the party's own query within the depth, add itself to it, and return the routes to answer
 * on with in its turn.
 */
export async function considerAnswer<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	onward: RouteQuery<TTerms, TPayload>,
	plans: readonly Plan<TTerms, TPayload>[],
	inLinkId?: string,
): Promise<AnswerStep<TTerms, TPayload>> {
	const { query } = onward
	const sessionCodes = ports.sessionCodes ?? defaultSessionCodeValidators
	if (!sessionCodes.isValid(query.sessionCode, ports.now())) {
		return { taken: false, reason: 'Invalid or expired session code' }
	}
	const inboundNonce = inLinkId === undefined ? undefined : makeNonce(query.sessionCode, inLinkId, ports.hasher)
	if (!spreadFrom(onward.plan, inboundNonce)) {
		return { taken: false, reason: 'Inbound link does not match the plan' } // discloses no link id
	}
	const { self } = await ports.findAddress(query, inLinkId)
	const atSearcher = inboundNonce === undefined
	const answer: Plan<TTerms, TPayload>[] = []
	const seen = new Set<string>()
	for (const plan of withinDepth(plans, query)) {
		if (!continues(plan, onward.plan) || (atSearcher && !ports.hooks.planSatisfies(query, plan))) {
			continue
		}
		const returned = returnPlan(ports.hooks, plan, self, inboundNonce)
		if (returned && !seen.has(planKey(returned))) {
			seen.add(planKey(returned))
			answer.push(returned)
		}
	}
	return { taken: true, answer }
}

/** The failed query rules' messages, joined, or `undefined` when the query passes. */
async function ruleFailure<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	record: RouteQuery<TTerms, TPayload>,
	inLinkId: string | undefined,
): Promise<string | undefined> {
	const rules = queryRules<TTerms, TPayload>({
		now: ports.now,
		minSessionMs: ports.minSessionMs ?? defaultParticipantOptions.minSessionMs,
		sessionCodes: ports.sessionCodes ?? defaultSessionCodeValidators,
		hasher: ports.hasher,
	})
	const failed = (await rules.run(record.plan, record.query, inLinkId)).filter((rule) => !rule.passed)
	return failed.length ? failed.map((rule) => rule.message).join('\r\n') : undefined
}

/** One query per tally worth searching, the route extended over it with the terms offered there. */
function onwardQueries<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	found: FindResult<TTerms, TPayload>,
	record: RouteQuery<TTerms, TPayload>,
): OnwardQuery<TTerms, TPayload>[] {
	return routeCandidates(ports.hooks, ports.hasher, found, record.plan, record.query).map((candidate) => ({
		linkId: candidate.linkId,
		record: { query: record.query, plan: appendPath(record.plan, { nonce: candidate.nonce, intents: candidate.intents }) },
	}))
}

/** Whether the query names this party in a hint it must be able to answer for. */
function hintedAtUs<TTerms>(ports: SearchPorts<TTerms, unknown>, query: UniQuery<TTerms>): boolean {
	const own = ports.ownKeys ?? []
	return (query.hints ?? []).some((hint) => hint.knowsTarget === true && own.includes(hint.party))
}

/** The routes no longer than the query allows. */
function withinDepth<TTerms, TPayload>(plans: readonly Plan<TTerms, TPayload>[], query: UniQuery<TTerms>): Plan<TTerms, TPayload>[] {
	return plans.filter((plan) => plan.path.length <= query.maxDepth)
}

/** Whether the party's own query was spread from the one that came in on `inboundNonce` (or started here). */
function spreadFrom<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, inboundNonce: string | undefined): boolean {
	if (inboundNonce === undefined) {
		return plan.path.length === 1
	}
	return plan.path.length >= 2 && plan.path[plan.path.length - 2].nonce === inboundNonce
}

/** Whether `plan` continues `prefix` (or is it, when the partner itself is the target): a partner may extend a route, never splice a different one in. */
function continues<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, prefix: Plan<TTerms, TPayload>): boolean {
	return plan.path.length >= prefix.path.length && prefix.path.every((link, index) => plan.path[index].nonce === link.nonce)
}
