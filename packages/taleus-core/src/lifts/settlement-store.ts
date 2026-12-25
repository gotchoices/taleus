/**
 * TallyNet's settlement store over the party's portfolio: what the party has verified and decided of
 * each lift, where every machine of the party reads it (docs/architecture.md § The cadre conducts a
 * lift). A lift's next step may run on any of the party's machines, and on a cadron each step runs
 * in a fresh sandbox, so nothing of a lift is kept in memory or on one machine.
 *
 * Each row carries the machine that wrote it (`schema/portfolio.qsql`), so the party's machines write
 * while apart and never conflict; every read folds the machines' rows.
 */
import type { Database } from '@quereus/quereus'
import { mergeProofFacts, type FactDelivery, type LiftRef, type ProofFact, type ReleaseEffect, type SettlementStore } from 'tallynet'
import { PORTFOLIO_ID } from '../api/portfolio.js'
import { rows } from '../store/strand.js'
import { decodeFact, decodeLift, decodeValue, encodeFact, encodeLift, encodeValue, factKeyOf } from './encoding.js'

/** The portfolio's schema, which every table below is in. */
const P = PORTFOLIO_ID

export interface PortfolioSettlementOptions {
	/** The portfolio's database (the extension's, on a cadre). */
	readonly database: Database
	/** The writing machine: its control peer id on a cadre. */
	readonly machine: string
	readonly now?: () => Date
}

export class PortfolioSettlementStore implements SettlementStore {
	constructor(private readonly options: PortfolioSettlementOptions) {}

	async getLiftRef(transactionCode: string): Promise<LiftRef | undefined> {
		const [row] = await this.read<{ Core: string }>(`select Core from ${P}.LiftCore where TransactionCode = ? limit 1`, [transactionCode])
		return row ? decodeLift(row.Core) : undefined
	}

	async saveLiftRef(liftRef: LiftRef): Promise<void> {
		const held = await this.read(`select 1 from ${P}.LiftCore where TransactionCode = ? and Machine = ?`, [liftRef.transactionCode, this.options.machine])
		if (held.length > 0) return
		await this.write(`insert into ${P}.LiftCore (TransactionCode, Machine, Core) values (?, ?, ?)`, [
			liftRef.transactionCode,
			this.options.machine,
			encodeLift(liftRef),
		])
	}

	/** Every machine's verified facts for the lift, as one set in TallyNet's merged order. */
	async getFacts(transactionCode: string): Promise<readonly ProofFact[]> {
		const held = await this.read<{ Fact: string }>(`select Fact from ${P}.LiftHeldFact where TransactionCode = ?`, [transactionCode])
		return mergeProofFacts(held.map(row => decodeFact(row.Fact)), [])
	}

	async saveFacts(transactionCode: string, facts: readonly ProofFact[]): Promise<void> {
		const mine = new Set(
			(await this.read<{ FactKey: string }>(`select FactKey from ${P}.LiftHeldFact where TransactionCode = ? and Machine = ?`, [transactionCode, this.options.machine])).map(
				row => row.FactKey,
			),
		)
		for (const fact of facts) {
			const factKey = factKeyOf(fact)
			if (mine.has(factKey)) continue
			mine.add(factKey)
			await this.write(`insert into ${P}.LiftHeldFact (TransactionCode, FactKey, Machine, Fact) values (?, ?, ?, ?)`, [
				transactionCode,
				factKey,
				this.options.machine,
				encodeFact(fact),
			])
		}
	}

	async getPeerDelivery(transactionCode: string, address: string): Promise<FactDelivery | undefined> {
		const [row] = await this.read<{ Delivery: string }>(
			`select Delivery from ${P}.LiftPeerDelivery where TransactionCode = ? and Address = ? order by At desc, Machine desc limit 1`,
			[transactionCode, address],
		)
		return row ? (decodeValue(row.Delivery) as FactDelivery) : undefined
	}

	async savePeerDelivery(transactionCode: string, address: string, delivery: FactDelivery): Promise<void> {
		await this.write(`insert or replace into ${P}.LiftPeerDelivery (TransactionCode, Address, Machine, Delivery, At) values (?, ?, ?, ?, ?)`, [
			transactionCode,
			address,
			this.options.machine,
			encodeValue(delivery),
			this.at(),
		])
	}

	/** First writer wins: a release is terminal, so one already held anywhere stands. */
	async setReleased(transactionCode: string, tally: string, effect: ReleaseEffect): Promise<void> {
		if ((await this.getReleaseDecision(transactionCode, tally)) !== undefined) return
		await this.write(`insert into ${P}.LiftRelease (TransactionCode, Tally, Machine, Effect, At) values (?, ?, ?, ?, ?)`, [
			transactionCode,
			tally,
			this.options.machine,
			effect,
			this.at(),
		])
	}

	async getReleaseDecision(transactionCode: string, tally: string): Promise<ReleaseEffect | undefined> {
		const [row] = await this.read<{ Effect: ReleaseEffect }>(
			`select Effect from ${P}.LiftRelease where TransactionCode = ? and Tally = ? order by At asc, Machine asc limit 1`,
			[transactionCode, tally],
		)
		return row?.Effect
	}

	async listLifts(): Promise<readonly string[]> {
		return (await this.read<{ TransactionCode: string }>(`select distinct TransactionCode from ${P}.LiftCore`)).map(row => row.TransactionCode)
	}

	private read<T>(sql: string, params: unknown[] = []): Promise<T[]> {
		return rows<T>(this.options.database, sql, params)
	}

	private async write(sql: string, params: unknown[]): Promise<void> {
		await this.options.database.exec(sql, params as never)
	}

	private at(): string {
		return (this.options.now?.() ?? new Date()).toISOString()
	}
}
