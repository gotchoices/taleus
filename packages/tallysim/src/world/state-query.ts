/**
 * The `query` readers: answer a {@link World} client's `query { what, id }` by reading the **completed
 * internal run's** authoritative state. Stepping is presentation only — the recorded-trace cursor never
 * produces intermediate authoritative ledger states — so every numeric answer here is end-of-run (the one
 * attempt the World just ran to completion). None of these ever throws; a degenerate input (before any
 * `generate`, an id out of range, a sub-two-entity network) yields a zeroed/empty answer. See
 * `docs/design.md` § Control / the command set.
 *
 * The readers are pure functions over the World's own observer state (the shared tally store, the discovery
 * outcome, the settled lift, the recorded trace) — the booker/projection view, not a node-runtime read — so
 * they stay on the observer/setup side of the node-isolation seam.
 */

import type { TraceEvent } from 'tallynet'
import { capFoilToStock, capStockToFoil } from '../capacity.js'
import { type Network, networkToSerialized, type SerializedNetwork } from '../model.js'
import type { LiftResult } from '../sim/consensus-harness.js'
import { analyzeLift, type ConsensusLiftMetrics } from '../sim/consensus-metrics.js'
import type { QueryOutcome } from '../sim/harness.js'
import type { TallyStore } from '../sim/entity.js'
import { analyzeQuery, type ProtocolQueryResult } from '../sim/protocol-metrics.js'
import type { TraceLiftEntry } from '../sim/trace-format.js'

/** One tally an entity is party to, as the shared tally record shows it. */
export interface EntityTallyView {
	tally: number
	/** `true` ⇒ this entity is the tally's stock endpoint; `false` ⇒ the foil endpoint. */
	isStock: boolean
	balance: number
	stockCreditLimit: number
	foilCreditLimit: number
}

/** `query entity`: an entity's view of every tally it is party to (empty before `generate` / out of range). */
export interface EntityAnswer {
	what: 'entity'
	entity: number
	tallies: EntityTallyView[]
}

/** `query tally`: a tally's balance and both directed capacities (zeroed out of range). */
export interface TallyAnswer {
	what: 'tally'
	tally: number
	stock: number
	foil: number
	balance: number
	/** `capStockToFoil` = `balance + foilCreditLimit` (value flowing stock → foil). */
	capStockToFoil: number
	/** `capFoilToStock` = `stockCreditLimit − balance` (value flowing foil → stock). */
	capFoilToStock: number
}

/**
 * The payer/recipient/amount/depth/shape of one payment attempt — the fields a `startPayment` set, which
 * `query payment` echoes back whenever an attempt is active. {@link import('./world.js')}'s private
 * `PaymentAttempt` matches this shape (it is what the World holds and passes in).
 */
export interface PaymentAttemptView {
	from: number
	to: number
	amount: number
	depth: number
	shape: 'linear' | 'circular'
}

/** `query payment`: the current attempt's status (inactive before any `startPayment`). */
export interface PaymentAnswer {
	what: 'payment'
	/** Whether a payment attempt is set (a `startPayment` has run). */
	active: boolean
	/** Whether discovery found a route (`outcome.found`). */
	found: boolean
	/**
	 * The attempt's payer/recipient/amount/depth/shape — present whenever `active` is true, absent when inactive.
	 * The one channel over which a late / foreign-driven client recovers the attempt inputs it never dispatched
	 * (the `startPayment` `CommandResult` echoes no params): the viewer's live adapter folds these into its
	 * `queryParams` after a foreign `startPayment` to rebuild the found-route inputs and the trace header's query.
	 * `to === from` for a circular self-payment (the World sets it so at `startPayment`).
	 */
	from?: number
	to?: number
	amount?: number
	depth?: number
	shape?: 'linear' | 'circular'
	/** The settled plan index, once `proceed` ran. */
	chosenPlanIndex?: number
	/** The settled lift outcome, once `proceed` ran. */
	outcome?: 'commit' | 'void' | 'pending'
	/** The void/pending reason, once `proceed` ran and the lift did not commit. */
	reason?: string
	/**
	 * The settled lift's trace-header entry (transaction code, route, tally path, member keys), once `proceed` ran —
	 * the same entry `save trace` writes into the header's `lifts`. A live client needs it to place the lift's
	 * consensus events (the viewer binds its settlement animation to it), since events carry member keys only.
	 */
	lift?: TraceLiftEntry
	/**
	 * Set when a re-run after a fault injection could no longer settle the caller's chosen plan index (e.g. the
	 * fault shrank the plan set below that index), so the attempt is unsettled with a clear reason rather than
	 * silently settling a different route.
	 */
	settleError?: string
}

/** `query metrics`: the per-query and (once settled) per-lift metrics for the attempt. */
export interface MetricsAnswer {
	what: 'metrics'
	query?: ProtocolQueryResult
	lift?: ConsensusLiftMetrics
}

/** `query network`: the installed network in its serialised (JSON-safe) form (absent before any `generate` / `load`). */
export interface NetworkAnswer {
	what: 'network'
	/**
	 * The installed network, serialised — the SAME bytes `snapshot()` / `save` produce (`networkToSerialized`
	 * maps an unlimited tally's `Infinity` limit to the `null` sentinel JSON can carry). **Absent** before any
	 * `generate` / `load`, so a client that reads the network back before installing one gets no network rather
	 * than an empty object that would decode to a zero-entity net.
	 */
	network?: SerializedNetwork
}

/** The `query` answer union, discriminated by `what`. */
export type QueryAnswer = EntityAnswer | TallyAnswer | PaymentAnswer | MetricsAnswer | NetworkAnswer

/**
 * `query entity`: the entity's view of each tally it is party to (one shared record per tally), sorted by tally
 * index. Enumerates the entity's tallies off the network so the output is identical to the old per-entity map
 * iteration — same tallies, same numbers, now read from the one shared record rather than the entity's own mirror.
 */
export function queryEntity(store: Pick<TallyStore, 'record'> | undefined, network: Network | undefined, id: number): EntityAnswer {
	const answer: EntityAnswer = { what: 'entity', entity: id, tallies: [] }
	if (store === undefined || network === undefined || id < 0 || id >= network.entityCount) {
		return answer
	}
	for (let t = 0; t < network.tallies.length; t++) {
		const { stock, foil } = network.tallies[t]
		if (stock !== id && foil !== id) {
			continue
		}
		const rec = store.record(t)
		answer.tallies.push({
			tally: t,
			isStock: stock === id,
			balance: rec.balance,
			stockCreditLimit: rec.stockCreditLimit,
			foilCreditLimit: rec.foilCreditLimit,
		})
	}
	answer.tallies.sort((a, b) => a.tally - b.tally)
	return answer
}

/** `query tally`: a tally's balance + both directed capacities, read off the one shared record for that tally. */
export function queryTally(store: Pick<TallyStore, 'record'> | undefined, network: Network | undefined, id: number): TallyAnswer {
	if (store === undefined || network === undefined || id < 0 || id >= network.tallies.length) {
		return { what: 'tally', tally: id, stock: 0, foil: 0, balance: 0, capStockToFoil: 0, capFoilToStock: 0 }
	}
	const { stock, foil } = network.tallies[id]
	const rec = store.record(id)
	return {
		what: 'tally',
		tally: id,
		stock,
		foil,
		balance: rec.balance,
		capStockToFoil: capStockToFoil(rec),
		capFoilToStock: capFoilToStock(rec),
	}
}

/** `query payment`: the current attempt's found/chosen/outcome status (end-of-run; no attempt ⇒ inactive). */
export function queryPayment(
	attempt: PaymentAttemptView | undefined,
	outcome: Pick<QueryOutcome, 'found'> | undefined,
	lift: LiftResult | undefined,
	chosenPlanIndex: number | undefined,
	trace: readonly TraceEvent[],
	settleError?: string,
	liftEntry?: TraceLiftEntry,
): PaymentAnswer {
	if (attempt === undefined) {
		return { what: 'payment', active: false, found: false }
	}
	// Echo the attempt inputs (from/to/amount/depth/shape) whenever active — the one channel a foreign-driven or
	// late-attaching client has to recover the `startPayment` params it never dispatched.
	const answer: PaymentAnswer = {
		what: 'payment',
		active: true,
		found: outcome?.found ?? false,
		from: attempt.from,
		to: attempt.to,
		amount: attempt.amount,
		depth: attempt.depth,
		shape: attempt.shape,
	}
	if (chosenPlanIndex !== undefined) {
		answer.chosenPlanIndex = chosenPlanIndex
	}
	if (lift !== undefined) {
		answer.outcome = lift.outcome
		const reason = analyzeLift(trace, lift).voidReason
		if (reason !== undefined) {
			answer.reason = reason
		}
	}
	if (liftEntry !== undefined) {
		answer.lift = liftEntry
	}
	if (settleError !== undefined) {
		answer.settleError = settleError
	}
	return answer
}

/**
 * `query network`: the installed network in its serialised form — the SAME bytes `snapshot()` / `save` emit
 * (`networkToSerialized` maps an unlimited tally's `Infinity` limit to the `null` sentinel JSON can carry, so a
 * round-trip through `networkFromSerialized` reproduces the same network). `network` is absent before any
 * `generate` / `load`, mirroring the other readers' degenerate-input behaviour (not an error, not an empty net).
 */
export function queryNetwork(network: Network | undefined): NetworkAnswer {
	if (network === undefined) {
		return { what: 'network' }
	}
	return { what: 'network', network: networkToSerialized(network) }
}

/**
 * `query metrics`: the per-query protocol metrics (when discovery ran) and the per-lift consensus metrics (when
 * a lift settled). `routeExists` is the oracle verdict the caller computed (only when the payment's
 * amount is positive and its ids are in range), so this reader never divides by a degenerate attempt.
 */
export function queryMetrics(
	trace: readonly TraceEvent[],
	outcome: QueryOutcome | undefined,
	routeExists: boolean,
	timing: { startMs: number; endMs: number } | undefined,
	lift: LiftResult | undefined,
): MetricsAnswer {
	const answer: MetricsAnswer = { what: 'metrics' }
	if (outcome !== undefined && timing !== undefined) {
		answer.query = analyzeQuery(trace, outcome, routeExists, timing)
	}
	if (lift !== undefined) {
		// NOTE: called with no booking report, so the Records fields (recordedCount / pendingCount /
		// pendingProtocolFailure / pendingBothAbsent) read 0 under the World even for a committed lift. Fine for now —
		// the World surfaces no Records metric and part 2 scopes out World changes; thread a BookingReport here (the one
		// `bookCommittedLift` returns) when the World needs Records numbers.
		answer.lift = analyzeLift(trace, lift)
	}
	return answer
}
