/**
 * The **fast entity's tally store**: ONE shared `BalanceState` per tally index (the stock and foil endpoints
 * share a single record — a tally is one shared record, an in-process stand-in for a Sereus two-member strand;
 * see docs/design.md § Moving money on commit and `entity.ts`'s {@link TallyStore}). A committed lift is booked
 * into this store, gated per hop on both endpoints committing, and the changed directed capacity is projected
 * back into discovery. It is a tallysim concept (it uses `capacity.ts`), so it lives here and `tallynet` stays
 * independent of it. The manager's booker/projection — classified observer/setup by the node-isolation guard.
 */

import { applyLiftToBalance, capFoilToStock, capStockToFoil, type BalanceState } from '../capacity.js'
import type { Network } from '../model.js'
import type { TallyStore } from './entity.js'
import { finiteCap, type LiftTerms } from './terms.js'

/** The single lift intent code this tier books on (single-denomination; matches `harness.ts`'s `LIFT_CODE`). */
const LIFT_CODE = 'L'

/**
 * Build the {@link TallyStore} from a network's initial balances/limits: one shared {@link BalanceState} per
 * tally, seeded from the tally's own `balance`/limits. Built ONCE per run; from here on the balances live in the
 * store and the model's `network.tallies[*].balance` stays at its setup value (the immutable ground-truth view).
 */
export function buildTallyStore(network: Network): TallyStore {
	const records = new Map<number, BalanceState>()
	for (let t = 0; t < network.tallies.length; t++) {
		const { balance, stockCreditLimit, foilCreditLimit } = network.tallies[t]
		records.set(t, { balance, stockCreditLimit, foilCreditLimit })
	}
	const record = (tally: number): BalanceState => {
		const rec = records.get(tally)
		if (!rec) {
			throw new Error(`TallyStore: no record for tally ${tally}`)
		}
		return rec
	}
	return {
		record,
		book: (network, route, tallyPath, amount, committed) => bookInto(record, network, route, tallyPath, amount, committed),
		project: (_network, tally) => projectRecord(record(tally)),
	}
}

/**
 * Book a committed lift's hops into the shared records, gated per hop on BOTH endpoints having reached commit.
 * For each booked hop (tally `t = tallyPath[i]`, payer `route[i]`, payee `route[i+1]`) applies the signed flow
 * (`fromIsStock = stock === payer`) to the ONE record and asserts it stays within `[-foilCreditLimit,
 * stockCreditLimit]`. Returns the tally indices actually booked. A circular route repeats its origin; the
 * caller's `committed` closure dedupes the member check (`new Set(route)`), and each tally appears once in
 * `tallyPath`, so a loop nets to zero without double-booking.
 */
function bookInto(
	record: (tally: number) => BalanceState,
	network: Network,
	route: number[],
	tallyPath: number[],
	amount: number,
	committed: (entity: number) => boolean,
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
			throw new Error(`TallyStore.book: hop ${i} payer ${payer} is not an endpoint of tally ${t}`)
		}
		const rec = record(t)
		const fromIsStock = stock === payer
		applyLiftToBalance(rec, fromIsStock, amount)
		if (rec.balance < -rec.foilCreditLimit || rec.balance > rec.stockCreditLimit) {
			throw new Error(
				`TallyStore.book: tally ${t} balance ${rec.balance} out of bounds [${-rec.foilCreditLimit}, ${rec.stockCreditLimit}] after hop ${i}`,
			)
		}
		booked.push(t)
	}
	return booked
}

/**
 * The link's forward (`node1 = stock`) discovery terms derived from a tally's shared record: the directed
 * capacities the `capacity.ts` helpers compute, finite-capped exactly as `buildSimNetwork` does at construction.
 */
function projectRecord(record: BalanceState): Record<string, LiftTerms> {
	return { [LIFT_CODE]: { capFwd: finiteCap(capStockToFoil(record)), capBack: finiteCap(capFoilToStock(record)), amount: 0 } }
}
