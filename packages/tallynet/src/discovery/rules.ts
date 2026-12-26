/**
 * The rules a party applies when a route search reaches it, as plain functions: validate the query,
 * offer terms on each candidate tally, build the routes it can answer with, and add itself to a route
 * on the way back. {@link Participant} runs them request/response; `records.ts` runs them over route
 * queries and answers recorded on tallies (docs/design.md § Route search). Both reach the same answers.
 */

import type { Hasher } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import { Rule, RuleEngine, type RuleResponse } from '../rule.js'
import type { PruneReason } from '../trace.js'
import type { DiscoveryHooks } from './hooks.js'
import type { SessionCodeValidators } from './participant.js'
import {
	addressesMatch,
	consensusMethodError,
	MemberTypes,
	type DependentMember,
	type FindResult,
	type IdentifiedMember,
	type Link,
	type MemberType,
	type Match,
	type Plan,
	type UniQuery,
} from './types.js'

/** The shared signature of every query-validation rule, so one {@link RuleEngine} types them all. */
export type QueryRuleTest<TTerms, TPayload> = (
	plan: Plan<TTerms, TPayload>,
	query: UniQuery<TTerms>,
	inLinkId?: string,
) => Promise<RuleResponse>

export interface QueryRuleDeps {
	/** The current time on this party's clock. */
	readonly now: () => number
	/** Minimum session life (ms) that must remain for this party to take a query up. */
	readonly minSessionMs: number
	readonly sessionCodes: SessionCodeValidators
	readonly hasher: Hasher
}

/** Where the rules report what they left out or returned; the engines turn these into trace events. */
export interface RuleTrace {
	pruned?(nonce: string, reason: Extract<PruneReason, 'cycle'>): void
	returned?(inboundNonce: string): void
}

/** A tally worth searching further, as this party offers it: its id, its nonce, its terms per intent. */
export interface RouteCandidate<TTerms> {
	readonly linkId: string
	readonly nonce: string
	readonly intents: Record<string, TTerms>
}

/**
 * The checks a query must pass before a party takes it up: a live session code with enough life
 * left, a consensus method it can honour, and a route so far that is consistent with how it arrived
 * (empty at the searcher; ending with the inbound tally elsewhere).
 */
export function queryRules<TTerms, TPayload>(deps: QueryRuleDeps): RuleEngine<QueryRuleTest<TTerms, TPayload>> {
	type Test = QueryRuleTest<TTerms, TPayload>
	return new RuleEngine<Test>([
		new Rule<Test>('SessionCode', (_plan, query) =>
			Promise.resolve({
				passed: deps.sessionCodes.isValid(query.sessionCode, deps.now()),
				message: 'Invalid or expired session code',
			}),
		),
		new Rule<Test>('SessionLongevity', (_plan, query) => {
			const now = deps.now()
			const ok = deps.sessionCodes.isValid(query.sessionCode, now) && deps.sessionCodes.expiresAt(query.sessionCode) >= now + deps.minSessionMs
			return Promise.resolve({ passed: ok, message: 'Session code too short-lived to accept' })
		}),
		// Refuse a query whose proposed consensus method we cannot honour (reserved weighting,
		// out-of-range threshold) before this party ever promises — the discovery-time mirror of
		// the consensus new-record `ConsensusMethod` rule, over one shared validator.
		new Rule<Test>('ConsensusMethod', (_plan, query) => {
			const error = consensusMethodError(query.method)
			return Promise.resolve({ passed: error === undefined, message: error ?? 'Consensus method is valid' })
		}),
		new Rule<Test>(
			'NewPlan',
			(plan) => Promise.resolve({ passed: plan.path.length === 0, message: 'Plan must be empty for an initial query' }),
			{ condition: (_plan, _query, inLinkId) => !inLinkId },
		),
		new Rule<Test>(
			'NonEmptyPlan',
			(plan) => Promise.resolve({ passed: plan.path.length > 0, message: 'A plan is required when reached over an inbound link' }),
			{ condition: (_plan, _query, inLinkId) => Boolean(inLinkId) },
		),
		new Rule<Test>(
			'PlanMatch',
			(plan, query, inLinkId) => {
				const nonce = makeNonce(query.sessionCode, inLinkId as string, deps.hasher)
				return Promise.resolve({
					passed: plan.path.length > 0 && plan.path[plan.path.length - 1].nonce === nonce,
					message: 'Inbound link does not match the plan', // discloses no link id
				})
			},
			{ dependencies: ['NonEmptyPlan'], condition: (_plan, _query, inLinkId) => Boolean(inLinkId) },
		),
	])
}

/** Negotiate one link's terms per intent code against the hop (inbound terms from the path tail). */
export function negotiateLinkIntents<TTerms, TPayload>(
	hooks: DiscoveryHooks<TTerms, TPayload>,
	linkIntents: Record<string, TTerms>,
	inboundLink: Link<TTerms> | undefined,
	query: UniQuery<TTerms>,
): Record<string, TTerms> {
	const out: Record<string, TTerms> = {}
	for (const code of Object.keys(linkIntents).sort()) {
		const negotiated = hooks.negotiateIntent({
			code,
			linkTerms: linkIntents[code],
			inboundTerms: inboundLink?.intents[code],
			query,
		})
		if (negotiated !== undefined) {
			out[code] = negotiated
		}
	}
	return out
}

/**
 * The tallies worth searching further from here, in nonce order: each candidate the host named, with
 * the terms this party offers on it, less any with no eligible intent and any already on the route (a
 * cycle -- removed, where ChipNet only reported it).
 */
export function routeCandidates<TTerms, TPayload>(
	hooks: DiscoveryHooks<TTerms, TPayload>,
	hasher: Hasher,
	findResult: FindResult<TTerms, TPayload>,
	plan: Plan<TTerms, TPayload>,
	query: UniQuery<TTerms>,
	trace: RuleTrace = {},
): RouteCandidate<TTerms>[] {
	const inboundLink = lastLink(plan)
	const candidates: RouteCandidate<TTerms>[] = []
	for (const link of findResult.candidates ?? []) {
		const nonce = makeNonce(query.sessionCode, link.id, hasher)
		const intents = negotiateLinkIntents(hooks, link.intents, inboundLink, query)
		if (Object.keys(intents).length === 0) {
			continue // no eligible intents on this candidate
		}
		if (onPath(plan, nonce)) {
			trace.pruned?.(nonce, 'cycle')
			continue
		}
		candidates.push({ linkId: link.id, nonce, intents })
	}
	return candidates.sort((a, b) => (a.nonce < b.nonce ? -1 : a.nonce > b.nonce ? 1 : 0))
}

/**
 * The routes this party can answer with at once, each with itself added: itself as the target (only
 * when reached over an inbound tally), and each partner that is the target. A route that does not
 * satisfy the query, or that a return hook drops, is left out.
 */
export function matchPlans<TTerms, TPayload>(
	hooks: DiscoveryHooks<TTerms, TPayload>,
	hasher: Hasher,
	findResult: FindResult<TTerms, TPayload>,
	plan: Plan<TTerms, TPayload>,
	inboundNonce: string | undefined,
	query: UniQuery<TTerms>,
	trace: RuleTrace = {},
): Plan<TTerms, TPayload>[] {
	const raw = [...selfMatchPlans(findResult, plan, inboundNonce), ...peerMatchPlans(hooks, hasher, findResult, plan, query, trace)]
	const result: Plan<TTerms, TPayload>[] = []
	for (const candidatePlan of raw) {
		if (!hooks.planSatisfies(query, candidatePlan)) {
			continue
		}
		const returned = returnPlan(hooks, candidatePlan, findResult.self, inboundNonce)
		if (!returned) {
			continue
		}
		result.push(returned)
		// A party reached over an inbound link reports `returned` (it is sending the plan back upstream).
		// The searcher's own visit has no inbound link and reports nothing: its engine reports each route
		// it ends with once (see `originator.ts`), so nothing is double-counted.
		if (inboundNonce) {
			trace.returned?.(inboundNonce)
		}
	}
	return result
}

/**
 * A self-match concludes a route only when this party was REACHED over an inbound link. The searcher's
 * own visit has an empty path, and a self-match there is degenerate — a zero-hop plan that carries no
 * edges and moves no value. Were it emitted, the default `planSatisfies` treats it as satisfying
 * "vacuously", so a circular (clearing) lift — or a self-pay — would never fan out. Suppressing it lets
 * the search fan out; the loop closes on a later hop, when the search re-enters the searcher over an
 * inbound tally, or at the last intermediate over a different tally than the first hop.
 */
function selfMatchPlans<TTerms, TPayload>(
	findResult: FindResult<TTerms, TPayload>,
	plan: Plan<TTerms, TPayload>,
	inboundNonce: string | undefined,
): Plan<TTerms, TPayload>[] {
	if (!findResult.selfIsMatch || inboundNonce === undefined) {
		return []
	}
	// Omit `payload` when the host supplied none: a bare `payload: undefined` key is not DAG-CBOR
	// encodable, and most parties carry no payload.
	return [{ path: [...plan.path], members: [], ...payloadOf(findResult) }]
}

/**
 * A route to each partner that is the target, over the tally to it. A partner reached over a tally
 * already on the route is a cycle and is dropped: in a circular lift the first intermediate reaches the
 * target (the searcher) back over the SAME tally it arrived on, so without this check a net-zero
 * same-tally bounce `[O→M, O→M]` would masquerade as a 2-hop loop — and `defaultScorePlan` (shorter
 * path wins) would even prefer it over the real longer loop. A genuine 2-hop loop over two DISTINCT
 * tallies survives: distinct link ids → distinct nonces → not on the path.
 */
function peerMatchPlans<TTerms, TPayload>(
	hooks: DiscoveryHooks<TTerms, TPayload>,
	hasher: Hasher,
	findResult: FindResult<TTerms, TPayload>,
	plan: Plan<TTerms, TPayload>,
	query: UniQuery<TTerms>,
	trace: RuleTrace,
): Plan<TTerms, TPayload>[] {
	const inboundLink = lastLink(plan)
	const plans: Plan<TTerms, TPayload>[] = []
	for (const peer of findResult.peerMatch ?? []) {
		const nonce = makeNonce(query.sessionCode, peer.link.id, hasher)
		if (onPath(plan, nonce)) {
			trace.pruned?.(nonce, 'cycle')
			continue
		}
		const intents = negotiateLinkIntents(hooks, peer.link.intents, inboundLink, query)
		if (Object.keys(intents).length === 0) {
			continue // can't reach the peer with any eligible intent
		}
		const peerPlan: Plan<TTerms, TPayload> = { path: [...plan.path, { nonce, intents }], members: [], ...payloadOf(findResult) }
		plans.push(prependMatch(peerPlan, peer.match)) // the target becomes a member first
	}
	return plans
}

/**
 * The return-path transform for one plan: vet/extend it (`negotiatePlan`), amend this party's
 * in-edge (`annotateReturn`), then prepend this party as a member. Either hook may drop the plan.
 */
export function returnPlan<TTerms, TPayload>(
	hooks: DiscoveryHooks<TTerms, TPayload>,
	raw: Plan<TTerms, TPayload>,
	self: Match,
	inboundNonce: string | undefined,
): Plan<TTerms, TPayload> | undefined {
	const negotiated = hooks.negotiatePlan ? hooks.negotiatePlan(raw) : raw
	if (!negotiated) {
		return undefined
	}
	const annotated = hooks.annotateReturn ? hooks.annotateReturn({ plan: negotiated, self, inboundNonce }) : negotiated
	if (!annotated) {
		return undefined
	}
	return prependMatch(annotated, self)
}

/** The tally a query arrived on: the last link of the route so far (none at the searcher). */
export function lastLink<TTerms, TPayload>(plan: Plan<TTerms, TPayload>): Link<TTerms> | undefined {
	return plan.path.length ? plan.path[plan.path.length - 1] : undefined
}

function onPath<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, nonce: string): boolean {
	return plan.path.some((link) => link.nonce === nonce)
}

function payloadOf<TTerms, TPayload>(findResult: FindResult<TTerms, TPayload>): { payload?: TPayload } {
	return findResult.payload !== undefined ? { payload: findResult.payload } : {}
}

/**
 * Return a new plan with `match` prepended as a member (the return-trip step). Rejects a match whose
 * member is not a participant, or whose `dependsOn` contains a participant.
 *
 * **Invariant: a route participant appears exactly once, as a single `[P,…]` member**, regardless of who
 * nominates it or in what order. Two foldings uphold it, both producing the `[P,V]` shape the `selfVotes`
 * knob yields directly:
 *
 * - A dependent naming the match's OWN member is a SELF-nomination (a node voting its own leg, e.g. the
 *   `well-known` hub nominating itself while on the route): its roles fold into the prepended member, never
 *   a second member with the same key.
 * - An earlier copy of the match's own member already on the plan — the stray `[V]` a DOWNSTREAM nominator's
 *   `missing` branch appended before this (UPSTREAM) member had prepended itself, e.g. the originator
 *   nominated by a later route node, or a `well-known` hub that IS the originator — folds into the prepended
 *   member too, and is dropped from the scan, so it is not re-emitted.
 *
 * Other dependents already present are "upgraded" with any physical/secret this match supplies; those not
 * yet present are appended. The engine keeps this internal rather than exposing it as a hook (see
 * {@link DiscoveryHooks.annotateReturn}, which runs *before* it). Ported from ChipNet's `prependMatch`.
 */
export function prependMatch<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, match: Match): Plan<TTerms, TPayload> {
	if (!match.member.types.includes(MemberTypes.participant)) {
		throw new Error('A matched member must be a participant') // discloses no address
	}
	if (match.dependsOn?.some((dependent) => dependent.types.includes(MemberTypes.participant))) {
		throw new Error('A participant match cannot depend on participants')
	}

	// A dependent whose address IS the matched member's OWN address is a SELF-nomination: the participant
	// voting its own leg — exactly what the `selfVotes` knob expresses directly as a `[P,V]` self member. Fold
	// it into the member being prepended (union its roles, merge any physical/secret) rather than appending a
	// second member with the same key, which `NoDuplicateMembers` would reject at mint/update. This is the
	// `well-known`-on-route-hub case: the hub's own `self` match depends on itself (every node, including the
	// hub, nominates the hub). The REMAINING dependents are its real other-party nominees, folded into the
	// plan's existing members (`upgraded`) or appended as new ones (`missing`) below.
	const selfNominations = match.dependsOn?.filter((dependent) => addressesMatch(dependent.address, match.member.address)) ?? []
	const otherDependents = match.dependsOn?.filter((dependent) => !addressesMatch(dependent.address, match.member.address)) ?? []

	let selfTypes = selfNominations.reduce((types, dependent) => unionMemberTypes(types, dependent.types), match.member.types)
	let selfPhysical = match.member.physical ?? selfNominations.find((dependent) => dependent.physical)?.physical
	let selfSecret = match.member.secret ?? selfNominations.find((dependent) => dependent.secret)?.secret

	// A member sharing the matched member's OWN address may ALREADY be in `plan.members`: it was appended as a
	// stray `[V]` by the `missing` branch of a DOWNSTREAM nominator's prepend, because the matched member is
	// UPSTREAM of that nominator on the route and had not prepended itself yet. The canonical case is the
	// originator nominated by a later route node (the originator prepends itself LAST), or the `well-known`
	// hub being the originator. Fold that earlier copy into the member we are about to prepend — union its
	// roles (member's own first, then the folded `[V]` ⇒ `[P,V]`), inherit any physical/secret — and drop it
	// from the list the `upgraded`/`missing` scan runs over (`remaining`), so the matched participant surfaces
	// exactly ONCE as a single `[P,…]` member. This is the symmetric counterpart of the self-nomination fold
	// above (an upstream nominee of the member rather than the member's own vote); `priorSelf` can never be in
	// `otherDependents` (that list excludes `match.member.address`), so there is no double-processing.
	const priorSelf = plan.members.find((member) => addressesMatch(member.address, match.member.address))
	if (priorSelf) {
		selfTypes = unionMemberTypes(selfTypes, priorSelf.types)
		selfPhysical = selfPhysical ?? priorSelf.physical
		selfSecret = selfSecret ?? priorSelf.secret
	}
	const remaining = priorSelf
		? plan.members.filter((member) => !addressesMatch(member.address, match.member.address))
		: plan.members

	// A self-reference is dropped from `dependsOn` (a member depending on itself is meaningless and consensus
	// never reads `dependsOn`); the field is kept byte-identical for the no-self-nomination case (where
	// `otherDependents === match.dependsOn` and the physical/secret spreads re-add the member's own values).
	const asDependent: DependentMember = {
		...match.member,
		types: selfTypes,
		...(selfPhysical ? { physical: selfPhysical } : {}),
		...(selfSecret ? { secret: selfSecret } : {}),
		...(otherDependents.length ? { dependsOn: otherDependents.map((dependent) => dependent.address) } : {}),
	}

	const upgraded: DependentMember[] = remaining.map((member) => {
		const dependent = otherDependents.find((candidate) => addressesMatch(member.address, candidate.address))
		if (!dependent) {
			return member // not named by this match — pass through byte-identical
		}
		// An on-path member named by a dependent: union its roles (a `[V]` nomination of an already-present
		// `[P]` member folds to one `[P,V]`, never a dropped vote or a duplicate key) and merge any
		// physical/secret the dependent supplies.
		const physical = member.physical ?? dependent.physical
		const secret = member.secret ?? dependent.secret
		const result: IdentifiedMember = {
			...member,
			types: unionMemberTypes(member.types, dependent.types),
			...(physical ? { physical } : {}),
			...(secret ? { secret } : {}),
		}
		return result
	})

	// A dependent already in `remaining` took the `upgraded` branch above (its roles unioned); only dependents
	// NOT yet present land here as fresh members. The match's OWN member is prepended as `asDependent`: a
	// self-nomination of it is folded there (above) and excluded from `otherDependents`, and an earlier
	// UPSTREAM copy of it (the stray `[V]` a downstream nominator's `missing` branch appended before this
	// member prepended itself — the originator case) is folded via `priorSelf` and removed from `remaining`.
	// So the matched member never duplicates here, whoever nominated it and in whatever order. A nominee
	// downstream of (or at) the nominator is already present, so it upgrades rather than duplicating.
	const missing = otherDependents.filter((dependent) => !remaining.some((member) => addressesMatch(member.address, dependent.address)))

	return { ...plan, members: [asDependent, ...upgraded, ...missing] }
}

/**
 * Union two role lists, preserving `a`'s order and appending only `b`'s new roles (so `[P]` + `[V]` ⇒
 * `[P,V]`, and a re-added role dedupes rather than duplicating). Order is deterministic because it is
 * part of the DAG-CBOR-signed member record: the folded `[P,V]` member is minted once at the originator,
 * so holding `a`'s natural order (then any additions) keeps every node's digest agreeing.
 */
function unionMemberTypes(a: MemberType[], b: MemberType[]): MemberType[] {
	const result = [...a]
	for (const type of b) {
		if (!result.includes(type)) {
			result.push(type)
		}
	}
	return result
}

/** A plan's dedupe identity: its path nonces. Two plans with the same route are the same plan here. */
export function planKey<TTerms, TPayload>(plan: Plan<TTerms, TPayload>): string {
	// NOTE: identity is the path alone. If two plans ever share a path but differ in members or
	// payload (e.g. a downstream node renegotiates voters between rounds), dedupe keeps the first.
	// Fine for single-denomination v1; revisit if return-path annotation makes members path-dependent.
	return plan.path.map((link) => link.nonce).join('\u0000')
}
