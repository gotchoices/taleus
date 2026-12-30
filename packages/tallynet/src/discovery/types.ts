/**
 * The discovery data model: the request/response shapes and plan/member structures a unidirectional
 * route search passes between nodes. Ported from ChipNet's `address`/`member`/`intent`/`plan`/
 * `target`/`query-struct`/`reentrance` and `unidirectional/{query,find-result}.ts`, with the
 * corrections docs/design.md § Route search calls for:
 *
 *   - **Generic over link terms and plan payload.** `TTerms` is whatever a host puts on a link for
 *     one intent code (a lift capacity, a comms descriptor, …); `TPayload` is whatever rides along a
 *     plan. TallyNet never inspects either -- it hands them to the host's callbacks and hooks.
 *   - **One link shape.** ChipNet had two (`PlanLink`'s `intents` record vs `Link`'s `Intent[]`);
 *     this collapses to one, {@link Link}, an intent-code → terms record.
 *   - **Extensible intent codes.** Codes are `string`, not ChipNet's `'L' | 'C'`.
 *   - **Address is key-only.** ChipNet's optional `cuid` narrowing is dropped; a party is exactly
 *     whoever holds the private key registered at a link.
 *
 * None of these types carries a live promise, a function, or a `sessionCode` smuggled onto a plan
 * (ChipNet's `participant.ts:167` bug) -- everything here round-trips through JSON/CBOR so a durable
 * (SQL) store can persist it. See `store.ts` for the durable/in-flight split.
 */

import type { ParamValue } from '../ruleset/model.js'

/** A party authorised at a link: whoever holds the private key registered there. */
export interface Address {
	/** base64url-encoded public key. (ChipNet's optional `cuid` narrowing is dropped.) */
	key: string
}

/**
 * Participant (must promise) or voter (votes at commit). All nodes can additionally relay. A
 * **referee** is simply a voter (`'V'`) that is not also a participant — it rides no tally edge and
 * only votes; there is no distinct wire code for it.
 */
export type MemberType = 'P' | 'V'

/** The member-type constants, so call sites read `MemberTypes.participant` rather than a bare `'P'`. */
export const MemberTypes = { participant: 'P', voter: 'V' } as const satisfies Record<string, MemberType>

export interface Member {
	types: MemberType[]
	/** Optional dial address (a multiaddr) the member can be reached at directly. */
	physical?: string
	/** Member's encrypted private data (e.g. an auth token), opaque to TallyNet. */
	secret?: string
	/** If true, don't cache this member's address -- it is likely ephemeral. Default: false. */
	noCache?: boolean
}

export interface IdentifiedMember extends Member {
	address: Address
}

export interface DependentMember extends IdentifiedMember {
	/** Other members this member nominates (voters or relays). */
	dependsOn?: Address[]
}

/**
 * One anonymised edge on a plan's path. `nonce` = {@link makeNonce} of the link id under the
 * session code, so only the edge's owner can map it back to a tally. `intents` maps each intent
 * code to that code's (negotiated) terms on this edge.
 */
export interface Link<TTerms> {
	nonce: string
	intents: Record<string, TTerms>
}

/**
 * A route under construction. `path` grows outward (one link per hop, toward the target); `members`
 * are prepended on the return trip (participants first, then any nominated voters/relays). The
 * optional `payload` is a host value carried end to end (e.g. a terminus→originator message).
 */
export interface Plan<TTerms, TPayload> {
	path: Link<TTerms>[]
	members: DependentMember[]
	payload?: TPayload
}

/** @returns a new plan with `link` appended to the path (the outward step). */
export function appendPath<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, link: Link<TTerms>): Plan<TTerms, TPayload> {
	return { ...plan, path: [...plan.path, link] }
}

/** The search target: the address to reach, plus an optional dial hint and an encrypted secret for it. */
export interface Target {
	address: Address
	physical?: string
	secret?: string
}

/**
 * The rules a lift is proposed to run under: how votes are weighted and the threshold the winning side
 * must reach. Carried as explicit proposal parameters (on the {@link UniQuery} at discovery time and the
 * transaction record's immutable core at settlement time) so every node sees — and every signature binds —
 * the exact win condition. There are no global rules; a node accepts or refuses the method it is offered.
 */
export interface ConsensusMethod {
	/**
	 * How vote weight is assigned. v1 implements only `'distinct-voter'` (one vote per distinct voter;
	 * total weight = voter count). Reserved and validation-rejected until built: `'nominator-split'` and
	 * future weightings.
	 */
	weighting: 'distinct-voter'
	/**
	 * The winning side must REACH the rational fraction `thresholdNum / thresholdDen` of total vote
	 * weight, on top of always holding a strict majority. Default `1 / 2` (a plain strict majority).
	 * Integers only, so the comparison is exact and deterministic.
	 */
	thresholdNum: number
	thresholdDen: number
	/**
	 * How a voter that signs BOTH faces of a phase (`C`&`NC`, or `P`&`NP` — "equivocation") is counted.
	 * `'neither'` (default): keep both signed faces in the authoritative set, propagate them, and count the
	 * equivocator in neither the commit nor the void tally (its weight stays in the total — see settlement
	 * in `getRecordState`). Because the record merges by idempotent union and pushes to every reachable
	 * member, once both faces travel in the authoritative set every member eventually holds both, excludes
	 * that voter, and computes the SAME outcome. `'first-vote'` (legacy): keep only the first face each node
	 * heard and reject the second; its proof is still retained but the authoritative set is unchanged — so
	 * arrival order can decide, and honest members can settle differently.
	 *
	 * Optional: omit the key when defaulting (never set `undefined` — DAG-CBOR rejects it). `method` is
	 * carried verbatim into the record's immutable, signed core, so an absent key is omitted cleanly,
	 * hashes consistently across nodes, and reads as `'neither'` via {@link equivocationRule}.
	 */
	equivocation?: 'first-vote' | 'neither'
}

/** The default consensus method: `distinct-voter` weighting, strict-majority threshold (1/2), `'neither'` equivocation. */
export const DEFAULT_CONSENSUS_METHOD: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2, equivocation: 'neither' }

/**
 * The equivocation rule in effect for `method`: an absent `equivocation` key reads as the default
 * `'neither'`. Read the rule through this everywhere, so an omitted key and an explicit `'neither'` behave
 * identically (and both hash consistently — see {@link ConsensusMethod.equivocation}).
 */
export function equivocationRule(method: ConsensusMethod): 'first-vote' | 'neither' {
	return method.equivocation ?? 'neither'
}

/**
 * Validate a {@link ConsensusMethod}'s shape, shared by the discovery query rules and the consensus
 * new-record rules so one vocabulary of failures serves both. Returns a human-readable message naming the
 * offending field, or `undefined` when the method is well-formed.
 *
 * A valid method: has `weighting === 'distinct-voter'` (the only v1 weighting); `thresholdNum`/
 * `thresholdDen` positive integers; `1/2 ≤ thresholdNum/thresholdDen ≤ 1` — a threshold below the
 * strict-majority floor is meaningless (the floor already applies) and above 1 is unreachable; and, when
 * present, `equivocation` is exactly `'first-vote'` or `'neither'` (absent is valid — it defaults to `'neither'`).
 */
export function consensusMethodError(method: ConsensusMethod | undefined): string | undefined {
	if (!method || typeof method !== 'object') {
		return 'Missing consensus method'
	}
	if (method.weighting !== 'distinct-voter') {
		return `Unsupported consensus weighting '${String(method.weighting)}' (only 'distinct-voter' is implemented)`
	}
	const { thresholdNum, thresholdDen } = method
	if (!Number.isInteger(thresholdNum) || !Number.isInteger(thresholdDen) || thresholdNum <= 0 || thresholdDen <= 0) {
		return 'Consensus threshold must be a ratio of positive integers'
	}
	if (2 * thresholdNum < thresholdDen) {
		return 'Consensus threshold must be at least 1/2'
	}
	if (thresholdNum > thresholdDen) {
		return 'Consensus threshold must be at most 1 (a threshold of 1 means unanimity)'
	}
	if (method.equivocation !== undefined && method.equivocation !== 'first-vote' && method.equivocation !== 'neither') {
		return `Unsupported equivocation rule '${String(method.equivocation)}' (must be 'first-vote' or 'neither')`
	}
	return undefined
}

/**
 * Whether `count` of `totalWeight` votes settles a side under `method`: a strict majority
 * (`count*2 > totalWeight`) that ALSO reaches the method's threshold
 * (`count*thresholdDen >= thresholdNum*totalWeight`). Integer arithmetic throughout, so the
 * comparison is exact and deterministic. The strict-majority floor keeps commit and void mutually
 * exclusive for any threshold (two strict majorities over distinct voters would sum past
 * `totalWeight`); the threshold only ever raises the bar. With the default 1/2 this reduces to
 * `count*2 > totalWeight` — byte-identical to a plain strict majority. THE single settlement-math
 * implementation: tallynet's {@link getRecordState} and Taleus's voter-settlement path both call it,
 * so the tie rule can never drift between the two.
 *
 * @deprecated Legacy voter-majority settlement path, kept until `taleus-core` migrates; use `SettlementNode` (`src/settlement/`) — see docs/integration.md § 7.
 */
export function settlesUnder(method: ConsensusMethod, count: number, totalWeight: number): boolean {
	return count * 2 > totalWeight && count * method.thresholdDen >= method.thresholdNum * totalWeight
}

/**
 * The originator's query, carried unchanged to every node a search reaches. `maxDepth` rides on the
 * query so every node agrees on the ceiling (it is authoritative per-search; a node's own options
 * only supply a default when minting a query).
 */
export interface UniQuery<TTerms> {
	target: Target
	sessionCode: string
	intents: Record<string, TTerms>
	maxDepth: number
	/** The consensus method the eventual lift will settle under, so a node can refuse one it dislikes during the search. */
	method: ConsensusMethod
	/** The CID of the lift rule set the eventual lift runs under, so a node can refuse one it does not accept during the search. */
	ruleSet: string
	/**
	 * The proposer's lift- and hop-scoped parameter values for `ruleSet` (`node`-scoped values are
	 * never carried — each node supplies its own locally). Empty map for a rule set with no lift/hop
	 * parameters. Carried onto the minted record and bound into its signed core (see `consensus/digest.ts`).
	 */
	ruleSetValues: Record<string, ParamValue | ParamValue[]>
	/**
	 * Optional lift-window hint (ms): the transaction-code lifetime the originator intends
	 * (`OriginatorOptions.ttlMs`). A node may refuse a too-short window via `acceptsQuery` (host policy).
	 * `SettlementNode.start` (and the legacy `proceed`) mints the code from it unless handed a `ttlMs`.
	 */
	ttlMs?: number
	/**
	 * The payee's hints about where its target can be found, carried unchanged. Omit when there are
	 * none (never `undefined` — DAG-CBOR rejects it). See {@link RouteHint}.
	 */
	hints?: RouteHint[]
}

/**
 * A payee's hint about where its target can be found: a party near it, named by a static key. With
 * `knowsTarget`, the hinted party can answer for the target itself ("the target, known to B"); a hinted
 * party that cannot drops the query. Without it, the hinted party is only a way toward the target ("B").
 * Which way leads toward a hinted party is each relay's own judgement, from its own records.
 */
export interface RouteHint {
	party: string
	knowsTarget?: boolean
}

/** A ticket a node returns while a search through it can still go deeper; feed it back to reenter. */
export interface Reentrance {
	sessionCode: string
	path: string[]
}

/**
 * Minimal, informational round timing. **NOT trusted for control flow** -- ChipNet drove its time
 * budget off a peer's self-reported stats (`originator.ts:62` never validated them); TallyNet does
 * not. Carried only so a simulator/viewer can show a round's shape. See docs/design.md § Route search.
 */
export interface QueryStats {
	/** ms from query receipt to the earliest sub-query answer this round (gross if none). */
	earliest: number
	/** ms from query receipt to the latest sub-query answer this round (gross if none). */
	latest: number
	/** ms from query receipt to the response given. */
	gross: number
	/** count of sub-queries still outstanding when the response was given. */
	outstanding: number
}

/**
 * A request to a participant: either an `entrance` (first visit -- carries the query and the plan so
 * far) or a `reentrance` (continue a prior visit one level deeper), never both, plus the time budget
 * for this round.
 */
export interface QueryRequest<TTerms, TPayload> {
	entrance?: { query: UniQuery<TTerms>; plan: Plan<TTerms, TPayload> }
	reentrance?: Reentrance
	budgetMs: number
}

/**
 * A participant's answer: any concluding plans found so far, a reentrance ticket iff a deeper search
 * is still possible, and informational stats. No plans and no reentrance means the search via this
 * node has ended.
 */
export interface QueryResponse<TTerms, TPayload> {
	plans?: Plan<TTerms, TPayload>[]
	reentrance?: Reentrance
	stats: QueryStats
}

/** A host's real edge, as its `findAddress` returns it: the real link id and that link's terms per code. */
export interface PrivateLink<TTerms> {
	id: string
	intents: Record<string, TTerms>
}

/** A matched member and whom it depends on (nominated voters/relays). */
export interface Match {
	member: IdentifiedMember
	dependsOn?: IdentifiedMember[]
}

/** A neighbour that IS the target, with the link to it. A list: there may be more than one link to it. */
export interface PeerMatch<TTerms> {
	match: Match
	link: PrivateLink<TTerms>
}

/** What a host's {@link FindAddressFunc} returns for one node. */
export interface FindResult<TTerms, TPayload> {
	/** This participant's own member details. */
	self: Match
	/** Whether this participant is itself the target (e.g. a circular lift where originator = payee). */
	selfIsMatch: boolean
	/** Neighbours that ARE the target (populated even when self matches, in case intents don't satisfy). */
	peerMatch?: PeerMatch<TTerms>[]
	/** Links worth searching further. Populated even on a match, in case the match's intents don't satisfy. */
	candidates?: PrivateLink<TTerms>[]
	/** A host value to carry back along any plan (e.g. a terminus→originator message). */
	payload?: TPayload
}

/** Send a discovery request to the peer across link `linkId`. Supplied by the host (over its transport). */
export type QueryPeerFunc<TTerms, TPayload> =
	(request: QueryRequest<TTerms, TPayload>, linkId: string) => Promise<QueryResponse<TTerms, TPayload>>

/**
 * Which way a search is spreading at a node: `forward` from the searcher toward the target, over tallies
 * the node would give value on; `reverse` from the payee toward the searcher, over tallies it would take
 * value in on (records.ts, searching from both ends).
 */
export type SearchDirection = 'forward' | 'reverse'

/**
 * Resolve this node's role for a query: is it the target, is a neighbour, what links to search. Host-supplied.
 * `inLinkId` is the tally the query arrived on; `direction` (default `forward`) is which way it spreads, and
 * so which of the node's tallies are candidates.
 */
export type FindAddressFunc<TTerms, TPayload> =
	(query: UniQuery<TTerms>, inLinkId?: string, direction?: SearchDirection) => Promise<FindResult<TTerms, TPayload>>

/** True iff two addresses denote the same party (key-only; ChipNet's `cuid` is gone). */
export function addressesMatch(a: Address, b: Address): boolean {
	return a.key === b.key
}
