/**
 * The **entity interface**: one simulated participant — a party plus the tallies it holds — behind a single
 * interface with interchangeable implementations chosen per run (docs/spec.md § What is real). Today the only
 * implementation is the **fast** stand-in ({@link fastEntity} in `fast-entity.ts`); the real
 * `taleus-core`-backed entity is `feat-tallysim-taleus-tier`, and the capability-refusal gate is
 * `tallysim-entity-capability-gating`.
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
import type { LiftTerms } from './terms.js'
import { fastEntity } from './fast-entity.js'

/**
 * A question the simulator can ask an entity population to answer. A scenario requires a set of these; an
 * implementation declares the set it can answer (the refusal gate is `tallysim-entity-capability-gating`).
 */
export type EntityCapability =
	| 'route-existence' // discovery finds a route when one exists
	| 'capacity' // honours each tally's directed capacity / credit limits
	| 'discovery-reach' // nodes-touched / reachable-set metrics
	| 'discovery-cost' // message / round / timing metrics
	| 'consensus-commit' // drive a found route through sign-and-settle; commit / void / pending
	| 'network-conditions' // sleeping / late / dropped-link degradation
	| 'bad-actors' // hostile resource ports (refuser, non-relayer, silent, no-voter, forger, …)
	| 'deadbeat' // promise-then-offline-until-after-deadline (real entity only; feat-tallysim-taleus-tier)
	| 'trading' // balance dynamics over a long run (backlog: feat-tallysim-trading-model)
	| 'voter-nomination' // nominated / well-known voter sets or a non-default consensus threshold, beyond the originator's self-vote

/**
 * Everything handed to the entity "as if at birth" (manager world setup). Omitting `consensus` is a
 * discovery-only run. `consensus` is exactly the harness's {@link ConsensusConfig} (identity seed + the
 * per-node voter-model / fault accessors), reused rather than re-declared.
 */
export interface EntitySetup {
	network: Network
	consensus?: ConsensusConfig
}

/**
 * The shared record for one tally — ONE record both partners read and write, not two mirrored ledgers
 * (spec § What is real: a tally is one shared record, an in-process stand-in for a Sereus two-member strand).
 * The real entity (feat-tallysim-taleus-tier) backs this with the taleus-core in-memory store; the fast entity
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
	 * entity (feat-tallysim-taleus-tier) implements the partial-aware per-hop booking the parameter is kept for, so
	 * the signature is stable across both and 9.4 adds no interface churn.
	 */
	book(network: Network, route: number[], tallyPath: number[], amount: number, committed: (entity: number) => boolean): number[]
	/**
	 * Forward (`node1 = stock`) discovery terms for a tally, recomputed from the store with `finiteCap` — the
	 * projection a committed lift pushes into `InMemoryNetwork.updateLinkTerms` so the next query sees the change.
	 * `network` is accepted for interface stability (the real store maps tally→endpoints through it); the fast
	 * store reads only the record.
	 */
	project(network: Network, tally: number): Record<string, LiftTerms>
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
}

/** One interchangeable entity implementation, chosen per run. */
export interface SimEntity {
	readonly name: string // 'fast' | 'real'
	readonly capabilities: ReadonlySet<EntityCapability>
	/** Called once per run (persistent nodes); reads the whole-graph setup, returns node-local runtime ports. */
	instantiate(setup: EntitySetup): EntityPopulation
}

/** The default entity name when a run does not name one. */
export const DEFAULT_ENTITY_NAME = 'fast'

/** name → implementation. The next tickets add `'real'`; today only the fast stand-in is registered. */
const REGISTRY: Record<string, SimEntity> = { [fastEntity.name]: fastEntity }

/** Resolve an entity by name; an unknown or omitted name resolves to the default (`'fast'`). */
export function resolveEntity(name: string = DEFAULT_ENTITY_NAME): SimEntity {
	return REGISTRY[name] ?? fastEntity
}
