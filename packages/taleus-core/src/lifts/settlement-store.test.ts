import { Database } from '@quereus/quereus'
import { settlementStoreConformance } from 'tallynet/testing'
import { PORTFOLIO_ID } from '../api/portfolio.js'
import { readSchema } from '../store/schema-node.js'
import { applySchema, databaseSql, registerCrypto } from '../store/strand.js'
import { PortfolioSettlementStore } from './settlement-store.js'

/*
 * TallyNet's own checks for a settlement store, run against the portfolio-backed one: what its
 * settlement node relies on (round trips byte for byte, merged fact order, last-writer peer
 * deliveries, first-writer releases), and the same through a store reopened on the same data, as a
 * party's next step does on whichever of its machines takes it.
 */

const BODY = readSchema('portfolio')

/** A clock that moves a millisecond per reading, so each write is later than the one before. */
function ticking(): () => Date {
	let at = Date.parse('2026-12-25T12:00:00Z')
	return () => new Date((at += 1))
}

async function portfolioDatabase(): Promise<Database> {
	const database = new Database()
	await registerCrypto(database)
	await applySchema(database, PORTFOLIO_ID, BODY)
	return database
}

describe('the portfolio settlement store meets TallyNet’s store contract', () => {
	const clock = ticking()
	const databases = new WeakMap<PortfolioSettlementStore, Database>()
	const open = (database: Database, machine: string) => {
		const store = new PortfolioSettlementStore({ sql: databaseSql(database), machine, now: clock })
		databases.set(store, database)
		return store
	}
	const checks = settlementStoreConformance(async () => open(await portfolioDatabase(), 'machine-a'), {
		// A restart, or the party's next step on another of its machines, reads the same data.
		reopen: store => Promise.resolve(open(databases.get(store)!, 'machine-b')),
	})
	for (const check of checks) it(check.name, check.run)
})

describe('across the party’s machines', () => {
	it('folds what each machine verified into one fact set, and keeps the first release decided anywhere', async () => {
		const database = await portfolioDatabase()
		const clock = ticking()
		const a = new PortfolioSettlementStore({ sql: databaseSql(database), machine: 'a', now: clock })
		const b = new PortfolioSettlementStore({ sql: databaseSql(database), machine: 'b', now: clock })
		await a.setReleased('tx', 'n0', 'moves')
		await b.setReleased('tx', 'n0', 'none')
		expect(await b.getReleaseDecision('tx', 'n0')).toBe('moves')
	})
})
