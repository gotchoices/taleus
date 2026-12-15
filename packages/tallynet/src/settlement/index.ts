/**
 * The fact-driven settlement module: the per-rule-set {@link Driver} contract and its CID-keyed
 * registry, the convergent {@link SettlementStore} (fact set + per-tally release), and the
 * {@link SettlementNode} that ingests/merges/pushes {@link FactDelivery}s and builds the evaluator's
 * `LiftContext`. The structural half of the settlement redesign (ticket 13.86); the advance loop,
 * timers and release mapping land in 13.862, the concrete drivers via 13.861.
 */

export { type Driver, type DriverTimer, type DriverView, type SignRequest } from './driver.js'
export { MapDriverRegistry, type DriverRegistry } from './registry.js'
export {
	MemorySettlementStore,
	mergeProofFacts,
	sameProofFactSets,
	type ReleaseEffect,
	type SettlementStore,
} from './store.js'
export {
	SettlementNode,
	type FactDelivery,
	type FactSigner,
	type FetchFactsFunc,
	type SettlementNodeConfig,
	type UpdateFactsFunc,
} from './node.js'
