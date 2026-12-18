import { Database } from '@quereus/quereus'

import { applySchema, registerCrypto, rows } from '../store/strand.js'
import type { PriceApproval } from './prices.js'
import type { Unsubscribe } from './types.js'

/**
 * The portfolio: a party's private records, kept where only the party's own machines hold them
 * (`docs/architecture.md` § Portfolio). On a cadre it is the Sereus control-database extension
 * `taleus`, over `schema/portfolio.qsql`; without one, the same schema in memory.
 *
 * A record is one (kind, key) the party set: a profile field, a preference, an exchange rate, a
 * trusted publisher or agreement, an item set aside, an invitation made. Each machine writes only
 * its own row for it, so machines that were apart never conflict; the current value is the row set
 * latest. Its value is the app's own encoding, opaque here.
 */

/** The extension's id, which is also its Quereus schema name. */
export const PORTFOLIO_ID = 'taleus'

/** The version `schema/portfolio.qsql` declares, on its `PartyRecord` table. */
export const PORTFOLIO_SCHEMA_VERSION = 1

export type RecordKind = 'profile' | 'setting' | 'rate' | 'publisher' | 'agreement' | 'set-aside' | 'invitation'

/** One record's current value. */
export interface PartyRecord {
	kind: RecordKind
	key: string
	value: string
}

/** Where a party's records are kept, as the app model uses it. */
export interface PartyRecordStore {
	/** Every record's current value; a removed one is absent. */
	records(): Promise<PartyRecord[]>
	/** Set a record, or (`null`) remove it, as this machine. */
	set(kind: RecordKind, key: string, value: string | null): Promise<void>
	/**
	 * Whether a change made here has yet to reach the party's other machines. Absent where there
	 * are no other machines to reach.
	 */
	saving?(): boolean
	/** Told when {@link saving} changes. */
	onSaving?(listener: () => void): Unsubscribe
	/**
	 * Have one of the party's owner keys approve `fields` for `action` (a price, `PRICE_ACTION`).
	 * Absent where nothing can sign: the record is then kept unsigned.
	 */
	sign?(action: string, fields: readonly string[]): Promise<PriceApproval>
	/** Whether `approval` is a current owner key's signature over `fields` for `action`. */
	verify?(action: string, fields: readonly string[], approval: PriceApproval): Promise<boolean>
}

/** The portfolio schema as the extension declares it: the file's body under `taleus`. */
export function portfolioDeclaration(body: string): string {
	return `declare schema ${PORTFOLIO_ID} {\n${body}\n}`
}

export interface PortfolioOptions {
	/** A database with the portfolio schema applied as `taleus`. */
	database: Database
	/** The writing machine: its control peer id on a cadre. */
	machine: string
	now?: () => Date
}

/** A party's records over a database that holds the portfolio schema. */
export class Portfolio implements PartyRecordStore {
	constructor(private readonly options: PortfolioOptions) {}

	async records(): Promise<PartyRecord[]> {
		const all = await rows<RecordRow>(this.options.database, `select Kind, Key, Machine, Value, At from ${PORTFOLIO_ID}.PartyRecord`)
		return currentOf(all)
	}

	async set(kind: RecordKind, key: string, value: string | null): Promise<void> {
		const at = (this.options.now?.() ?? new Date()).toISOString()
		await this.options.database.exec(
			`insert or replace into ${PORTFOLIO_ID}.PartyRecord (Kind, Key, Machine, Value, At) values (?, ?, ?, ?, ?)`,
			[kind, key, this.options.machine, value, at],
		)
	}
}

/** A portfolio in memory: for a party with no cadre, and for tests. Gone when the process ends. */
export async function openMemoryPortfolio(body: string, machine = 'this-device', now?: () => Date): Promise<Portfolio> {
	const database = new Database()
	await registerCrypto(database)
	await applySchema(database, PORTFOLIO_ID, body)
	return new Portfolio({ database, machine, ...(now ? { now } : {}) })
}

interface RecordRow {
	Kind: RecordKind
	Key: string
	Machine: string
	Value: string | null
	At: string
}

/** Each (kind, key)'s row set latest (then by the greater machine), less the removed ones. */
export function currentOf(all: readonly RecordRow[]): PartyRecord[] {
	const latest = new Map<string, RecordRow>()
	for (const row of all) {
		const id = `${row.Kind}\n${row.Key}`
		const held = latest.get(id)
		if (!held || row.At > held.At || (row.At === held.At && row.Machine > held.Machine)) latest.set(id, row)
	}
	return [...latest.values()]
		.filter((row): row is RecordRow & { Value: string } => row.Value !== null)
		.map(row => ({ kind: row.Kind, key: row.Key, value: row.Value }))
}
