/**
 * The **entity interface**: one simulated participant — a party plus the tallies it holds — behind a single
 * interface with interchangeable implementations chosen per run (docs/spec.md § What is real). Two
 * implementations exist: the **fast** stand-in ({@link fastEntity} in `fast-entity.ts`), on both media, and the
 * real `taleus-core` entity (`real-entity.ts`, added to the registry by `register-real.ts`), on the record medium
 * only; the capability-refusal gate that routes a scenario to the one that can answer it is `world/capability.ts`.
 *
 * This module holds only the TYPES + a tiny name→entity registry. `EntitySetup` references the whole-graph
 * `Network` ("as if handed out at birth"), so the node-isolation guard classifies it **observer/setup**. The
 * runtime ports an implementation returns (capacity hooks, consensus ports, the tally store) are built by the
 * implementation from node-local producers (`terms.ts`, `identity.ts`, …).
 */

import type { DiscoveryHooks } from 'tallynet'
import type { InMemoryNetworkConfig } from 'tallynet/testing'
import type { BalanceState } from '../capacity.js'
import type { Network } from '../model.js'
import type { ConsensusConfig } from './harness.js'
import type { RecordPopulation, RecordSetup } from './record-entity.js'
import type { LiftTerms } from './terms.js'
import { fastEntity } from './fast-entity.js'

/**
 * A question the simulator can ask an entity population to answer. A scenario requires a set of these; an
 * implementation declares the set it can answer (the refusal gate is `world/capability.ts`).
 */
export type EntityCapability =
	| 'route-existence' // discovery finds a route when one exists
	| 'capacity' // honours each tally's directed capacity / credit limits
	| 'discovery-reach' // nodes-touched / reachable-set metrics
	| 'discovery-cost' // message / round / timing metrics
	| 'consensus-commit' // drive a found route through sign-and-settle; commit / void / pending
	| 'settlement' // run lifts through TallyNet's SettlementNode under a catalog rule set (`consensus.path: 'settlement'`; sim/settlement-host.ts)
	| 'network-conditions' // sleeping / late / dropped-link degradation
	| 'bad-actors' // hostile resource ports (refuser, non-relayer, silent, no-voter, forger, …); no entity declares it today
	| 'deadbeat' // promise-then-offline-until-after-deadline; no entity declares it today
	| 'trading' // hostile/degraded long-run trading behaviours; the cooperative trading driver (sim/trading-run.ts) deliberately gates on 'consensus-commit' instead (see world/capability.ts)
	| 'voter-nomination' // nominated / well-known voter sets or a non-default consensus threshold; no entity declares it today
	| 'message-medium' // discovery and settlement by messages between nodes (`medium` absent or 'message'; sim/harness.ts)
	| 'record-medium' // route search and settlement as records on tallies, one step at a time (`medium: 'record'`; sim/record-host.ts)

/**
 * Everything handed to the entity "as if at birth" (manager world setup). Omitting `consensus` is a
 * discovery-only run. `consensus` is exactly the harness's {@link ConsensusConfig} (identity seed + the
 * per-node voter-model / fault accessors), reused rather than re-declared.
 */
export interface EntitySetup {
	network: Network
	consensus?: ConsensusConfig
}

/** The context an entity's {@link BuildPayload} builds the mint payload from (one hop per `tallyPath` entry). */
export interface BuildPayloadContext {
	/** Entity ids the lift traverses, `[from, …, to]` (circular ⇒ `route[0] === route[last]`). */
	route: number[]
	/** The tally index of each hop, in order (`route.length − 1` entries). */
	tallyPath: number[]
	/** The lift's session code (minted by discovery; the nonce/liftId seed every edge derives from). */
	sessionCode: string
	/** The payment amount for this lift. */
	amount: number
	/** The whole-graph network (tally endpoints/limits), so the builder can read each hop's direction. */
	network: Network
}

/**
 * Build the opaque mint payload a lift record carries. The **real** entity returns `{ edges: RecordEdge[] }`
 * (the taleus-core edge list its shared strands finalize from); the **fast** entity supplies none, so the
 * harness mints its placeholder. The return is `unknown` because this neutral module must not reference
 * taleus-core types (the real entity is node-only; see `real-entity.ts`).
 */
export type BuildPayload = (ctx: BuildPayloadContext) => unknown

/**
 * What a committed lift's served record hands {@link TallyStore.book}: the lift's codes plus the served voter
 * records (each structurally the taleus-core `VoterEvidence`, kept `unknown` here so this neutral module does
 * not import taleus-core). The fast store ignores it; the real store finalizes each hop from it.
 */
export interface BookSettlement {
	sessionCode: string
	transactionCode: string
	/**
	 * The originator's (`route[0]`'s) served record, kept for interface stability. The real store no longer reads
	 * it — it reads {@link servedByEntity} per hop — but a consumer wanting the originator's single view still has it.
	 */
	servedRecord: unknown
	/**
	 * The served record of EACH committed route entity, keyed by entity id. The real store picks a tally's record
	 * from EITHER of its endpoints (an OR-gate: one cooperating endpoint suffices to finalize the shared strand from
	 * the carried pledge, principle 3), so a tally whose silent partner's pledge rode its phase-1 promise still books
	 * from the live partner's served copy. Empty ⇒ nothing committed (the caller supplies no settlement).
	 */
	servedByEntity: Map<number, unknown>
}

/**
 * The shared record for one tally — ONE record both partners read and write, not two mirrored ledgers
 * (spec § What is real: a tally is one shared record, an in-process stand-in for a Sereus two-member strand).
 * The real entity (`real-entity.ts`) backs this with the taleus-core in-memory store; the fast entity
 * backs it with a plain in-memory map (`buildTallyStore` in `ledger.ts`).
 */
export interface TallyStore {
	// NOTE: record() returns the LIVE store object by reference — read-only by contract. Today every caller
	// (queryEntity/queryTally, the storePosition test helper, project) only reads it. If a caller ever mutates
	// the returned BalanceState it silently corrupts the store; make record() return a copy before that happens.
	/** The one shared balance + credit-limit record for tally `t` (a {@link BalanceState} the capacity helpers read). */
	record(tally: number): BalanceState
	/**
	 * Book a committed route into the store, decrementing directed capacity along every hop, and return the tally
	 * indices booked. `committed` reports whether each member reached commit: the **fast** implementation reads it
	 * only to detect a partial commit (a `commit` outcome with some member not yet committed) and throw loudly —
	 * it books fully-cooperative routes only, the sole shape its declared capability set can produce. The **real**
	 * entity (`real-entity.ts`) implements the partial-aware per-hop booking the parameter is kept for, so
	 * the signature is stable across both.
	 *
	 * `settlement` (the committed partners' served voter records + codes) is supplied by {@link bookCommittedLift}
	 * on a commit. The **fast** store ignores it (a direct decrement needs no record); the **real** store finalizes
	 * each hop onto its shared strand from it, so it is required there. `book` may be sync (fast) or async (real) — the
	 * caller always `await`s the result, so a `number[]` and a `Promise<number[]>` are interchangeable.
	 */
	book(
		network: Network,
		route: number[],
		tallyPath: number[],
		amount: number,
		committed: (entity: number) => boolean,
		settlement?: BookSettlement,
	): number[] | Promise<number[]>
	/**
	 * Apply a **direct settle** — a balance move outside any lift, booked straight onto the one shared record:
	 * value flows `from` (an endpoint of `tally`) to the other endpoint by `amount`. This is the trading tier's
	 * stand-in for a **direct chit** (spec § Activity — settling outside the network; `docs/trading-variables.md`:
	 * a party may pledge directly to its counterparty at any time): the call-due settle and the clearing relay
	 * margin both book through it. Bounds-checked like {@link TallyStore.book}; the **real** store requires an
	 * integer `amount` (strand balances are bigint). May be sync (fast) or async (real) — the caller awaits.
	 * MUST only run between lifts (the sequential-lift invariant) — never while a lift is unbooked.
	 */
	settle(network: Network, tally: number, from: number, amount: number): void | Promise<void>
	/**
	 * Forward (`node1 = stock`) discovery terms for a tally, recomputed from the store with `finiteCap` — the
	 * projection a committed lift pushes into `InMemoryNetwork.updateLinkTerms` so the next query sees the change.
	 * `network` is accepted for interface stability (the real store maps tally→endpoints through it); the fast
	 * store reads only the record.
	 */
	project(network: Network, tally: number): Record<string, LiftTerms>
	/**
	 * OPTIONAL per-lift retention hook: release everything the store kept for a FULLY-BOOKED lift that nothing
	 * will read again — the **real** store drops the lift's settled strand pledges and its idempotency/
	 * contradiction entries (`seenDecisions`); the **fast** store keeps no per-lift state and omits the method.
	 * The long-run trading driver calls it once per lift, strictly after {@link TallyStore.book} returned for
	 * that lift (never before — booking resolves the lift's own state). Calling it makes a later re-book of the
	 * SAME lift non-idempotent (it would double-apply), so only a strictly-sequential, book-once driver may use
	 * it; the sweep runner and the parity tests never call it.
	 */
	releaseLift?(sessionCode: string, tallyPath: readonly number[]): void
}

/**
 * The ports `instantiate()` hands the harness + runner — exactly the ones `buildSimNetwork` feeds
 * `InMemoryNetwork`: `signerFor` / `verifier` / `resourceFor` / `scorePlanFor` / `nomineesFor` / `selfVotes` /
 * `refuseRelay` / `silentAfterPromise`. `undefined` ⇒ discovery-only.
 */
export type ConsensusPorts = Pick<
	InMemoryNetworkConfig<LiftTerms, unknown>,
	'signerFor' | 'verifier' | 'resourceFor' | 'scorePlanFor' | 'nomineesFor' | 'selfVotes' | 'refuseRelay' | 'silentAfterPromise'
>

/** What {@link SimEntity.instantiate} hands the harness + the booking callers: the ports plus the shared store. */
export interface EntityPopulation {
	/** The discovery hooks: the single shared capacity-hooks object, or a per-node factory when a `negotiatePlan` gate is set. */
	hooks: DiscoveryHooks<LiftTerms, unknown> | ((nodeName: string) => DiscoveryHooks<LiftTerms, unknown>)
	/** The consensus ports, or `undefined` for a discovery-only run. */
	consensusPorts?: ConsensusPorts
	/** The shared per-tally balance store. */
	store: TallyStore
	/**
	 * Build the opaque mint payload the originator signs into its lift record (threaded into the lift options by
	 * {@link runConsensusQueries}). The **real** entity supplies the taleus-core `{ edges }` payload its strands
	 * finalize from; the **fast** entity omits it, so the harness mints its own placeholder.
	 */
	buildPayload?: BuildPayload
}

/** One interchangeable entity implementation, chosen per run. */
export interface SimEntity {
	readonly name: string // 'fast' | 'real'
	readonly capabilities: ReadonlySet<EntityCapability>
	/**
	 * The population on the message medium: called once per run (persistent nodes); reads the whole-graph setup,
	 * returns node-local runtime ports. Present on an entity that declares `message-medium`; reach it through
	 * {@link messagePopulation}.
	 */
	instantiate?(setup: EntitySetup): EntityPopulation
	/**
	 * Build the population on the record medium (docs/design.md § Record medium): one party per entity over the
	 * tallies' shared records. Present on an entity that declares `record-medium`.
	 */
	records?(setup: RecordSetup): Promise<RecordPopulation>
}

/** The default entity name when a run does not name one. */
export const DEFAULT_ENTITY_NAME = 'fast'

/** name → implementation. The fast stand-in is always present; `registerRealEntity()` adds `'real'`. */
const REGISTRY: Record<string, SimEntity> = { [fastEntity.name]: fastEntity }

/**
 * Add an entity implementation to the registry. The real entity registers itself through this
 * (`register-real.ts`) rather than being statically imported here, so this neutral module never pulls the
 * node-only `real-entity.ts` (and its taleus-core dependency) into the browser build.
 */
export function registerEntity(entity: SimEntity): void {
	REGISTRY[entity.name] = entity
}

/**
 * Resolve an entity by name; an omitted name resolves to the default (`'fast'`). An unknown name throws: the two
 * entities run on different media, so silently running another would answer a different question.
 */
export function resolveEntity(name: string = DEFAULT_ENTITY_NAME): SimEntity {
	const entity = REGISTRY[name]
	if (entity === undefined) {
		throw new Error(`no entity named '${name}' (registered: ${Object.keys(REGISTRY).sort().join(', ')}; a Node host registers 'real' with registerRealEntity())`)
	}
	return entity
}

/** `entity`'s message-medium population; an entity without one runs on the record medium only. */
export function messagePopulation(entity: SimEntity, setup: EntitySetup): EntityPopulation {
	if (entity.instantiate === undefined) {
		throw new Error(`entity '${entity.name}' runs on the record medium only — set medium: 'record'`)
	}
	return entity.instantiate(setup)
}
