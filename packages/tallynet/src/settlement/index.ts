/**
 * The fact-driven settlement module: the per-rule-set {@link Driver} contract and its CID-keyed
 * registry, the convergent {@link SettlementStore} (fact set + per-tally release), and the
 * {@link SettlementNode} that ingests/merges/pushes {@link FactDelivery}s and builds the evaluator's
 * `LiftContext`. The settlement redesign's structural half (ticket 13.86) and behavioural half (the
 * {@link SettlementNode.advance} loop, driver timers and the outcome→release mapping; ticket 13.862)
 * both land here. The concrete per-rule-set drivers follow via 13.861.
 */

export { type Driver, type DriverTimer, type DriverView, type SignRequest } from './driver.js'
export { MapDriverRegistry, type DriverRegistry } from './registry.js'
// The in-memory `MemorySettlementStore` ships from `tallynet/testing` (see `../index.ts`).
export {
	mergeProofFacts,
	sameProofFactSets,
	type ReleaseEffect,
	type SettlementStore,
} from './store.js'
export {
	SettlementNode,
	type AbortResult,
	type FactDelivery,
	type FactSigner,
	type FetchFactsFunc,
	type PersonKeyCheck,
	type SettlementNodeConfig,
	type StartArgs,
	type UpdateFactsFunc,
} from './node.js'
export { hasBare, hasTally, payeeDecidesDriver, type PayeeDecidesOptions, type PayeeVote } from './drivers/payee-decides.js'
export { escalationLadderDriver, type EscalationLadderOptions } from './drivers/escalation-ladder.js'
export { repairableReleaseDriver, type RepairableReleaseOptions } from './drivers/repairable-release.js'
export { joiningNonce, runStep, type StepPorts, type StepResult } from './step.js'
