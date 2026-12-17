/**
 * Public surface of the `tallynet/testing` subpath export: everything in-memory, virtual, seeded or
 * golden -- a virtual clock, a seeded random source, the wired graph of discovery + legacy consensus
 * nodes, the in-memory reference stores (none durable, so none fit for production), the
 * conformance suite an engine's own durable `SettlementStore` must pass, and the chit-digest golden
 * fixtures a consumer's database-parity test rebuilds. This is a **shipped** module
 * behind its own subpath export, not a private test file; it is deliberately kept out of the main
 * `src/index.ts` barrel so hosts pull it only when they want the harness. Anything simulator-specific
 * lives in `tallysim`, not here.
 */

export * from './clock.js'
export * from './random.js'
export * from './network.js'
export { MemoryParticipantStore } from '../discovery/store.js'
export { MemoryTrxStore, type MemoryTrxStoreOptions } from '../consensus/store.js'
export { MemorySettlementStore } from '../settlement/store.js'
export * from './settlement-store-conformance.js'
export {
	arcReversedFixture,
	chitDigestFixtures,
	consensusFaceFixtures,
	type ChitDigestFixture,
	type ConsensusFaceFixture,
} from '../consensus/chit-digest-fixtures.js'
