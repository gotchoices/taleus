/**
 * A party's tallies as a lift's medium (docs/architecture.md § The tally strand is the protocol).
 *
 * A lift travels only between tally partners: what TallyNet would "send" to a partner is recorded
 * on the tally the two share, and what the partner records there arrives on this party's next step.
 * A lift names each tally by a per-session nonce (`makeNonce(sessionCode, linkId)`); a party knows
 * which of its tallies are in a lift by making the nonce for each and finding it in the lift's route.
 */
import { makeNonce, type FactDelivery, type LiftRef, type ProofFact } from 'tallynet'
import type { RowWrite } from '../store/strand.js'
import { recordLift, recordLiftFact } from '../tally/lifts.js'
import { decodeFact, decodeLift, encodeFact, encodeLift, factKeyOf } from './encoding.js'

/** One of the party's tallies, as its lift work sees it. */
export interface LiftTally {
	/** The tally's id (its CID): the link id the lift's nonces are made from. */
	readonly id: string
	/** The side this party holds on it. */
	readonly side: 'S' | 'F'
	read<T>(sql: string, params?: unknown[]): Promise<T[]>
	write(rows: RowWrite[]): Promise<void>
}

/**
 * The lift's immutable core out of a fuller record (a resource hook is handed TallyNet's record):
 * exactly the fields a core has, an absent one left out, so it encodes as the core TallyNet sends.
 */
export function liftRefOf(record: LiftRef & Record<string, unknown>): LiftRef {
	const keys = ['transactionCode', 'sessionCode', 'topology', 'method', 'ruleSet', 'ruleSetValues', 'linksRoot'] as const
	return Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]])) as LiftRef
}

/** The rows that put a lift's core on a tally, when the tally does not hold it yet. */
export async function liftRowsFor(tally: LiftTally, liftRef: LiftRef): Promise<RowWrite[]> {
	const held = await tally.read('select 1 from App.Lift where TransactionCode = ?', [liftRef.transactionCode])
	return held.length > 0 ? [] : [recordLift({ transactionCode: liftRef.transactionCode, ruleSet: liftRef.ruleSet, core: encodeLift(liftRef) })]
}

/** The party's tallies in `liftRef`, each with the nonce the lift names it by. */
export function talliesIn(tallies: readonly LiftTally[], liftRef: LiftRef): { nonce: string; tally: LiftTally }[] {
	return tallies
		.map(tally => ({ nonce: makeNonce(liftRef.sessionCode, tally.id), tally }))
		.filter(({ nonce }) => nonce in liftRef.topology.links)
}

/** The party's tally the lift names `nonce`, if it is one of the party's. */
export function tallyFor(tallies: readonly LiftTally[], liftRef: LiftRef, nonce: string): LiftTally | undefined {
	return talliesIn(tallies, liftRef).find(entry => entry.nonce === nonce)?.tally
}

/**
 * Record a delivery on a tally: the lift's core if the tally does not hold it yet, and each fact it
 * does not hold. Recording what is already there writes nothing, so a step that runs twice records
 * once.
 */
export async function recordDelivery(tally: LiftTally, delivery: FactDelivery): Promise<void> {
	const transactionCode = delivery.liftRef.transactionCode
	const held = new Set(
		(await tally.read<{ FactKey: string }>('select FactKey from App.LiftFact where TransactionCode = ?', [transactionCode])).map(r => r.FactKey),
	)
	const rows: RowWrite[] = await liftRowsFor(tally, delivery.liftRef)
	for (const fact of delivery.facts) {
		const factKey = factKeyOf(fact)
		if (held.has(factKey)) continue
		held.add(factKey)
		rows.push(recordLiftFact({ transactionCode, factKey, fact: encodeFact(fact) }))
	}
	if (rows.length > 0) await tally.write(rows)
}

/** What a tally holds of a lift, as a delivery to take in; none when the tally does not hold the lift. */
export async function deliveryOn(tally: LiftTally, transactionCode: string): Promise<FactDelivery | undefined> {
	const [lift] = await tally.read<{ Core: string }>('select Core from App.Lift where TransactionCode = ?', [transactionCode])
	if (!lift) return undefined
	const facts = await tally.read<{ Fact: string }>('select Fact from App.LiftFact where TransactionCode = ?', [transactionCode])
	return { liftRef: decodeLift(lift.Core), facts: facts.map(row => decodeFact(row.Fact)) as ProofFact[] }
}

/** The keys of every fact of the lift on this tally: the proof an outcome recorded there cites. */
export async function factKeysOn(tally: LiftTally, transactionCode: string): Promise<string[]> {
	const rows = await tally.read<{ FactKey: string }>('select FactKey from App.LiftFact where TransactionCode = ? order by FactKey', [transactionCode])
	return rows.map(row => row.FactKey)
}
