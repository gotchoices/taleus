import { MemorySettlementStore, settlementStoreConformance } from 'tallynet/testing'

// The in-memory store has no backing handle to reopen, so a "restart" hands back the same instance:
// the restart checks then show only that state survives on one object, not durability.
const checks = settlementStoreConformance(() => new MemorySettlementStore(), { reopen: (store) => store })

describe('MemorySettlementStore conformance, run as a host would', () => {
	for (const check of checks) {
		it(check.name, () => check.run())
	}
})
