/**
 * The discovery simulation harness: turn a tallysim {@link Network} into a running `tallynet` discovery
 * network on compressed, deterministic time, then run one payment query to completion. This is the wiring
 * that joins the two tiers — the all-seeing oracle (ground truth: *does a route exist*) and the real
 * decentralised route-discovery protocol (`tallynet`) — so an experiment can measure whether the protocol
 * finds the routes the oracle proves exist. See `docs/design.md` § Discovery simulation.
 *
 * The discrete-event scheduler is **not** rebuilt here: `tallynet/testing` ships the {@link VirtualClock}
 * (a min-heap of timers; time advances only when a timer fires) and {@link InMemoryNetwork} (one discovery
 * node per graph node, wired over that clock, with per-link conditions and a shared seeded random). This
 * module consumes them; everything simulator-specific lives in `tallysim`.
 *
 * ── Capacity equality with the oracle (the correctness anchor) ────────────────────────────────────
 * Each tally becomes one discovery link `node1 = entityName(stock)`, `node2 = entityName(foil)`, carrying
 * `intents.L = { capFwd: capStockToFoil(t), capBack: capFoilToStock(t), amount: 0 }` — the very same
 * `capacity.ts` helpers the oracle's graph view uses. `InMemoryNetwork` adds the `node2 → node1` view via
 * {@link invertLiftTerms}, so a node `u`'s forward view of a link to neighbour `v` has `capFwd = cap(u→v)`,
 * identical to the oracle's directed edge `u→v`. With {@link makeCapacityHooks} re-checking `capFwd ≥
 * amount` on every hop, every route the protocol returns is one the oracle also confirms (found ⊆ oracle).
 *
 * ── Session-code randomness ───────────────────────────────────────────────────────────────────────
 * `InMemoryNetwork` needs a `baseSeed` for minting codes. Each node derives its **own** code stream from
 * this base seed mixed with its node id (`deriveNodeSeed`), so the session code a node mints at `discover`
 * and the transaction code it mints at `proceed` are node-local, not drawn from one shared stream
 * (docs/design.md § Node / manager boundary). The base is a fixed module constant ({@link BASE_CODE_SEED}),
 * independent of the conditions stream, so varying link conditions never perturbs the code streams and each
 * scenario replays byte-identically run to run. The code *values* are not inert, though: discovery sorts a
 * relay's candidates by nonce (`discovery/participant.ts`) and nonces derive from the session code, so the
 * base seed fixes the candidate exploration order and a different base would let a bounded search settle on
 * different (still valid, still oracle-confirmed ⊆) routes. Holding the base fixed is what keeps each
 * scenario's metrics stable run to run; the separate conditions stream varies on its own without touching them.
 */

import {
	InMemoryNetwork,
	VirtualClock,
	SeededRandom,
	type InMemoryNetworkConfig,
	type LinkCondition,
	type NetworkGraph,
	type NetworkLink,
	type RefereeNomination,
} from 'tallynet/testing'
import type {
	DiscoveryHooks,
	OriginatorOptions,
	ParticipantOptions,
	Plan,
	ScorePlan,
	TraceSink,
	TrxParticipantResource,
	UniQuery,
} from 'tallynet'
import { capFoilToStock, capStockToFoil } from '../capacity.js'
import type { Network } from '../model.js'
import type { WorkloadSpec } from '../scenario.js'
import { drawAmount, drawPaymentPair } from '../workload.js'
import { type ConditionsSpec, compileConditions } from './conditions.js'
import { entityId, entityName, linkIdForTally } from './naming.js'
import { type LiftTerms, finiteCap, invertLiftTerms } from './terms.js'
import type { ConsensusPorts } from './entity.js'

/** The single lift intent code this tier negotiates (single-denomination; multi-denomination is later work). */
const LIFT_CODE = 'L'

/**
 * The fixed base seed each node mixes with its id (`deriveNodeSeed`) to derive its own code stream. A
 * query's outcome never depends on code values, so a fixed, conditions-independent base keeps outcomes
 * deterministic.
 */
const BASE_CODE_SEED = 1

/**
 * How long past the transaction code's expiry a sim node polls on its recovery loop before abandoning (ms).
 * Far smaller than TallyNet's 1-hour production default: the sim drives every lift to clock-idle, so a
 * genuinely-stuck lift (an even split, or a threshold band no side clears) would otherwise poll through a
 * virtual hour of exponential-backoff ticks — thousands of signature verifications across the voter set —
 * and blow the test timeout. A healable lift settles on its first post-deadline tick (well inside this
 * window), so the only lifts this shortens are the ones that must abandon anyway; the abandoned outcome
 * is unchanged (`pending`, resources held). This is the **default**; a run that studies abandonment timing
 * overrides it per scenario via {@link ConsensusConfig.recoveryGiveupMs}.
 */
export const SIM_RECOVERY_GIVEUP_MS = 60_000

/** A built discovery network ready to run queries, plus the node↔entity bijection to map results back. */
export interface SimNetwork {
	/** The wired `tallynet` in-memory network. Drive `net.clock` to settle a `discover`. */
	net: InMemoryNetwork<LiftTerms, unknown>
	/** Entity id → node name (the harness's copy of the bijection). */
	entityName(id: number): string
	/** Node name → entity id. */
	entityId(name: string): number
	/**
	 * The **live** per-link condition map the wired `net` reads on every delivery (keyed by `linkIdForTally`;
	 * see `sim/naming.ts`). This is the very object `InMemoryNetwork` holds, not a copy — `resolveCondition`
	 * looks a link's condition up here per delivery, so **mutating it takes effect on the next delivery**. A
	 * test uses it to impose or lift a split mid-drive: set `conditions[linkIdForTally(k)] = { drop: true }`
	 * before driving to split off a link, then `delete conditions[linkIdForTally(k)]` (or set `.drop = false`)
	 * and drive again to heal it. The common path never touches it — it is compiled once from the
	 * {@link ConditionsSpec} and left alone.
	 */
	conditions: Record<string, LinkCondition>
	/**
	 * The link condition the wired `net` applies to link `linkId` right now: the very map or composed fault
	 * function {@link buildSimNetwork} hands `InMemoryNetwork` (whose own resolver is private). A host that
	 * carries other traffic over the same tallies — the settlement fact transport — reads conditions here, so
	 * it never re-composes the fault layer.
	 */
	resolveCondition(linkId: string): LinkCondition | undefined
}

/**
 * Turn consensus on for a {@link buildSimNetwork}. When present, the harness builds a {@link ConsensusNode}
 * per graph node (discovery-only runs stay keygen-free); when absent, the discovery-only path is byte-for-
 * byte unchanged. `identitySeed` seeds the deterministic signer/verifier layer ({@link signerForSeed}).
 */
export interface ConsensusConfig {
	/** Seeds every node's deterministic ed25519 identity. Two runs with the same seed get the same keys. */
	identitySeed: number
	/**
	 * Failure-injection resource port, keyed by **entity id**. Omit ⇒ the harness's cooperative default
	 * (promise, release, vote commit; hold nothing). See {@link makeSimResources}.
	 */
	resourceFor?: (entityId: number) => TrxParticipantResource<LiftTerms, unknown>
	/**
	 * Per-node trusted-voter accessor, keyed by **entity id**: the set of entities node `entityId` trusts as
	 * voters. Derived at **world setup** from the graph (see `trustedVotersForNetwork` in `scenario.ts`) and read
	 * node-locally by the voter model's scorer / nomination / stacked-refusal gate — never a runtime whole-graph
	 * lookup (docs/design.md § Node / manager boundary). Today every node shares the same global top-degree set,
	 * so the accessor returns one set for every id; the per-node shape is the point. **Not** a `tallynet`
	 * `InMemoryNetwork` port — it is read only by tallysim's own `consensusWiring` (which threads each node its own
	 * set into {@link scorePlanFor} / {@link nomineesFor}) and by the originator's lift-time pick. Omit ⇒ no
	 * voter-trust model (the self-vote default).
	 */
	trustedVotersFor?: (entityId: number) => Set<number>
	/**
	 * Per-node discovery plan scorer, keyed by **entity id** (higher is better; e.g. {@link voterAwareScorePlan}).
	 * The scorer node `entityId` uses when it starts a search to rank returned routes; return `undefined` for a
	 * node that scores by the originator's default (first-found order), or omit the factory entirely. Keyed per
	 * node rather than one shared value so two nodes can score differently.
	 */
	scorePlanFor?: (entityId: number) => ScorePlan<LiftTerms, unknown> | undefined
	/**
	 * Per-node discovery voter-set gate, keyed by **entity id**: the `negotiatePlan` hook node `entityId`
	 * runs on every plan it is about to fold itself into (return the plan to accept, `undefined` to drop that
	 * one plan — e.g. {@link refuseStackedPlanHook}). Return `undefined` for a node that vets nothing. When
	 * NO node supplies a gate the harness keeps the single shared capacity-hooks object (the discovery-only
	 * path stays byte-for-byte identical); any gate turns the hooks into a per-node factory.
	 */
	negotiatePlanFor?: (entityId: number) => DiscoveryHooks<LiftTerms, unknown>['negotiatePlan']
	/**
	 * Per-node referee nomination, keyed by **entity id** (adapted to the harness's node-name key). Each node
	 * folds the returned voter-only referees into a discovered plan as `[V]` members. See {@link makeNomineesFor}.
	 */
	nomineesFor?: (entityId: number) => RefereeNomination[]
	/**
	 * Per-node self-vote, keyed by **entity id**: `true` ⇒ node `entityId` comes out of discovery as a `[P, V]`
	 * member instead of the plain `[P]`, voting its own leg of the lift. This is how the voter set is chosen —
	 * **before** discovery, folded into the plan organically — rather than marked onto the plan after the fact.
	 * The sweep self-votes the originator per query (see `consensus-runner.ts`); a test names whichever route
	 * members it wants in the voter set. Omit ⇒ no node self-votes (plans carry only nominated `[V]` referees).
	 */
	selfVotesFor?: (entityId: number) => boolean
	/**
	 * The **non-relayer**, keyed by **entity id**: `true` ⇒ node `entityId` promises normally but drops every
	 * commit-phase record it would send or forward, and serves no pulls (the interior refuser a pull routes
	 * around). Omit ⇒ every node relays. Keep this in step with a lift's `nonCooperating` so the pull pass
	 * skips the node that will never recover.
	 */
	refuseRelayFor?: (entityId: number) => boolean
	/**
	 * Goes-silent-after-promising, keyed by **entity id**: `true` ⇒ node `entityId` neither sends nor receives
	 * any commit-phase record once it has promised, and serves no pulls (an originator or payee offline after
	 * minting). Omit ⇒ every node stays reachable.
	 */
	silentAfterPromiseFor?: (entityId: number) => boolean
	/**
	 * How long past a lift's deadline every node's recovery loop polls before abandoning (ms). Omit ⇒
	 * {@link SIM_RECOVERY_GIVEUP_MS} (60_000) — see that constant for why the sim defaults far below TallyNet's
	 * production hour: a genuinely-stuck sim lift must abandon quickly rather than poll a virtual hour of
	 * backoff ticks. A scenario that studies abandonment timing overrides it per run.
	 */
	recoveryGiveupMs?: number
}

/**
 * The clock plus the clock-reading link-condition layer a timed-fault run threads into {@link buildSimNetwork}.
 * Omit it for a normal run: the harness then makes its own fresh {@link VirtualClock} and passes the compiled
 * base map unchanged — byte-for-byte the pre-fault wiring, so a build with no `faults` behaves exactly as before.
 */
export interface SimFaultWiring {
	/**
	 * THE clock the whole sim runs on. The caller owns it (rather than {@link buildSimNetwork} making one) because
	 * the fault half's **behaviour** predicates (`resourceFor` / `refuseRelayFor`, built by the caller and handed in
	 * via {@link ConsensusConfig}) must read this same clock to gate themselves by a fault's "effective from"
	 * time; the link layer below reads it too. One clock, one scheduler.
	 */
	clock: VirtualClock
	/**
	 * A clock-reading per-link fault condition, consulted on every delivery with the current `clock.now()`.
	 * Returns the fault's condition for that link at that time, or `undefined` (no fault on that link now ⇒ the
	 * compiled base condition applies). Pure: it never iterates the graph at runtime — the caller precomputes each
	 * fault's target link set at install time (the node-isolation boundary). Omit ⇒ no link faults; the base map is
	 * passed to {@link InMemoryNetwork} unchanged.
	 */
	linkCondition?: (linkId: string, now: number) => LinkCondition | undefined
}

/** One payment query to run: pay `amount` from entity `from` to entity `to`, within `depth` hops. */
export interface QuerySpec {
	from: number
	to: number
	amount: number
	depth: number
}

/** The protocol's answer for one query: the minted session code, the satisfying plans, and whether any was found. */
export interface QueryOutcome {
	sessionCode: string
	/** The protocol's result (possibly empty). Each plan's path links carry the negotiated forward terms. */
	plans: Plan<LiftTerms, unknown>[]
	/** `plans.length > 0`. */
	found: boolean
	/**
	 * The exact query the search sent (`DiscoveryResult.query`) — what `SettlementNode.start` takes with the
	 * chosen plan. Absent on an outcome built from the graph rather than discovered (`route.ts`).
	 */
	query?: UniQuery<LiftTerms>
}

/**
 * The rule-set fields a settlement-path query carries (`OriginatorOptions`). Omitted, discovery uses its
 * own defaults and the legacy call is unchanged.
 */
export type SettlementQueryOptions = Partial<Pick<OriginatorOptions, 'ruleSet' | 'ruleSetValues' | 'ttlMs'>>

/**
 * Only the fields `settlement` actually sets: the originator spreads options over its defaults, so a field
 * present but `undefined` (a caller forwarding an unset scenario field) would erase the default rule set.
 */
function definedFields(settlement: SettlementQueryOptions | undefined): SettlementQueryOptions {
	const { ruleSet, ruleSetValues, ttlMs } = settlement ?? {}
	return {
		...(ruleSet !== undefined && { ruleSet }),
		...(ruleSetValues !== undefined && { ruleSetValues }),
		...(ttlMs !== undefined && { ttlMs }),
	}
}

/**
 * Build a {@link SimNetwork} from a tallysim {@link Network}: materialise the discovery graph (one link per
 * tally, forward terms equal to the oracle's directed capacities), compile `conditions` from their own
 * seeded stream, and wire an {@link InMemoryNetwork} over a fresh {@link VirtualClock} with the
 * capacity-aware hooks and {@link invertLiftTerms}.
 *
 * `options` tunes the originator/participant for every node (e.g. `sessionTtlMs`, budgets); a per-query
 * `maxDepth` is supplied later by {@link runQuery} and overrides any here.
 *
 * `hooks` and `consensusPorts` come from a chosen {@link EntityPopulation} (an entity's `instantiate`): `hooks`
 * is the discovery-hooks object (or a per-node factory), and `consensusPorts` (optional) turns on the atomic
 * promise/commit engine — `signerFor` / `verifier` switch {@link InMemoryNetwork} from discovery-only to
 * consensus, plus the optional voter-model / fault ports. Omit `consensusPorts` for a discovery-only run: the
 * wiring is then **identical** to before — nothing new is passed to the harness, so the pinned discovery sweep
 * is byte-for-byte unchanged. The `ConsensusConfig → ConsensusPorts` build lives behind `fastEntity.instantiate`;
 * `buildSim` ({@link ./sim-build.js}) is the convenience that does the instantiate-then-build in one call.
 *
 * `recoveryGiveupMs` (optional) overrides {@link SIM_RECOVERY_GIVEUP_MS} for a run that studies abandonment
 * timing; `buildSim` threads the chosen `ConsensusConfig.recoveryGiveupMs` through here.
 *
 * `faults` (optional) threads in the clock the whole sim runs on plus a clock-reading per-link fault layer (see
 * {@link SimFaultWiring}): the layer is composed OVER the compiled base map so a timed link fault reads
 * `clock.now()` on every delivery. Omit it and the harness makes its own fresh {@link VirtualClock} and passes
 * the base map unchanged — byte-for-byte the pre-fault path. A `faults` whose `linkCondition` never fires (always
 * returns `undefined`) is likewise indistinguishable from omitting `faults` entirely.
 *
 * A **settlement-path** run needs no switch here: pass `consensusPorts` holding only `selfVotes`.
 * `InMemoryNetwork` builds its legacy consensus nodes only when `signerFor` and `verifier` are both given,
 * yet its discovery reads `selfVotes` either way (the terminus too, folded in by its neighbour's
 * `peerMatch`), so the run gets name-keyed plans carrying the self-voters and no legacy consensus at all.
 */
export function buildSimNetwork(
	network: Network,
	conditions: ConditionsSpec,
	conditionsSeed: number,
	hooks: DiscoveryHooks<LiftTerms, unknown> | ((nodeName: string) => DiscoveryHooks<LiftTerms, unknown>),
	consensusPorts?: ConsensusPorts,
	trace?: TraceSink,
	options?: Partial<OriginatorOptions & ParticipantOptions>,
	recoveryGiveupMs?: number,
	faults?: SimFaultWiring,
): SimNetwork {
	const nodes: string[] = []
	for (let id = 0; id < network.entityCount; id++) {
		nodes.push(entityName(id))
	}
	const links: NetworkLink<LiftTerms>[] = network.tallies.map((tally, index) => ({
		id: linkIdForTally(index),
		node1: entityName(tally.stock),
		node2: entityName(tally.foil),
		// finiteCap: an `unlimited` tally's Infinity capacity becomes MAX_SAFE_INTEGER here, at construction, so
		// every lift record minted from this graph is DAG-CBOR-safe to sign without any later sanitisation pass.
		intents: { [LIFT_CODE]: { capFwd: finiteCap(capStockToFoil(tally)), capBack: finiteCap(capFoilToStock(tally)), amount: 0 } },
	}))
	const graph: NetworkGraph<LiftTerms> = { nodes, links }

	const compiled = compileConditions(network, conditions, conditionsSeed)
	// The clock the sim runs on: the caller's when a timed-fault run threads one in (so the fault's behaviour
	// predicates and the link layer below read the SAME clock), else a fresh one — identical to the pre-fault path.
	const clock = faults?.clock ?? new VirtualClock()
	// Compose the clock-reading fault layer OVER the compiled base map (fault drop > fault latency > base). With
	// no fault layer the arg is the base map itself — a static map, byte-identical to before — so a run whose
	// `linkCondition` never fires is indistinguishable from a run with no `faults` at all.
	const baseMap = compiled.conditions
	// NOTE: the composed function runs per delivery (resolveCondition is tallynet's per-delivery chokepoint), so
	// linkCondition must stay O(1) — the caller precomputes each fault's target link set at install time. Only a
	// firing fault allocates a condition object; the common `undefined` return hands back baseMap[linkId] as-is.
	// Hoisted to a local const so the arrow's narrowing holds without a non-null assertion on `faults.linkCondition`.
	const linkCondition = faults?.linkCondition
	const conditionsArg: InMemoryNetworkConfig<LiftTerms, unknown>['conditions'] = linkCondition
		? (linkId: string): LinkCondition | undefined => composeFaultCondition(linkCondition(linkId, clock.now()), baseMap[linkId])
		: baseMap
	const net = new InMemoryNetwork<LiftTerms, unknown>({
		graph,
		clock,
		baseSeed: BASE_CODE_SEED,
		hooks,
		invertTerms: invertLiftTerms,
		conditions: conditionsArg,
		trace,
		options,
		recoveryGiveupMs: recoveryGiveupMs ?? SIM_RECOVERY_GIVEUP_MS,
		...(consensusPorts ?? {}),
	})
	// Return the SAME compiled base map object the network reads per delivery (directly when no fault layer is
	// installed, or UNDER the composed layer when one is), so a test can still mutate it mid-drive to impose or
	// heal a link split (see SimNetwork.conditions).
	const resolveCondition = typeof conditionsArg === 'function' ? conditionsArg : (linkId: string): LinkCondition | undefined => baseMap[linkId]
	return { net, entityName, entityId, conditions: compiled.conditions, resolveCondition }
}

/**
 * Compose one link's fault condition over its base condition, with precedence **fault `drop` > fault
 * `latencyMs` > base**: a fault drop blocks the link outright, else a fault latency replaces the base, else the
 * base condition stands. A `undefined` fault leaves the base untouched. Pure and tiny — the whole timed
 * link-fault semantics is this one ordering, consulted per delivery via {@link SimFaultWiring.linkCondition}.
 */
export function composeFaultCondition(fault: LinkCondition | undefined, base: LinkCondition | undefined): LinkCondition | undefined {
	if (fault?.drop) {
		return { drop: true }
	}
	if (fault?.latencyMs !== undefined) {
		return { latencyMs: fault.latencyMs }
	}
	return base
}

/**
 * Issue one payment query **without driving the clock**: call `discover` (which mints the session code
 * synchronously and arms round-0 work) and return the pending outcome promise. The caller settles it by
 * driving `sim.net.clock` — `runQuery` does so immediately; the sim runner's concurrent mode issues many
 * queries before a single `runUntilIdle()`. This is the one place the `'L'` intent code and target shape
 * live, so both paths stay in lock-step. `settlement` stamps a settlement-path query's rule set, values and
 * code lifetime onto the search.
 */
export function issueQuery(sim: SimNetwork, q: QuerySpec, settlement?: SettlementQueryOptions): Promise<QueryOutcome> {
	const pending = sim.net.discover(
		sim.entityName(q.from),
		{ address: { key: sim.entityName(q.to) } },
		{ [LIFT_CODE]: { capFwd: 0, capBack: 0, amount: q.amount } },
		{ maxDepth: q.depth, ...definedFields(settlement) },
	)
	return pending.then(({ sessionCode, query, plans }) => ({ sessionCode, plans, found: plans.length > 0, query }))
}

/**
 * Run one payment query to completion on simulated time: issue `discover`, drive the clock to idle, and
 * return the outcome. Never throws for "not found" (the originator returns empty plans), nor for
 * `from === to`, nor for a network with fewer than two entities.
 */
export async function runQuery(sim: SimNetwork, q: QuerySpec, settlement?: SettlementQueryOptions): Promise<QueryOutcome> {
	// issueQuery() arms round-0 work; runUntilIdle() then drains every scheduled delivery/budget timer in
	// virtual time, settling the promise. Observable behaviour is identical to issuing + settling inline.
	const pending = issueQuery(sim, q, settlement)
	await sim.net.clock.runUntilIdle()
	return pending
}

/**
 * Draw a workload's payment queries over an already-materialised network: `workload.queries` draws of a
 * distinct `(from, to)` pair then an amount (pair-first, matching the oracle runner's draw order exactly),
 * each at `workload.depth`. Empty for `entityCount < 2` (no distinct pair exists). The **caller owns the
 * rng seeding** — pass a {@link SeededRandom} seeded on the workload stream.
 */
export function drawPaymentQueries(workload: WorkloadSpec, entityCount: number, rng: SeededRandom): QuerySpec[] {
	if (entityCount < 2) {
		return []
	}
	const queries: QuerySpec[] = []
	for (let i = 0; i < workload.queries; i++) {
		const [from, to] = drawPaymentPair(entityCount, rng)
		const amount = drawAmount(workload.amount, rng)
		queries.push({ from, to, amount, depth: workload.depth })
	}
	return queries
}

/**
 * Draw a workload's **circular** (clearing) queries: `workload.queries` draws of a single origin then an
 * amount (origin-then-amount, mirroring {@link drawPaymentQueries}'s pair-then-amount draw order), each at
 * `workload.depth`. Each returned {@link QuerySpec} has `from === to === origin` — the payment-pair draw
 * cannot express a single origin (it re-draws until the pair is distinct), so a circular run needs this
 * own draw. Empty for `entityCount < 2` (no cycle is possible). The **caller owns the rng seeding** — pass a
 * {@link SeededRandom} seeded on the workload stream, exactly as the linear draw expects.
 */
export function drawCircularOrigins(workload: WorkloadSpec, entityCount: number, rng: SeededRandom): QuerySpec[] {
	if (entityCount < 2) {
		return []
	}
	const queries: QuerySpec[] = []
	for (let i = 0; i < workload.queries; i++) {
		const origin = rng.nextInt(entityCount)
		const amount = drawAmount(workload.amount, rng)
		queries.push({ from: origin, to: origin, amount, depth: workload.depth })
	}
	return queries
}
