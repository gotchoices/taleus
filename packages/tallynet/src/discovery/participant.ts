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
import type { RuleEngine } from '../rule.js'
import { Pending, budgetedStep } from '../sequencing.js'
import { expiresAt, isExpired, isValid } from '../session-code.js'
import { noopTraceSink, safeTraceSink, type TraceBase, type TraceSink } from '../trace.js'
import type { DiscoveryHooks } from './hooks.js'
import { contextKey, type ParticipantStore, type StoredCandidate, type StoredContext } from './store.js'
import { matchPlans, planKey, queryRules, returnPlan, routeCandidates, type QueryRuleTest, type RuleTrace } from './rules.js'
import {
	appendPath,
	type FindAddressFunc,
	type Plan,
	type QueryPeerFunc,
	type QueryRequest,
	type QueryResponse,
	type Reentrance,
	type UniQuery,
} from './types.js'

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
		this.queryRules = queryRules<TTerms, TPayload>({
			now: () => this.clock.now(),
			minSessionMs: this.options.minSessionMs,
			sessionCodes: this.sessionCodes,
			hasher: this.hasher,
		})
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
		const trace = this.ruleTrace(session)
		const candidates: StoredCandidate<TTerms, TPayload>[] = []
		for (const link of findResult.candidates ?? []) {
			nonceToLinkId[makeNonce(session, link.id, this.hasher)] = link.id
		}
		for (const candidate of routeCandidates(this.hooks, this.hasher, findResult, plan, query, trace)) {
			candidates.push({ ...candidate, depth: 0 })
		}

		for (const peer of findResult.peerMatch ?? []) {
			nonceToLinkId[makeNonce(session, peer.link.id, this.hasher)] = peer.link.id
		}

		const plans = matchPlans(this.hooks, this.hasher, findResult, plan, inboundNonce, query, trace)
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
				const returned = returnPlan(this.hooks, raw, context.self, inboundNonce)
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

	/** The rules' reports for one session, as this node's trace events. */
	private ruleTrace(session: string): RuleTrace {
		return {
			pruned: (nonce, reason) => this.traceSink({ ...this.base(session), type: 'candidate-pruned', nonce, reason }),
			returned: (nonce) => this.traceSink({ ...this.base(session), type: 'plan-returned', nonce }),
		}
	}

	private base(sessionCode: string): TraceBase {
		return { time: this.clock.now(), nodeId: this.nodeId, sessionCode }
	}
}
