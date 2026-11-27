/**
 * Per-node ledgers: each simulated node's **own** mirror of every tally it is party to, so a committed lift
 * is booked by the two endpoints into their own records rather than by a god-view edit of one shared balance
 * sheet. This is the tallysim side of the independent-nodes work — the ledger is a tallysim concept (it uses
 * `capacity.ts`), so it lives here and `tallynet` stays independent of it (docs/design.md § Node / manager
 * boundary).
 *
 * ── Why two entries per tally ───────────────────────────────────────────────────────────────────────────
 * A tally has two parties (stock `S`, foil `F`) who share ONE signed balance `b` (the units the foil owes the
 * stock). Each party keeps its own {@link LedgerEntry} for the tally; the two start identical (same `b`, same
 * limits — only `isStock` differs) and stay identical because both apply the SAME directed flow on a commit.
 * The per-node structure is the point: the balance lives in the endpoints, not in a central `Network.tallies`
 * mutation. The runner asserts the two mirrored entries still agree after every booking, so a direction/sign
 * bug surfaces as a disagreement rather than silently corrupting one side.
 *
 * ── Booking is gated on BOTH endpoints committing ───────────────────────────────────────────────────────
 * {@link bookCommit} books a hop's tally only when both its endpoints reached `commit`. In the all-cooperative
 * / void / pending cases every route node agrees, so this equals the old whole-route settle; in a partial
 * commit (a non-relayer stranding part of a line) it is what keeps the two mirrored entries in agreement and
 * models reality — a tally balance moves only when both parties hold the commit.
 */

import { applyLiftToBalance, capFoilToStock, capStockToFoil, type BalanceState } from '../capacity.js'
import type { Network } from '../model.js'
import { finiteCap, type LiftTerms } from './terms.js'

/** The single lift intent code this tier books on (single-denomination; matches `harness.ts`'s `LIFT_CODE`). */
const LIFT_CODE = 'L'

/**
 * One node's entry for a tally it is party to: its own mirror of the shared balance + the two credit limits,
 * plus which side of the tally this node is. Structurally a {@link BalanceState}, so the `capacity.ts` helpers
 * and {@link applyLiftToBalance} work on it directly, no cast.
 */
export interface LedgerEntry extends BalanceState {
	/** The tally index (into `network.tallies`) this entry mirrors. */
	tally: number
	/** `true` ⇒ this node is the tally's stock endpoint; `false` ⇒ the foil endpoint. */
	isStock: boolean
}

/** Per-node ledgers: entity id → (tally index → this node's entry for that tally). */
export type NodeLedgers = Map<number, Map<number, LedgerEntry>>

/** A per-node commit check for one lift: did entity `entity` reach `commit`? */
export type CommittedOf = (entity: number) => boolean

/**
 * Build the per-node ledgers from a network's initial balances/limits: for each tally `t`, the stock endpoint
 * gets an `{ isStock: true, … }` entry and the foil endpoint an `{ isStock: false, … }` entry, both starting
 * from the tally's own `balance`/limits. Built ONCE per run; from here on the balances live in the ledgers and
 * the model's `network.tallies[*].balance` stays at its setup value (the immutable ground-truth view).
 */
export function buildNodeLedgers(network: Network): NodeLedgers {
	const ledgers: NodeLedgers = new Map()
	const entryFor = (entity: number): Map<number, LedgerEntry> => {
		let byTally = ledgers.get(entity)
		if (!byTally) {
			byTally = new Map()
			ledgers.set(entity, byTally)
		}
		return byTally
	}
	for (let t = 0; t < network.tallies.length; t++) {
		const { stock, foil, balance, stockCreditLimit, foilCreditLimit } = network.tallies[t]
		entryFor(stock).set(t, { tally: t, isStock: true, balance, stockCreditLimit, foilCreditLimit })
		entryFor(foil).set(t, { tally: t, isStock: false, balance, stockCreditLimit, foilCreditLimit })
	}
	return ledgers
}

/** Entity `entity`'s ledger entry for tally `tally`, or throw if it is not a party to that tally. */
export function ledgerEntry(ledgers: NodeLedgers, entity: number, tally: number): LedgerEntry {
	const entry = ledgers.get(entity)?.get(tally)
	if (!entry) {
		throw new Error(`ledgerEntry: entity ${entity} has no ledger entry for tally ${tally}`)
	}
	return entry
}

/**
 * Book a committed lift's hops into both endpoints' per-node ledgers, gated per hop on BOTH endpoints having
 * reached commit. For each booked hop (tally `t = tallyPath[i]`, payer `route[i]`, payee `route[i+1]`) applies
 * the SAME signed flow to BOTH mirrored entries (`fromIsStock = stock === payer`), then asserts the two entries
 * still agree (balance + both limits) and that each stays within `[-foilCreditLimit, stockCreditLimit]`. A fire
 * here is a direction/sign/booking bug, not a legitimate partial commit (the gate excludes those). Returns the
 * tally indices actually booked, so the caller projects only those back into the live link terms.
 */
export function bookCommit(
	ledgers: NodeLedgers,
	network: Network,
	route: number[],
	tallyPath: number[],
	amount: number,
	committed: CommittedOf,
): number[] {
	const booked: number[] = []
	for (let i = 0; i < tallyPath.length; i++) {
		const t = tallyPath[i]
		const payer = route[i]
		const payee = route[i + 1]
		if (!committed(payer) || !committed(payee)) {
			continue // the balance moves only when both parties hold the commit
		}
		const { stock, foil } = network.tallies[t]
		if (stock !== payer && foil !== payer) {
			throw new Error(`bookCommit: hop ${i} payer ${payer} is not an endpoint of tally ${t}`)
		}
		const stockEntry = ledgerEntry(ledgers, stock, t)
		const foilEntry = ledgerEntry(ledgers, foil, t)
		const fromIsStock = stock === payer
		applyLiftToBalance(stockEntry, fromIsStock, amount)
		applyLiftToBalance(foilEntry, fromIsStock, amount)
		if (
			stockEntry.balance !== foilEntry.balance ||
			stockEntry.stockCreditLimit !== foilEntry.stockCreditLimit ||
			stockEntry.foilCreditLimit !== foilEntry.foilCreditLimit
		) {
			throw new Error(`bookCommit: tally ${t} parties disagree after booking (${stockEntry.balance} vs ${foilEntry.balance})`)
		}
		for (const entry of [stockEntry, foilEntry]) {
			if (entry.balance < -entry.foilCreditLimit || entry.balance > entry.stockCreditLimit) {
				throw new Error(
					`bookCommit: tally ${t} balance ${entry.balance} out of bounds [${-entry.foilCreditLimit}, ${entry.stockCreditLimit}] after hop ${i}`,
				)
			}
		}
		booked.push(t)
	}
	return booked
}

/**
 * The link's forward (`node1 = stock`) discovery terms derived from a tally's (agreeing) ledger entry: the
 * directed capacities the `capacity.ts` helpers compute from the balance, finite-capped exactly as
 * `buildSimNetwork` does at construction. The caller feeds this to `InMemoryNetwork.updateLinkTerms` so the
 * next query's discovery sees the balance change — the ledger, not a `network.tallies` mutation, is the source
 * of discovery capacity.
 */
export function projectTally(ledgers: NodeLedgers, network: Network, tally: number): Record<string, LiftTerms> {
	const { stock } = network.tallies[tally]
	const entry = ledgerEntry(ledgers, stock, tally)
	return { [LIFT_CODE]: { capFwd: finiteCap(capStockToFoil(entry)), capBack: finiteCap(capFoilToStock(entry)), amount: 0 } }
}
