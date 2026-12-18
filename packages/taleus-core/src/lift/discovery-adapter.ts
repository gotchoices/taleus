/**
 * The real {@link DiscoveryEngine} (src/lift/agent.ts): a thin adapter over TallyNet's
 * {@link DiscoveryNode}. It replaces the scripted route-finder double with a live unidirectional
 * search, while Taleus keeps deciding the routing policy — the engine finds *paths*, Taleus
 * *costs/prunes/selects* them. The adapter:
 *
 *   1. maps a Taleus {@link LiftQuery} onto a TallyNet {@link Target} + `intents` + depth option,
 *   2. runs `node.discover(...)`, routing Taleus's per-hop accept/reject through TallyNet's
 *      {@link DiscoveryHooks.negotiateIntent} (decode the `L` wire terms → a `RouteMathEdge`, call
 *      the Taleus `negotiateIntent`),
 *   3. converts each returned {@link Plan}'s `path` into {@link CandidateEdge}s and runs the Taleus
 *      backward accumulation (`callbacks.negotiatePlan`) **originator-side**, and
 *   4. returns the `CandidateRoute[]` the agent then selects over (empty = `found: false`, never a
 *      throw for "not found").
 *
 * The `DiscoveryEngine` port interface is UNCHANGED, so the scripted `ScriptedDiscoveryEngine` double
 * still satisfies it and `agent.test.ts` stays green.
 *
 * ── Three constraints this adapter embodies (do not "simplify" away) ──────────────────────────────
 *
 * WRINKLE 1 — TallyNet mints the session code; `LiftQuery.sessionCode` is unused on the wire.
 *   `UniOriginator.discover` always mints its own session code (originator.ts); there is no way to
 *   pass `LiftQuery.sessionCode` in, and EVERY path nonce is salted by the minted code. So the
 *   owned-linkId lookup uses `result.sessionCode`, and the real wire code is exposed on the stash
 *   (below). `LiftQuery.sessionCode` stays a pure correlation id. NOTE: `agent.ts` builds
 *   `LiftPlan.sessionCode` from `query.sessionCode` (the unused one) — reconciling that to the real
 *   minted code is the consensus slice's (`tallynet-bind-engines`) hand-off item, since that slice
 *   keys its nonce agreement off the real code.
 *
 * WRINKLE 2 — the retained TallyNet `Plan` is the cross-adapter hand-off.
 *   The consensus slice CANNOT rebuild a transaction record from Taleus's `LiftPlan` (the originator
 *   only knows its OWN edges' linkIds; all others are anonymized nonces). It needs TallyNet's
 *   `Plan.members` (the already-folded membership). So this adapter RETAINS each returned `Plan`
 *   (paired with the `CandidateRoute` it produced), plus the reconstructed `UniQuery` and the real
 *   session code, keyed by `liftId` ({@link tallynetPlanFor}). Nothing reads it yet; it exists for
 *   the consensus slice to `proceed` with.
 *
 * WRINKLE 3 — the conversion quote is resolved originator-side, never from the plan's link terms.
 *   A decoded link's terms carry denom/divisor/capacity but never a quote (the quote is the
 *   originator's private portfolio data; principle: the quote never leaves the node). So at a real
 *   cross-denomination boundary the adapter resolves the quote itself, via an injected
 *   {@link TermSource} ({@link TallynetDiscoveryAdapterDeps.quotes}), and attaches it to the upstream
 *   edge's `convertQuote`. Same-denomination boundaries need none (`undefined` → the accumulator uses
 *   1:1). With no resolver a real denomination change prunes (`null` → `missing-quote`).
 */

import {
	catalogResolver,
	DEFAULT_CONSENSUS_METHOD,
	DiscoveryNode,
	defaultHooks,
	defaultOriginatorOptions,
	nobleHasher,
	signedParameterValues,
	type Clock,
	type ConsensusMethod,
	type ParamValue,
	type RuleSetResolver,
	type DiscoveryHooks,
	type FindAddressFunc,
	type Hasher,
	type OriginatorOptions,
	type ParticipantOptions,
	type ParticipantStore,
	type Plan,
	type QueryPeerFunc,
	type RandomSource,
	type ScorePlan,
	type SessionCodeValidators,
	type Target,
	type TraceSink,
	type UniQuery,
} from 'tallynet'

import type { DiscoveryEngine } from './agent.js'
import type { CandidateEdge, CandidateRoute, LiftQuery, NegotiateCallbacks } from './discovery.js'
import { decodeToMathEdge, encodeQueryTerms, type WireTerms } from './lift-wire-terms.js'
import { resolveBoundaryQuote, type RateQuote, type TermSource } from './terms.js'

/**
 * Everything the adapter is constructed with. It builds its OWN {@link DiscoveryNode} (so it controls
 * the hooks that route Taleus policy), so the deps are a `DiscoveryNode`'s minus `hooks` (the adapter
 * supplies them) plus the Taleus-side bits: the originator's own party key, an optional quote
 * resolver (WRINKLE 3), and the consensus method the search runs under.
 *
 * Same DI pattern as {@link TermSource}: in production `store` is a Quereus-backed participant store,
 * `findAddress` is backed by the Taleus tally graph, `queryPeer` comes from the `/tallynet/1.0.0`
 * transport, `clock`/`random`/`hasher` are the real ports; in tests they are in-memory doubles.
 */
export interface TallynetDiscoveryAdapterDeps<TPayload> {
	/** This node's id (trace label). */
	nodeId: string
	/** The participant store the built node writes to AND the adapter reads `getNonceToLinkMap` from — one object. */
	store: ParticipantStore<WireTerms, TPayload>
	clock: Clock
	random: RandomSource
	/** sha256 for edge nonces. Default: `nobleHasher`. */
	hasher?: Hasher
	findAddress: FindAddressFunc<WireTerms, TPayload>
	queryPeer: QueryPeerFunc<WireTerms, TPayload>
	/** This node's own party key — the search target of a `circular` (clearing) lift (originator = payee → `selfIsMatch`). */
	selfKey: string
	/**
	 * Originator-side exchange-rate resolver for cross-denomination boundaries (WRINKLE 3). Omit for
	 * single-denomination routes — same-denomination boundaries never resolve a quote, and a real
	 * denomination change with no resolver prunes the route.
	 */
	quotes?: TermSource
	/**
	 * Originator plan scorer. Default: TallyNet's `defaultScorePlan` (fewer voters, then shorter path).
	 * NOTE: the final cheapest-source-cost choice still happens in Taleus's `selectRoute` over the
	 * returned candidates — this only ranks what the bounded search returns. A node's voter policy passes
	 * its `scorePlan` here (a refused set scores `-Infinity`, dropping that route).
	 */
	scorePlan?: ScorePlan<WireTerms, TPayload>
	/**
	 * Discovery-time proposal gate (host policy): refuse a search whose `method`/`ruleSet`/`ruleSetValues`
	 * this node will not honour, up front, rather than relay one it will later decline at promise time. `false` ⇒
	 * this node answers no-plans/no-reentrance. A node's voter policy passes its `acceptsQuery` here.
	 * Default (omitted): accept every query ({@link defaultHooks}).
	 */
	acceptsQuery?: (query: UniQuery<WireTerms>) => boolean
	/**
	 * Return-trip voter-set hook: fold in the `V`-only voters this node nominates, or return `undefined`
	 * to drop a plan whose partial voter set it refuses (a thin or stacked set). A node's voter policy
	 * passes its `negotiatePlan` here. Default (omitted): identity — accept every plan unchanged.
	 */
	negotiatePlan?: (plan: Plan<WireTerms, TPayload>) => Plan<WireTerms, TPayload> | undefined
	/**
	 * Tuning merged over TallyNet's originator/participant defaults. If it carries a non-default
	 * `method`, `maxDepth`, `ruleSet` or `ruleSetValues`, pass it so the stashed {@link UniQuery}
	 * mirrors the node's effective query. `ruleSetValues` may be the host's FULL value map — the
	 * adapter strips `node`-scoped and undeclared entries (tallynet's `signedParameterValues`) before
	 * they reach the wire query, so a node's local knobs never leak into a search or a signed record.
	 */
	options?: Partial<OriginatorOptions & ParticipantOptions>
	/**
	 * How the adapter resolves `options.ruleSet` to its document, needed only to scope-filter
	 * `options.ruleSetValues`. Default: tallynet's bundled `catalogResolver`. An UNRESOLVABLE CID
	 * passes the values through unfiltered — a proposer naming a rule set it cannot itself resolve is
	 * a configuration error every downstream acceptor refuses anyway (unknown CID ⇒ no plans).
	 */
	ruleSetResolver?: RuleSetResolver
	trace?: TraceSink
	sessionCodes?: SessionCodeValidators
}

/**
 * The retained TallyNet hand-off for one lift (WRINKLE 2). Holds the real minted session code, the
 * reconstructed query, and every returned {@link CandidateRoute} paired with the TallyNet {@link Plan}
 * it was built from (same order the adapter returned them). The consensus slice looks up the chosen
 * plan — either by {@link TallynetDiscoveryAdapter.tallynetPlanForSelected} (reference-identical to the
 * `CandidateRoute` the agent's `selectRoute` returned) or by matching path nonces to the `LiftPlan`.
 */
export interface StashedDiscovery<TPayload> {
	/** The session code TallyNet MINTED (not `LiftQuery.sessionCode`) — salts every path nonce (WRINKLE 1). */
	sessionCode: string
	/** The `UniQuery` the node effectively ran, reconstructed for the consensus slice's record mint. */
	query: UniQuery<WireTerms>
	/** Each returned `CandidateRoute` paired with its source TallyNet `Plan`. */
	candidates: Array<{ candidate: CandidateRoute; plan: Plan<WireTerms, TPayload> }>
}

/**
 * A `DiscoveryEngine` over a TallyNet {@link DiscoveryNode}. Construct one per originator node; call
 * `discover` per lift. `TPayload` is the plan payload TallyNet carries end to end (unused by discovery
 * itself — the consensus slice pins it).
 */
export class TallynetDiscoveryAdapter<TPayload = unknown> implements DiscoveryEngine {
	private readonly node: DiscoveryNode<WireTerms, TPayload>
	private readonly store: ParticipantStore<WireTerms, TPayload>
	private readonly selfKey: string
	private readonly quotes?: TermSource
	private readonly method: ConsensusMethod
	/** The lift rule set's CID this originator proposes (stamped onto every query it mints). */
	private readonly ruleSet: string
	/** The proposer's lift/hop-scoped values for {@link ruleSet}, already scope-filtered for the wire. */
	private readonly ruleSetValues: Record<string, ParamValue | ParamValue[]>
	private readonly optionsMaxDepth?: number
	private readonly stash = new Map<string, StashedDiscovery<TPayload>>()
	/**
	 * The current call's negotiate callbacks, read by the `negotiateIntent` hook. Set per `discover`.
	 * `makeNegotiateCallbacks()` returns stateless, behaviourally-identical callbacks (the Taleus
	 * `negotiateIntent` reads only the edge), so concurrent lifts on one adapter cannot corrupt each
	 * other through this field.
	 */
	private activeCallbacks: NegotiateCallbacks | undefined

	constructor(deps: TallynetDiscoveryAdapterDeps<TPayload>) {
		this.store = deps.store
		this.selfKey = deps.selfKey
		this.quotes = deps.quotes
		this.method = deps.options?.method ?? DEFAULT_CONSENSUS_METHOD
		this.ruleSet = deps.options?.ruleSet ?? defaultOriginatorOptions.ruleSet
		// Strip node-scoped and undeclared entries BEFORE the values become originator options — this is
		// the one seam where a host's full value map enters the wire path (query stamp + record core).
		const hostValues = deps.options?.ruleSetValues ?? defaultOriginatorOptions.ruleSetValues
		const ruleSetDoc = (deps.ruleSetResolver ?? catalogResolver()).resolve(this.ruleSet)
		this.ruleSetValues = ruleSetDoc ? signedParameterValues(ruleSetDoc, hostValues) : hostValues
		this.optionsMaxDepth = deps.options?.maxDepth
		const hooks: DiscoveryHooks<WireTerms, TPayload> = {
			...defaultHooks<WireTerms, TPayload>(),
			negotiateIntent: (ctx) => this.negotiateIntent(ctx),
			...(deps.acceptsQuery ? { acceptsQuery: deps.acceptsQuery } : {}),
			...(deps.negotiatePlan ? { negotiatePlan: deps.negotiatePlan } : {}),
		}
		this.node = new DiscoveryNode<WireTerms, TPayload>({
			nodeId: deps.nodeId,
			store: deps.store,
			clock: deps.clock,
			random: deps.random,
			hasher: deps.hasher ?? nobleHasher,
			findAddress: deps.findAddress,
			hooks,
			queryPeer: deps.queryPeer,
			...(deps.scorePlan ? { scorePlan: deps.scorePlan } : {}),
			// Always pass options: the sanitized rule-set pair must override whatever the host put in
			// `deps.options.ruleSetValues` (the unfiltered map must never reach the node's originator).
			options: { ...deps.options, ruleSet: this.ruleSet, ruleSetValues: this.ruleSetValues },
			...(deps.trace ? { trace: deps.trace } : {}),
			...(deps.sessionCodes ? { sessionCodes: deps.sessionCodes } : {}),
		})
	}

	/**
	 * Run one unidirectional search for `query`. Returns every candidate the bounded search assembled,
	 * each costed by the Taleus accumulator (viable or pruned). An empty result is normal (the agent
	 * then returns `found: false`), never a throw.
	 */
	async discover(query: LiftQuery, callbacks: NegotiateCallbacks): Promise<CandidateRoute[]> {
		const target = this.targetFor(query)
		const intents: Record<string, WireTerms> = { L: encodeQueryTerms(query.payeeDenom, query.payeeDivisor, query.amount) }
		const options = query.maxDepth !== undefined ? { maxDepth: query.maxDepth } : undefined

		this.activeCallbacks = callbacks
		const result = options ? await this.node.discover(target, intents, options) : await this.node.discover(target, intents)

		// Only the originator holds its own session's nonce→linkId map, keyed by the MINTED code (WRINKLE 1).
		const owned = await this.store.getNonceToLinkMap(result.sessionCode)
		const uniQuery = this.reconstructUniQuery(target, intents, result.sessionCode, query.maxDepth)

		// Drop any empty-path plan before costing it. `negotiatePlan` → `accumulateRoute` throws on an empty
		// route, so passing one through would break the port's "never throw for not-found" contract. TallyNet
		// no longer emits an empty-path plan — a `circular` lift (target = `selfKey`) now fans out and closes a
		// real loop via a peer-match at the last intermediate node, and a self-pay (`payment` whose `payeeKey`
		// is our own key) fans out and finds nothing. So this filter is DEFENCE IN DEPTH: it guarantees the
		// adapter can never throw on a degenerate self-match, whatever a future `findAddress` returns. A
		// circular lift now routes to a costed loop; an acyclic graph (no tally back to us) still yields `[]`.
		const paired = result.plans
			.filter((plan) => plan.path.length > 0)
			.map((plan) => {
				const edges = this.planToCandidateEdges(plan, owned, query.date)
				return { candidate: callbacks.negotiatePlan(edges, query), plan }
			})
		this.stash.set(query.liftId, { sessionCode: result.sessionCode, query: uniQuery, candidates: paired })
		return paired.map((entry) => entry.candidate)
	}

	/** The retained TallyNet hand-off for `liftId` (WRINKLE 2), or `undefined` if no discovery ran for it. */
	tallynetPlanFor(liftId: string): StashedDiscovery<TPayload> | undefined {
		return this.stash.get(liftId)
	}

	/** The TallyNet `Plan` behind the `CandidateRoute` the agent's `selectRoute` chose (reference-identical). */
	tallynetPlanForSelected(liftId: string, chosen: CandidateRoute): Plan<WireTerms, TPayload> | undefined {
		return this.stash.get(liftId)?.candidates.find((entry) => entry.candidate === chosen)?.plan
	}

	/** Map a Taleus query onto the search target: the payee's key for a payment, this node's own key for a circular lift. */
	private targetFor(query: LiftQuery): Target {
		if (query.kind === 'circular') {
			return { address: { key: this.selfKey } }
		}
		if (query.payeeKey === undefined) {
			throw new Error(`TallynetDiscoveryAdapter: a 'payment' query requires payeeKey (liftId ${query.liftId})`)
		}
		return { address: { key: query.payeeKey } }
	}

	/**
	 * Reconstruct the `UniQuery` the node ran, for the stash. The node builds its own internally and
	 * does not return it, so this mirrors it: the MINTED session code, the target/intents the adapter
	 * passed, the effective `method` and `maxDepth`. The consensus slice owns finalizing this hand-off.
	 */
	private reconstructUniQuery(
		target: Target,
		intents: Record<string, WireTerms>,
		sessionCode: string,
		queryMaxDepth: number | undefined,
	): UniQuery<WireTerms> {
		return {
			target,
			sessionCode,
			intents,
			maxDepth: queryMaxDepth ?? this.optionsMaxDepth ?? defaultOriginatorOptions.maxDepth,
			method: this.method,
			ruleSet: this.ruleSet,
			ruleSetValues: this.ruleSetValues,
		}
	}

	/** Convert a returned plan's `path` (ordered originator → payee) into Taleus candidate edges. */
	private planToCandidateEdges(plan: Plan<WireTerms, TPayload>, owned: Record<string, string>, date: string): CandidateEdge[] {
		const n = plan.path.length
		return plan.path.map((link, i) => {
			const wire = link.intents.L
			if (wire === undefined || wire.intent !== 'L') {
				throw new Error(`TallynetDiscoveryAdapter: path link ${i} carries no 'L' terms`)
			}
			const downstream = i + 1 < n ? plan.path[i + 1].intents.L : undefined
			const convertQuote = this.boundaryQuote(wire.denom, downstream, date)
			const edge: CandidateEdge = { nonce: link.nonce, math: decodeToMathEdge(wire, convertQuote) }
			const linkId = owned[link.nonce]
			if (linkId !== undefined) {
				edge.linkId = linkId // set only for edges the originator owns; `issuer` is filled at pledge time
			}
			return edge
		})
	}

	/**
	 * Resolve the conversion quote for the boundary this edge straddles toward its downstream neighbour
	 * (WRINKLE 3). `undefined` = payee edge (no downstream) OR same denomination (accumulator uses 1:1);
	 * `null` = a real denomination change with no usable quote (prune); otherwise a resolved quote.
	 */
	private boundaryQuote(upstreamDenom: string, downstream: WireTerms | undefined, date: string): RateQuote | null | undefined {
		if (downstream === undefined || downstream.intent !== 'L') {
			return undefined
		}
		if (upstreamDenom === downstream.denom) {
			return undefined
		}
		if (this.quotes === undefined) {
			return null
		}
		return resolveBoundaryQuote(this.quotes, upstreamDenom, downstream.denom, date)
	}

	/**
	 * TallyNet's `negotiateIntent` hook, routing Taleus policy through the search. Mirrors
	 * `defaultHooks`' "drop codes the query doesn't carry"; for an `L` hop it decodes the wire terms to
	 * a `RouteMathEdge` and defers to the Taleus `negotiateIntent` (accepts a hop with resolvable
	 * capacity). Real amount-vs-capacity and cross-denomination pruning happen once the whole route is
	 * known, originator-side, in `negotiatePlan`.
	 */
	private negotiateIntent(ctx: { code: string; linkTerms: WireTerms; inboundTerms?: WireTerms; query: UniQuery<WireTerms> }): WireTerms | undefined {
		const { code, linkTerms, query } = ctx
		if (!Object.prototype.hasOwnProperty.call(query.intents, code)) {
			return undefined
		}
		if (code !== 'L' || linkTerms.intent !== 'L') {
			return linkTerms // a 'C' (comms/relay) hop carries no capacity: accept as-is
		}
		const accepted = this.activeCallbacks?.negotiateIntent('L', decodeToMathEdge(linkTerms)) ?? false
		return accepted ? linkTerms : undefined
	}
}
