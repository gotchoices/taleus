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
import { matchPlans, negotiateLinkIntents, planKey, prependMatch, queryRules, returnPlan, routeCandidates } from './rules.js'
import { appendPath, consensusMethodError, type FindAddressFunc, type FindResult, type Match, type Plan, type SearchDirection, type UniQuery } from './types.js'

/**
 * A route query as recorded on a tally: the searcher's query, and the route so far. A **reverse**
 * query, spreading from the payee toward the searcher, carries the route from the tally it is recorded
 * on to the payee instead, with its members and exact amounts.
 */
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
	/**
	 * How far this party carries a search, each way: the most tallies a route may have for it to spread a
	 * query onward. A search started from several ends can keep each short. Unlimited where absent.
	 */
	readonly spread?: { readonly forward?: number; readonly reverse?: number }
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

/**
 * A query of one search the party holds: one a partner recorded, with the tally it arrived on, or, with
 * no tally, the party's own start of a search it made itself.
 */
export interface HeldQuery<TTerms, TPayload> {
	readonly linkId?: string
	readonly record: RouteQuery<TTerms, TPayload>
}

/** Routes to record as the party's answer on the tally a searcher-side query arrived on; with no tally, routes its own search has found. */
export interface Join<TTerms, TPayload> {
	readonly linkId?: string
	readonly plans: readonly Plan<TTerms, TPayload>[]
}

/** What a party does with a reverse query: nothing (and why), or join the search from the payee's end. */
export type ReverseStep<TTerms, TPayload> =
	| { readonly taken: false; readonly reason: string }
	| {
			readonly taken: true
			readonly self: Match
			/** Reverse queries to record on its other tallies, upstream; none once it joins the two ends, or the depth is spent. */
			readonly onward: readonly OnwardQuery<TTerms, TPayload>[]
			/** Where it also holds the searcher's query: whole routes, to answer it with. */
			readonly joins: readonly Join<TTerms, TPayload>[]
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
	reverse: readonly HeldQuery<TTerms, TPayload>[] = [],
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
	const matched = matchPlans(ports.hooks, ports.hasher, found, plan, inboundNonce, query)
	const joined = reverse.flatMap(held => joinedRoute(ports, plan, held.record.plan, found.self, inboundNonce, query))
	const answer = withinDepth([...matched, ...joined], query)
	if (answer.length === 0 && hintedAtUs(ports, query)) {
		return { taken: false, reason: 'hinted-unanswerable' }
	}
	const onward = answer.length > 0 || plan.path.length >= query.maxDepth ? [] : spreadBy(ports, 'forward', onwardQueries(ports, found, record))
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

/**
 * The payee, handed a search's query by its searcher, starts the search from its own end: a reverse
 * query on each of its tallies it would take the value in on, with itself as the route's last member.
 */
export async function startReverse<TTerms, TPayload>(ports: SearchPorts<TTerms, TPayload>, query: UniQuery<TTerms>): Promise<QueryStep<TTerms, TPayload>> {
	const sessionCodes = ports.sessionCodes ?? defaultSessionCodeValidators
	if (!sessionCodes.isValid(query.sessionCode, ports.now())) return { taken: false, reason: 'Invalid or expired session code' }
	if (!(ports.hooks.acceptsQuery?.(query) ?? true)) return { taken: false, reason: 'declined' }
	const found = await ports.findAddress(query, undefined, 'reverse')
	return { taken: true, self: found.self, onward: spreadBy(ports, 'reverse', upstreamQueries(ports, found, { query, plan: { path: [], members: [] } })), answer: [] }
}

/**
 * A party a payer reached on the payee's behalf, the payee's tally partner, starts the search from there:
 * at the point the payee's own reverse query would arrive, a route of the one tally to the payee (`toPayee`:
 * its id, its terms, and the payee as the host knows it on that tally, under the key it is paid under),
 * carried upstream as if that query had come. `forward` as for {@link considerReverse}.
 */
export async function startReverseFor<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	query: UniQuery<TTerms>,
	toPayee: { readonly linkId: string; readonly intents: Record<string, TTerms>; readonly payee: Match },
	forward: readonly HeldQuery<TTerms, TPayload>[] = [],
): Promise<ReverseStep<TTerms, TPayload>> {
	const link = { nonce: makeNonce(query.sessionCode, toPayee.linkId, ports.hasher), intents: toPayee.intents }
	const plan = prependMatch<TTerms, TPayload>({ path: [link], members: [] }, toPayee.payee)
	return considerReverse(ports, { query, plan }, toPayee.linkId, forward)
}

/**
 * A reverse query has arrived on `outLinkId`, a tally the party would give value on toward the payee.
 * Check it, and either decline or join the search from the payee's end: where the party also holds
 * the searcher's query (`forward`), answer it with the whole route; otherwise add itself over each of
 * its tallies it could take the value in on, with its exact amount there (the return-path hooks, as
 * on the way back), and spread the reverse query onward while the depth allows. It passes the same
 * session-code, consensus-method and acceptance checks as a forward query.
 */
export async function considerReverse<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	record: RouteQuery<TTerms, TPayload>,
	outLinkId: string,
	forward: readonly HeldQuery<TTerms, TPayload>[] = [],
): Promise<ReverseStep<TTerms, TPayload>> {
	const { query, plan } = record
	const refused = reverseFailure(ports, record, outLinkId)
	if (refused) {
		return { taken: false, reason: refused }
	}
	if (!(ports.hooks.acceptsQuery?.(query) ?? true)) {
		return { taken: false, reason: 'declined' }
	}
	const found = await ports.findAddress(query, outLinkId, 'reverse')
	const joins = forward
		.map(held => ({
			...(held.linkId === undefined ? {} : { linkId: held.linkId }),
			plans: withinDepth(joinedRoute(ports, held.record.plan, plan, found.self, nonceOf(ports, query, held.linkId), query), query),
		}))
		.filter(join => join.plans.length > 0)
	const onward = joins.length > 0 || plan.path.length >= query.maxDepth ? [] : spreadBy(ports, 'reverse', upstreamQueries(ports, found, record))
	return { taken: true, self: found.self, onward, joins }
}

/**
 * The searcher's route so far (ending with the tally it arrived on) and a reverse route from the party
 * to the payee, joined and returned through the party: the hooks set its incoming amount from what it
 * gives on the reverse route's first tally, and it is added. None where the two share a tally.
 */
function joinedRoute<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	searcherSide: Plan<TTerms, TPayload>,
	payeeSide: Plan<TTerms, TPayload>,
	self: Match,
	inboundNonce: string | undefined,
	query: UniQuery<TTerms>,
): Plan<TTerms, TPayload>[] {
	const nonces = new Set(searcherSide.path.map(link => link.nonce))
	if (payeeSide.path.some(link => nonces.has(link.nonce))) return []
	const whole: Plan<TTerms, TPayload> = { ...payeeSide, path: [...searcherSide.path, ...payeeSide.path] }
	if (!ports.hooks.planSatisfies(query, whole)) return []
	const returned = returnPlan(ports.hooks, whole, self, inboundNonce)
	return returned ? [returned] : []
}

/** One reverse query per tally the party could take the value in on: the route extended back over it, through the party. */
function upstreamQueries<TTerms, TPayload>(
	ports: SearchPorts<TTerms, TPayload>,
	found: FindResult<TTerms, TPayload>,
	record: RouteQuery<TTerms, TPayload>,
): OnwardQuery<TTerms, TPayload>[] {
	const { query, plan } = record
	const onward: OnwardQuery<TTerms, TPayload>[] = []
	for (const link of found.candidates ?? []) {
		const nonce = makeNonce(query.sessionCode, link.id, ports.hasher)
		if (plan.path.some(existing => existing.nonce === nonce)) continue // a cycle
		const intents = negotiateLinkIntents(ports.hooks, link.intents, plan.path[0], query)
		if (Object.keys(intents).length === 0) continue
		const extended = returnPlan(ports.hooks, { ...plan, path: [{ nonce, intents }, ...plan.path] }, found.self, nonce)
		if (extended) onward.push({ linkId: link.id, record: { query, plan: extended } })
	}
	return onward
}

/** Why a reverse query is refused: a dead session code, a method this party cannot honour, or a route not starting on the tally it came by. */
function reverseFailure<TTerms, TPayload>(ports: SearchPorts<TTerms, TPayload>, record: RouteQuery<TTerms, TPayload>, outLinkId: string): string | undefined {
	const { query, plan } = record
	const sessionCodes = ports.sessionCodes ?? defaultSessionCodeValidators
	const minSessionMs = ports.minSessionMs ?? defaultParticipantOptions.minSessionMs
	const now = ports.now()
	if (!sessionCodes.isValid(query.sessionCode, now) || sessionCodes.expiresAt(query.sessionCode) < now + minSessionMs) {
		return 'Invalid or expired session code'
	}
	const method = consensusMethodError(query.method)
	if (method) return method
	if (plan.path[0]?.nonce !== makeNonce(query.sessionCode, outLinkId, ports.hasher)) {
		return 'Inbound link does not match the plan' // discloses no link id
	}
	return undefined
}

const nonceOf = <TTerms, TPayload>(ports: SearchPorts<TTerms, TPayload>, query: UniQuery<TTerms>, linkId: string | undefined) =>
	linkId === undefined ? undefined : makeNonce(query.sessionCode, linkId, ports.hasher)

/** The onward queries this party's own policy lets it record: none on a route longer than it carries a search this way. */
function spreadBy<TTerms, TPayload>(ports: SearchPorts<TTerms, TPayload>, direction: SearchDirection, onward: OnwardQuery<TTerms, TPayload>[]): OnwardQuery<TTerms, TPayload>[] {
	const limit = ports.spread?.[direction]
	return limit === undefined ? onward : onward.filter(query => query.record.plan.path.length <= limit)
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
