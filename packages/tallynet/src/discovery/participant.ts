/**
 * The participant half of unidirectional discovery: the logic that runs at every node a query
 * passes through. The originator side and the end-to-end wiring are a later ticket; this module
 * delivers the data model, the durable/in-flight state split (see `store.ts`), and the
 * `enter`/`reenter` logic -- with every ChipNet discovery defect from docs/chipnet-review.md
 * § *Discovery defects* fixed:
 *
 *   - **Cycles are removed, not merely reported** (ChipNet `participant.ts:233-244` built a set of
 *     link ids and filtered by nonce, so it never matched). A candidate whose nonce already appears
 *     on the path is dropped, with a `candidate-pruned`/`cycle` trace.
 *   - **Failed candidates are pruned** (ChipNet `:113`'s `!r || !r.isError || !r.isResponse || …`
 *     kept nearly everything). Errored, and completed-without-a-reentrance candidates, are dropped.
 *   - **Duplicate-query rejection actually fires** -- the store keys a context by one (session,
 *     path) tuple throughout (ChipNet `memory-participant-state.ts:25,32` keyed two different ways).
 *   - **The real time budget is honoured** (ChipNet `:102` hard-coded `budgetedStep(1000, …)`). Each
 *     round awaits `budgetedStep(clock, budgetMs - elapsed, …)` on the injected {@link Clock}, which
 *     always clears its timer (no leaked timers).
 *   - **No live `Pending` ever reaches the store** -- in-flight requests live in an in-memory table
 *     here, keyed by (session, path, linkId); the durable context holds only the last *completed*
 *     response per candidate. A restart loses the table and simply re-queries.
 *   - **Plans carry no stray `sessionCode`** (ChipNet `:167` built plans with an undeclared field).
 *
 * Everything runs on injected ports (clock, random, hasher, trace), with candidate iteration sorted
 * by nonce, so a seeded run on a virtual clock is reproducible (docs/design.md § Determinism).
 */

import type { Clock } from '../clock.js'
import type { Hasher, RandomSource } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import { Rule, RuleEngine, type RuleResponse } from '../rule.js'
import { Pending, budgetedStep } from '../sequencing.js'
import { expiresAt, isExpired, isValid } from '../session-code.js'
import { noopTraceSink, safeTraceSink, type TraceBase, type TraceSink } from '../trace.js'
import type { DiscoveryHooks } from './hooks.js'
import { contextKey, type ParticipantStore, type StoredCandidate, type StoredContext } from './store.js'
import {
	addressesMatch,
	appendPath,
	consensusMethodError,
	MemberTypes,
	type DependentMember,
	type FindAddressFunc,
	type FindResult,
	type IdentifiedMember,
	type Link,
	type MemberType,
	type Match,
	type Plan,
	type QueryPeerFunc,
	type QueryRequest,
	type QueryResponse,
	type Reentrance,
	type UniQuery,
} from './types.js'

/** The shared signature of every query-validation rule, so one {@link RuleEngine} types them all. */
type QueryRuleTest<TTerms, TPayload> = (
	plan: Plan<TTerms, TPayload>,
	query: UniQuery<TTerms>,
	inLinkId?: string,
) => Promise<RuleResponse>

/**
 * Participant tuning. Ported from ChipNet's `UniParticipantOptions`. ChipNet's `timingStatBuckets`
 * and `debugBudget` are dropped (no histogram; the budget is a real argument now), and
 * `negotiatePlan` moved to {@link DiscoveryHooks} where all the negotiation hooks live.
 */
export interface ParticipantOptions {
	/**
	 * Reserved: the maximum age a reentrance may reach before it is refused. Not yet enforced
	 * (ChipNet declared it but never read it either); kept so the field is stable for the engine.
	 */
	maxQueryAgeMs: number
	/**
	 * Default search depth ceiling used only when this node mints a query of its own. A received
	 * query's own `maxDepth` is authoritative per-search and is what `reenter` enforces.
	 */
	maxDepth: number
	/** Minimum session life (ms) that must remain for this node to accept a first visit. */
	minSessionMs: number
}

export const defaultParticipantOptions: ParticipantOptions = {
	maxQueryAgeMs: 10_000,
	maxDepth: 7,
	minSessionMs: 30_000,
}

/**
 * The session-code checks the participant needs, injected so a host (or the simulator's virtual
 * clock) controls them. Defaults wrap `session-code.ts`. All take `now` explicitly -- nothing here
 * reads a real clock.
 */
export interface SessionCodeValidators {
	/**
	 * Well-formed, not expired at `now`, and not claiming an implausibly distant expiry -- more than
	 * `maxTtlMs` ahead of `now`. When `maxTtlMs` is omitted the ceiling is the session-code default
	 * (`DEFAULT_MAX_TTL_MS`, 1 h). Consensus passes a per-node `maxTtlMs` so a node's inbound
	 * transaction-code ceiling matches the ceiling its own `proceed` clamps to. Never throws.
	 */
	isValid(code: string, now: number, maxTtlMs?: number): boolean
	/** Whether `code` has expired at `now`. May throw on a malformed code -- gate with {@link isValid}. */
	isExpired(code: string, now: number): boolean
	/** The expiry encoded in `code` (ms since epoch). May throw on a malformed code. */
	expiresAt(code: string): number
}

export const defaultSessionCodeValidators: SessionCodeValidators = {
	isValid: (code, now, maxTtlMs) => isValid(code, now, { maxTtlMs }),
	isExpired: (code, now) => isExpired(code, now),
	expiresAt: (code) => expiresAt(code),
}

/** Everything the participant is constructed with. Ports default where sensible; the rest is host-supplied. */
export interface ParticipantConfig<TTerms, TPayload> {
	/** Durable per-(session, path) context store. */
	store: ParticipantStore<TTerms, TPayload>
	/** All time and timers. */
	clock: Clock
	/**
	 * Cryptographic randomness. Held for the engine and any future tie-breaking; the participant's
	 * own logic is fully deterministic (candidates are sorted by nonce), so it draws none today --
	 * which is exactly how it honours "no `Math.random`".
	 */
	random: RandomSource
	/** sha256, for deriving edge nonces via {@link makeNonce}. */
	hasher: Hasher
	/** This node's own id, stamped onto every trace event. */
	nodeId: string
	/** Host callback: resolve this node's role for a query. */
	findAddress: FindAddressFunc<TTerms, TPayload>
	/** Negotiation hooks (use {@link defaultHooks} for single-unit behaviour). */
	hooks: DiscoveryHooks<TTerms, TPayload>
	/** Host callback: send a sub-request across a link. */
	queryPeer: QueryPeerFunc<TTerms, TPayload>
	/** Tuning overrides merged over {@link defaultParticipantOptions}. */
	options?: Partial<ParticipantOptions>
	/** Optional trace sink; wrapped so a throw can never break the engine. Default: no-op. */
	trace?: TraceSink
	/** Session-code checks; default wraps `session-code.ts`. */
	sessionCodes?: SessionCodeValidators
}

export class Participant<TTerms, TPayload> {
	readonly options: ParticipantOptions
	readonly store: ParticipantStore<TTerms, TPayload>
	readonly clock: Clock
	readonly random: RandomSource
	readonly hasher: Hasher
	readonly nodeId: string
	readonly hooks: DiscoveryHooks<TTerms, TPayload>
	private readonly findAddress: FindAddressFunc<TTerms, TPayload>
	private readonly queryPeer: QueryPeerFunc<TTerms, TPayload>
	private readonly traceSink: TraceSink
	private readonly sessionCodes: SessionCodeValidators

	/**
	 * The in-flight sub-request table -- the half of discovery state that is NOT durable. Keyed by
	 * (session, path, linkId). A restart starts it empty; a reenter then re-derives from each
	 * candidate's durable `lastResponse`.
	 */
	private readonly inFlight = new Map<string, Pending<QueryResponse<TTerms, TPayload>>>()

	private readonly queryRules: RuleEngine<QueryRuleTest<TTerms, TPayload>>

	constructor(config: ParticipantConfig<TTerms, TPayload>) {
		this.options = { ...defaultParticipantOptions, ...config.options }
		this.store = config.store
		this.clock = config.clock
		this.random = config.random
		this.hasher = config.hasher
		this.nodeId = config.nodeId
		this.hooks = config.hooks
		this.findAddress = config.findAddress
		this.queryPeer = config.queryPeer
		this.traceSink = safeTraceSink(config.trace ?? noopTraceSink)
		this.sessionCodes = config.sessionCodes ?? defaultSessionCodeValidators
		this.queryRules = this.buildQueryRules()
	}

	/** Dispatch a request to {@link enter} (first visit) or {@link reenter} (go one level deeper). */
	async query(request: QueryRequest<TTerms, TPayload>, inLinkId?: string): Promise<QueryResponse<TTerms, TPayload>> {
		if (request.entrance) {
			return await this.enter(request.entrance.plan, request.entrance.query, request.budgetMs, inLinkId)
		}
		if (request.reentrance) {
			return await this.reenter(request.reentrance, request.budgetMs, inLinkId)
		}
		throw new Error('Invalid request: neither an entrance nor a reentrance')
	}

	/* ── first visit (depth 1) ──────────────────────────────────────────────────────── */

	private async enter(
		plan: Plan<TTerms, TPayload>,
		query: UniQuery<TTerms>,
		_budgetMs: number,
		inLinkId?: string,
	): Promise<QueryResponse<TTerms, TPayload>> {
		const start = this.clock.now()
		const session = query.sessionCode

		await this.queryRules.runAndCheck(plan, query, inLinkId)
		const pathToHere = plan.path.map((link) => link.nonce)
		await this.store.validateNewQuery(session, pathToHere) // throws on a duplicate visit

		const inboundNonce = inLinkId ? makeNonce(session, inLinkId, this.hasher) : undefined
		this.traceSink({ ...this.base(session), type: 'query-received', nonce: inboundNonce ?? '', depth: 1, round: 0 })

		if (!(this.hooks.acceptsQuery?.(query) ?? true)) {
			// Proposal policy: we decline this method/contract, so we do not join the search. Answer with no
			// plans and no reentrance — never throw (the originator's own `enter` runs here too, and the
			// originator never throws for "not found"); the upstream node then prunes us `no-reentrance`.
			// `acceptsQuery` can only gate here: `reenter` has no access to the full query (only the stored
			// context), and a refused node never built one.
			return { stats: { earliest: 0, latest: 0, gross: 0, outstanding: 0 } }
		}

		const context = await this.createContext(plan, query, inLinkId, inboundNonce)
		await this.store.saveContext(context, pathToHere)

		const reentrance = context.candidates.length ? { sessionCode: session, path: pathToHere } : undefined
		return this.makeResponse(context, pathToHere, start, reentrance)
	}

	/** Build the durable context for a first visit: find self, enumerate/negotiate candidates, build match plans. */
	private async createContext(
		plan: Plan<TTerms, TPayload>,
		query: UniQuery<TTerms>,
		inLinkId: string | undefined,
		inboundNonce: string | undefined,
	): Promise<StoredContext<TTerms, TPayload>> {
		const session = query.sessionCode
		const findResult = await this.findAddress(query, inLinkId)

		const nonceToLinkId: Record<string, string> = {}
		if (inLinkId && inboundNonce) {
			nonceToLinkId[inboundNonce] = inLinkId
		}
		const inboundLink = plan.path.length ? plan.path[plan.path.length - 1] : undefined

		const candidates: StoredCandidate<TTerms, TPayload>[] = []
		for (const link of findResult.candidates ?? []) {
			const nonce = makeNonce(session, link.id, this.hasher)
			nonceToLinkId[nonce] = link.id
			const intents = this.negotiateLinkIntents(link.intents, inboundLink, query)
			if (Object.keys(intents).length === 0) {
				continue // no eligible intents on this candidate
			}
			if (plan.path.some((pathLink) => pathLink.nonce === nonce)) {
				// FIX: a candidate already on the path is a cycle -- remove it (ChipNet only reported it).
				this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce, reason: 'cycle' })
				continue
			}
			candidates.push({ linkId: link.id, nonce, depth: 0, intents })
		}
		candidates.sort((a, b) => (a.nonce < b.nonce ? -1 : a.nonce > b.nonce ? 1 : 0))

		for (const peer of findResult.peerMatch ?? []) {
			nonceToLinkId[makeNonce(session, peer.link.id, this.hasher)] = peer.link.id
		}

		const plans = this.buildMatchPlans(findResult, plan, inboundLink, inboundNonce, query)
		return {
			query,
			plan,
			self: findResult.self,
			candidates,
			nonceToLinkId,
			// Only set `plans` when non-empty: an explicit `plans: undefined` key is dropped by
			// `JSON.stringify` but *rejected* by DAG-CBOR `canonicalEncode`, which would break a
			// SQL-backed store. Everything written here must round-trip through both.
			...(plans.length ? { plans } : {}),
			depth: 1,
			complete: candidates.length === 0,
		}
	}

	/** Build concluding plans for a self-match (this node is the target) and any peer-matches (a neighbour is). */
	private buildMatchPlans(
		findResult: FindResult<TTerms, TPayload>,
		plan: Plan<TTerms, TPayload>,
		inboundLink: Link<TTerms> | undefined,
		inboundNonce: string | undefined,
		query: UniQuery<TTerms>,
	): Plan<TTerms, TPayload>[] {
		const session = query.sessionCode
		const raw: Plan<TTerms, TPayload>[] = []
		if (findResult.selfIsMatch && inboundNonce !== undefined) {
			// Part A — a self-match concludes a route only when this node was REACHED over an inbound link
			// (`inboundNonce !== undefined`, i.e. a non-empty path). The ORIGINATOR's own entrance has an
			// empty path; an empty-path self-match is always degenerate — a zero-hop plan that carries no
			// edges and moves no value. Were it emitted, the default `planSatisfies` treats it as satisfying
			// "vacuously", so the originator loop would conclude at round 0 and a circular (clearing) lift —
			// or a self-pay (`payment` whose payee is our own key) — would never fan out. Suppressing it lets
			// the search fan out; the loop closes on a later hop: when the search re-enters the originator
			// over an inbound tally (this branch, with a non-empty path), or, if hosts report `peerMatch`, at
			// the last intermediate node over a different tally than the first hop.
			// Omit `payload` when the host supplied none: a bare `payload: undefined` key is not
			// DAG-CBOR encodable (see createContext's note), and most nodes carry no payload.
			raw.push({ path: [...plan.path], members: [], ...(findResult.payload !== undefined ? { payload: findResult.payload } : {}) })
		}
		for (const peer of findResult.peerMatch ?? []) {
			const nonce = makeNonce(session, peer.link.id, this.hasher)
			if (plan.path.some((pathLink) => pathLink.nonce === nonce)) {
				// Part B — a peer reached over a link already on the path is a cycle; drop it, mirroring the
				// candidate prune in `createContext`. In a circular lift the first intermediate reaches the
				// target (the originator) back over the SAME tally it arrived on, so without this check a
				// net-zero same-tally bounce `[O→M, O→M]` would masquerade as a 2-hop loop — and
				// `defaultScorePlan` (shorter path wins) would even prefer it over the real longer loop. A
				// genuine 2-hop loop over two DISTINCT tallies survives: distinct link ids → distinct nonces
				// → not on the path.
				this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce, reason: 'cycle' })
				continue
			}
			const intents = this.negotiateLinkIntents(peer.link.intents, inboundLink, query)
			if (Object.keys(intents).length === 0) {
				continue // can't reach the peer with any eligible intent
			}
			const peerPlan: Plan<TTerms, TPayload> = {
				path: [...plan.path, { nonce, intents }],
				members: [],
				...(findResult.payload !== undefined ? { payload: findResult.payload } : {}),
			}
			raw.push(prependMatch(peerPlan, peer.match)) // the target becomes a member first
		}

		const result: Plan<TTerms, TPayload>[] = []
		for (const candidatePlan of raw) {
			if (!this.hooks.planSatisfies(query, candidatePlan)) {
				continue
			}
			const returned = this.returnPlan(candidatePlan, findResult.self, inboundNonce)
			if (!returned) {
				continue
			}
			result.push(returned)
			// A node reached over an inbound link traces `plan-returned` (it is sending the plan back upstream).
			// The ORIGINATOR's own local participant has no inbound link (`inboundNonce === undefined`) — it does
			// NOT trace here, because the originator loop emits exactly one `plan-found` per returned plan
			// (see `originator.ts`). Tracing a `plan-found` here too would double-count "paths found".
			if (inboundNonce) {
				this.traceSink({ ...this.base(session), type: 'plan-returned', nonce: inboundNonce })
			}
		}
		return result
	}

	/* ── subsequent visit: search one level deeper ──────────────────────────────────── */

	private async reenter(
		reentrance: Reentrance,
		budgetMs: number,
		inLinkId?: string,
	): Promise<QueryResponse<TTerms, TPayload>> {
		const start = this.clock.now()
		const session = reentrance.sessionCode

		this.validateTicket(reentrance, start)

		const context = await this.store.getContext(session, reentrance.path)
		if (!context || context.complete || context.candidates.length === 0) {
			throw new Error('Query already complete for this session') // discloses no link ids
		}
		this.validateQueryState(reentrance, context, inLinkId)

		const inboundNonce = inLinkId ? makeNonce(session, inLinkId, this.hasher) : undefined
		this.traceSink({ ...this.base(session), type: 'query-received', nonce: inboundNonce ?? '', depth: context.depth, round: context.depth })
		this.traceSink({ ...this.base(session), type: 'round-started', round: context.depth, budgetMs })

		const errored = new Set<string>()

		// Reconcile prior-round in-flight completions into durable state (and fold late answers).
		this.harvest(context, reentrance.path, errored)
		this.foldPlans(context, inboundNonce)
		if (this.anySatisfies(context)) {
			return await this.concludeSatisfied(context, reentrance.path, start)
		}

		// Enforce the per-search depth ceiling before going any deeper.
		if (context.depth >= context.query.maxDepth) {
			return await this.concludeMaxDepth(context, reentrance.path, start)
		}

		// Issue the next batch and wait up to the real remaining budget.
		const requests = this.issueBatch(context, reentrance.path, budgetMs, start, errored)
		await budgetedStep(this.clock, Math.max(0, budgetMs - (this.clock.now() - start)), requests)
		if (Object.values(requests).some((pending) => !pending.isComplete)) {
			this.traceSink({ ...this.base(session), type: 'round-budget-expired', round: context.depth })
		}

		// Harvest this round's completions, fold, check satisfaction, prune, and advance.
		this.harvest(context, reentrance.path, errored)
		this.foldPlans(context, inboundNonce)
		if (this.anySatisfies(context)) {
			return await this.concludeSatisfied(context, reentrance.path, start)
		}
		this.pruneCandidates(context, errored)
		context.depth += 1
		context.complete = context.candidates.length === 0
		await this.store.saveContext(context, reentrance.path)

		const reentranceOut = context.candidates.length ? reentrance : undefined
		return this.makeResponse(context, reentrance.path, start, reentranceOut)
	}

	/**
	 * Move any completed in-flight sub-request into its candidate's durable `lastResponse`, clearing
	 * it from the in-flight table. An answer that completed a round after it was issued
	 * (`candidate.depth < context.depth`) is a late answer and is traced as folded. Errors are
	 * recorded in `errored` for pruning rather than stored.
	 */
	private harvest(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		errored: Set<string>,
	): void {
		const session = context.query.sessionCode
		for (const candidate of context.candidates) {
			const key = this.inFlightKey(session, path, candidate.linkId)
			const pending = this.inFlight.get(key)
			if (!pending || !pending.isComplete) {
				continue
			}
			this.inFlight.delete(key)
			if (pending.isError) {
				errored.add(candidate.linkId)
				continue
			}
			if (pending.response) {
				candidate.lastResponse = pending.response
				if (candidate.depth < context.depth) {
					this.traceSink({ ...this.base(session), type: 'late-answer-folded', nonce: candidate.nonce, round: context.depth })
				}
			}
		}
	}

	/** Issue entrance/reentrance sub-requests for candidates that need one; return the wait set for this round. */
	private issueBatch(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		budgetMs: number,
		start: number,
		errored: Set<string>,
	): Record<string, Pending<QueryResponse<TTerms, TPayload>>> {
		const session = context.query.sessionCode
		const requests: Record<string, Pending<QueryResponse<TTerms, TPayload>>> = {}
		for (const candidate of context.candidates) {
			if (errored.has(candidate.linkId)) {
				continue // errored in this cycle's prior harvest; pruned `failed` below -- never re-issue
			}
			const key = this.inFlightKey(session, path, candidate.linkId)
			const existing = this.inFlight.get(key)
			if (existing && !existing.isComplete) {
				requests[candidate.linkId] = existing // a sleeping candidate: wait on its existing request
				continue
			}
			const remaining = Math.max(0, budgetMs - (this.clock.now() - start))
			let request: QueryRequest<TTerms, TPayload> | undefined
			if (!candidate.lastResponse) {
				// Never tried (or lost to a restart): fresh entrance with this hop's link appended.
				const subPlan = appendPath(context.plan, { nonce: candidate.nonce, intents: candidate.intents })
				request = { entrance: { plan: subPlan, query: context.query }, budgetMs: remaining }
			} else if (candidate.lastResponse.reentrance) {
				request = { reentrance: candidate.lastResponse.reentrance, budgetMs: remaining }
			}
			if (!request) {
				continue // completed with no reentrance -- nothing to send; pruned after this round
			}
			const pending = new Pending(this.queryPeer(request, candidate.linkId), this.clock)
			this.inFlight.set(key, pending)
			requests[candidate.linkId] = pending
			candidate.depth = context.depth
			this.traceSink({ ...this.base(session), type: 'query-sent', nonce: candidate.nonce, depth: context.depth, round: context.depth })
		}
		return requests
	}

	/** Fold every candidate's last-response plans into the node's accumulated set (deduped by path). */
	private foldPlans(context: StoredContext<TTerms, TPayload>, inboundNonce: string | undefined): void {
		const session = context.query.sessionCode
		const plans = context.plans ? [...context.plans] : []
		const seen = new Set(plans.map(planKey))
		for (const candidate of context.candidates) {
			for (const raw of candidate.lastResponse?.plans ?? []) {
				const returned = this.returnPlan(raw, context.self, inboundNonce)
				if (!returned) {
					continue
				}
				const key = planKey(returned)
				if (seen.has(key)) {
					continue
				}
				seen.add(key)
				plans.push(returned)
				// As in `buildMatchPlans`: a node with an inbound link traces `plan-returned`; the originator's own
				// local participant (`inboundNonce === undefined`) traces nothing, so the only `plan-found` events
				// are the originator loop's one-per-returned-plan (see `originator.ts`). No double-count.
				if (inboundNonce) {
					this.traceSink({ ...this.base(session), type: 'plan-returned', nonce: inboundNonce })
				}
			}
		}
		if (plans.length) {
			context.plans = plans
		} else {
			// Never leave an explicit `plans: undefined` key — it is not DAG-CBOR encodable.
			delete context.plans
		}
	}

	/**
	 * The return-path transform for one plan: vet/extend it (`negotiatePlan`), amend this node's
	 * in-edge (`annotateReturn`), then prepend this node as a member. Either hook may drop the plan.
	 */
	private returnPlan(raw: Plan<TTerms, TPayload>, self: Match, inboundNonce: string | undefined): Plan<TTerms, TPayload> | undefined {
		const negotiated = this.hooks.negotiatePlan ? this.hooks.negotiatePlan(raw) : raw
		if (!negotiated) {
			return undefined
		}
		const annotated = this.hooks.annotateReturn ? this.hooks.annotateReturn({ plan: negotiated, self, inboundNonce }) : negotiated
		if (!annotated) {
			return undefined
		}
		return prependMatch(annotated, self)
	}

	/** Drop candidates showing no promise: errored → `failed`; completed without a reentrance → `no-reentrance`. */
	private pruneCandidates(context: StoredContext<TTerms, TPayload>, errored: Set<string>): void {
		const session = context.query.sessionCode
		const survivors: StoredCandidate<TTerms, TPayload>[] = []
		for (const candidate of context.candidates) {
			if (errored.has(candidate.linkId)) {
				this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce: candidate.nonce, reason: 'failed' })
				continue
			}
			if (candidate.lastResponse && !candidate.lastResponse.reentrance) {
				this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce: candidate.nonce, reason: 'no-reentrance' })
				continue
			}
			survivors.push(candidate) // has a reentrance, or is still outstanding (sleeping)
		}
		context.candidates = survivors
	}

	/* ── conclusion paths ───────────────────────────────────────────────────────────── */

	/** Conclude because a plan satisfies the query. Any still-outstanding candidate is abandoned as `timed-out`. */
	private async concludeSatisfied(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		start: number,
	): Promise<QueryResponse<TTerms, TPayload>> {
		const session = context.query.sessionCode
		for (const candidate of context.candidates) {
			if (this.isOutstanding(session, path, candidate.linkId)) {
				this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce: candidate.nonce, reason: 'timed-out' })
			}
		}
		return await this.finishConclude(context, path, start)
	}

	/** Conclude because the per-search depth ceiling is reached. Remaining candidates are pruned `max-depth`. */
	private async concludeMaxDepth(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		start: number,
	): Promise<QueryResponse<TTerms, TPayload>> {
		const session = context.query.sessionCode
		for (const candidate of context.candidates) {
			this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce: candidate.nonce, reason: 'max-depth' })
		}
		return await this.finishConclude(context, path, start)
	}

	/** Mark the context complete, drop its in-flight requests and candidates, persist, and answer with no reentrance. */
	private async finishConclude(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		start: number,
	): Promise<QueryResponse<TTerms, TPayload>> {
		const session = context.query.sessionCode
		for (const candidate of context.candidates) {
			this.inFlight.delete(this.inFlightKey(session, path, candidate.linkId))
		}
		context.candidates = []
		context.complete = true
		await this.store.saveContext(context, path)
		return this.makeResponse(context, path, start, undefined)
	}

	/* ── validation ─────────────────────────────────────────────────────────────────── */

	private buildQueryRules(): RuleEngine<QueryRuleTest<TTerms, TPayload>> {
		type Test = QueryRuleTest<TTerms, TPayload>
		return new RuleEngine<Test>([
			new Rule<Test>('SessionCode', (_plan, query) =>
				Promise.resolve({
					passed: this.sessionCodes.isValid(query.sessionCode, this.clock.now()),
					message: 'Invalid or expired session code',
				}),
			),
			new Rule<Test>('SessionLongevity', (_plan, query) => {
				const now = this.clock.now()
				const ok =
					this.sessionCodes.isValid(query.sessionCode, now) &&
					this.sessionCodes.expiresAt(query.sessionCode) >= now + this.options.minSessionMs
				return Promise.resolve({ passed: ok, message: 'Session code too short-lived to accept' })
			}),
			// Refuse a query whose proposed consensus method we cannot honour (reserved weighting,
			// out-of-range threshold) before this node ever promises — the discovery-time mirror of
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
					const nonce = makeNonce(query.sessionCode, inLinkId as string, this.hasher)
					return Promise.resolve({
						passed: plan.path.length > 0 && plan.path[plan.path.length - 1].nonce === nonce,
						message: 'Inbound link does not match the plan', // discloses no link id
					})
				},
				{ dependencies: ['NonEmptyPlan'], condition: (_plan, _query, inLinkId) => Boolean(inLinkId) },
			),
		])
	}

	/** Reject an expired (or malformed) reentrance ticket, tracing the `expired` prune. */
	private validateTicket(reentrance: Reentrance, now: number): void {
		if (!this.sessionCodes.isValid(reentrance.sessionCode, now)) {
			this.traceSink({
				...this.base(reentrance.sessionCode),
				type: 'candidate-pruned',
				nonce: reentrance.path[reentrance.path.length - 1] ?? '',
				reason: 'expired',
			})
			throw new Error('Query session expired')
		}
	}

	/** Re-validate that a reentrance ticket matches its stored context: same session, inbound nonce vs plan tail. */
	private validateQueryState(reentrance: Reentrance, context: StoredContext<TTerms, TPayload>, inLinkId?: string): void {
		if (context.query.sessionCode !== reentrance.sessionCode) {
			throw new Error('Session code mismatch between reentrance and stored context')
		}
		if (inLinkId) {
			const nonce = makeNonce(context.query.sessionCode, inLinkId, this.hasher)
			if (!context.plan.path.length || context.plan.path[context.plan.path.length - 1].nonce !== nonce) {
				throw new Error('Inbound link does not match the plan') // discloses no link id
			}
		} else if (context.plan.path.length) {
			throw new Error('An inbound link is required for a non-empty plan')
		}
	}

	/* ── intent / plan helpers ──────────────────────────────────────────────────────── */

	/** Negotiate one link's terms per intent code against the hop (inbound terms from the path tail). */
	private negotiateLinkIntents(
		linkIntents: Record<string, TTerms>,
		inboundLink: Link<TTerms> | undefined,
		query: UniQuery<TTerms>,
	): Record<string, TTerms> {
		const out: Record<string, TTerms> = {}
		for (const code of Object.keys(linkIntents).sort()) {
			const negotiated = this.hooks.negotiateIntent({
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

	private anySatisfies(context: StoredContext<TTerms, TPayload>): boolean {
		return (context.plans ?? []).some((plan) => this.hooks.planSatisfies(context.query, plan))
	}

	/* ── small helpers ──────────────────────────────────────────────────────────────── */

	private makeResponse(
		context: StoredContext<TTerms, TPayload>,
		path: string[],
		start: number,
		reentrance: Reentrance | undefined,
	): QueryResponse<TTerms, TPayload> {
		const gross = this.clock.now() - start
		let outstanding = 0
		for (const candidate of context.candidates) {
			if (this.isOutstanding(context.query.sessionCode, path, candidate.linkId)) {
				outstanding++
			}
		}
		// Omit absent `plans`/`reentrance` rather than emitting `undefined` keys: a response is sent
		// over the wire (DAG-CBOR) and may be stored as a candidate's `lastResponse`, both of which
		// reject `undefined`-valued keys.
		return {
			...(context.plans?.length ? { plans: context.plans } : {}),
			...(reentrance ? { reentrance } : {}),
			stats: { earliest: gross, latest: gross, gross, outstanding },
		}
	}

	private isOutstanding(session: string, path: string[], linkId: string): boolean {
		const pending = this.inFlight.get(this.inFlightKey(session, path, linkId))
		return Boolean(pending) && !pending!.isComplete
	}

	private inFlightKey(session: string, path: string[], linkId: string): string {
		return `${contextKey(session, path)}\u0000${linkId}`
	}

	private base(sessionCode: string): TraceBase {
		return { time: this.clock.now(), nodeId: this.nodeId, sessionCode }
	}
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
function planKey<TTerms, TPayload>(plan: Plan<TTerms, TPayload>): string {
	// NOTE: identity is the path alone. If two plans ever share a path but differ in members or
	// payload (e.g. a downstream node renegotiates voters between rounds), dedupe keeps the first.
	// Fine for single-denomination v1; revisit if return-path annotation makes members path-dependent.
	return plan.path.map((link) => link.nonce).join('\u0000')
}
