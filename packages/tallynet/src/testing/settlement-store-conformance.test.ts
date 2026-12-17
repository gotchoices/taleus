import { factId } from '../ruleset/facts.js'
import type { ProofFact } from '../ruleset/chit-proof.js'
import type { FactDelivery } from '../settlement/node.js'
import { MemorySettlementStore, mergeProofFacts, type ReleaseEffect, type SettlementStore } from '../settlement/store.js'
import { settlementStoreConformance, type SettlementStoreConformanceOptions } from './settlement-store-conformance.js'

/**
 * The reference store passes the suite (restart checks included: the memory store's backing data IS the
 * instance, so reopening hands back the same one — as the settlement e2e `restartNode` does), and each
 * mutant — one realistic engine-store mistake apiece — fails it under the expected check group, which
 * is the evidence the suite has teeth.
 */

describe('settlementStoreConformance — MemorySettlementStore', () => {
	for (const check of settlementStoreConformance(() => new MemorySettlementStore(), { reopen: (store) => store })) {
		it(check.name, check.run)
	}
})

/** Delegates every call to an inner reference store; each mutant overrides the one behaviour it breaks. */
class DelegatingStore implements SettlementStore {
	constructor(protected readonly inner: SettlementStore = new MemorySettlementStore()) {}
	getLiftRef(transactionCode: string) { return this.inner.getLiftRef(transactionCode) }
	saveLiftRef(liftRef: Parameters<SettlementStore['saveLiftRef']>[0]) { return this.inner.saveLiftRef(liftRef) }
	getFacts(transactionCode: string) { return this.inner.getFacts(transactionCode) }
	saveFacts(transactionCode: string, facts: readonly ProofFact[]) { return this.inner.saveFacts(transactionCode, facts) }
	getPeerDelivery(transactionCode: string, address: string) { return this.inner.getPeerDelivery(transactionCode, address) }
	savePeerDelivery(transactionCode: string, address: string, delivery: FactDelivery) { return this.inner.savePeerDelivery(transactionCode, address, delivery) }
	setReleased(transactionCode: string, tally: string, effect: ReleaseEffect) { return this.inner.setReleased(transactionCode, tally, effect) }
	getReleaseDecision(transactionCode: string, tally: string) { return this.inner.getReleaseDecision(transactionCode, tally) }
	listLifts() { return this.inner.listLifts() }
}

/** `on conflict do update` where `do nothing` was needed: a late fact can flip a value already moved. */
class LastWriterWinsRelease extends DelegatingStore {
	private readonly released = new Map<string, ReleaseEffect>()
	override setReleased(transactionCode: string, tally: string, effect: ReleaseEffect) {
		this.released.set(`${transactionCode}|${tally}`, effect)
		return Promise.resolve()
	}
	override getReleaseDecision(transactionCode: string, tally: string) {
		return Promise.resolve(this.released.get(`${transactionCode}|${tally}`))
	}
}

/** Fact rows upserted under a primary key coarser than `factId|key`; reads normalise, so only the collapse is wrong. */
class CoarseFactRowKey extends DelegatingStore {
	private readonly rows = new Map<string, Map<string, ProofFact>>()
	constructor(private readonly rowKey: (pf: ProofFact) => string) {
		super()
	}
	override saveFacts(transactionCode: string, facts: readonly ProofFact[]) {
		const rows = this.rows.get(transactionCode) ?? new Map<string, ProofFact>()
		for (const pf of facts) {
			rows.set(this.rowKey(pf), pf)
		}
		this.rows.set(transactionCode, rows)
		return Promise.resolve()
	}
	override getFacts(transactionCode: string) {
		return Promise.resolve(mergeProofFacts([...(this.rows.get(transactionCode)?.values() ?? [])], []))
	}
}

/** Correct row key, but rows read back by insertion (row id) order instead of the merged order. */
class InsertionOrderFacts extends DelegatingStore {
	private readonly inserted = new Map<string, Map<string, ProofFact>>()
	override saveFacts(transactionCode: string, facts: readonly ProofFact[]) {
		const rows = this.inserted.get(transactionCode) ?? new Map<string, ProofFact>()
		for (const pf of facts) {
			const key = `${factId(pf.fact)}|${pf.fact.key}`
			if (!rows.has(key)) {
				rows.set(key, pf)
			}
		}
		this.inserted.set(transactionCode, rows)
		return Promise.resolve()
	}
	override getFacts(transactionCode: string) {
		return Promise.resolve([...(this.inserted.get(transactionCode)?.values() ?? [])])
	}
}

/** A nullable column mapped back as `signerKey: undefined` instead of omitting the field. */
class UndefinedSignerKey extends DelegatingStore {
	override async getFacts(transactionCode: string) {
		return (await super.getFacts(transactionCode)).map(withUndefinedSignerKey)
	}
	override async getPeerDelivery(transactionCode: string, address: string) {
		const delivery = await super.getPeerDelivery(transactionCode, address)
		return delivery && { ...delivery, facts: delivery.facts.map(withUndefinedSignerKey) }
	}
}

function withUndefinedSignerKey(pf: ProofFact): ProofFact {
	return { ...pf, signerKey: pf.signerKey }
}

/** A reopened store over the same data that never persisted release decisions (an in-memory release cache). */
class ReleasesNotPersisted extends DelegatingStore {
	private readonly releases = new MemorySettlementStore()
	override setReleased(transactionCode: string, tally: string, effect: ReleaseEffect) {
		return this.releases.setReleased(transactionCode, tally, effect)
	}
	override getReleaseDecision(transactionCode: string, tally: string) {
		return this.releases.getReleaseDecision(transactionCode, tally)
	}
}

interface Mutant {
	label: string
	makeStore: () => SettlementStore
	options?: SettlementStoreConformanceOptions
	group: string
}

const mutants: Mutant[] = [
	{ label: 'last-writer-wins setReleased', makeStore: () => new LastWriterWinsRelease(), group: 'release:' },
	{ label: 'fact rows keyed by (signer, kind)', makeStore: () => new CoarseFactRowKey((pf) => `${pf.fact.signer}|${pf.fact.kind}`), group: 'facts:' },
	{ label: 'fact rows keyed by factId alone (key class dropped)', makeStore: () => new CoarseFactRowKey((pf) => factId(pf.fact)), group: 'facts:' },
	{ label: 'facts read in insertion order', makeStore: () => new InsertionOrderFacts(), group: 'facts:' },
	{ label: 'routine facts read with signerKey: undefined', makeStore: () => new UndefinedSignerKey(), group: 'facts:' },
	{
		label: 'reopen loses release decisions',
		makeStore: () => new MemorySettlementStore(),
		options: { reopen: (store) => new ReleasesNotPersisted(store) },
		group: 'restart:',
	},
]

describe('settlementStoreConformance — mutant stores fail it', () => {
	it.each(mutants)('$label fails a $group check', async ({ makeStore, options, group }) => {
		const failed: string[] = []
		for (const check of settlementStoreConformance(makeStore, options)) {
			await check.run().catch(() => failed.push(check.name))
		}
		expect(failed).toContainEqual(expect.stringMatching(`^${group}`))
	})
})
