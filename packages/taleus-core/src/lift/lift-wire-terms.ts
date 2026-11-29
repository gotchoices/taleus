/**
 * Wire-safe encoding of the Taleus `L`/`C` intent terms (src/lift/terms.ts) that ride inside a
 * TallyNet discovery message. TallyNet frames an edge's intent terms as JSON / DAG-CBOR
 * (src/transport/comms.ts, and the consensus record's `canonicalEncode`): JSON rejects EVERY
 * `bigint` (`JSON.stringify` throws), and DAG-CBOR encodes a `bigint` only within the 64-bit
 * integer range — a larger one is rejected by the dag-cbor codec. Yet `LiftTerms.freeUnits` /
 * `rewardedUnits` are `bigint` (exact, arbitrarily large; a route can cross large divisors), so the
 * wire form string-encodes exactly those two fields and decodes them back to `bigint` here, which
 * is safe on both encoders at any magnitude.
 *
 * This is the single encode/decode pair the binding reuses: the discovery adapter
 * (src/lift/discovery-adapter.ts) builds `L` link/query terms with it, and the consensus slice
 * (`tallynet-bind-engines`) reuses it at the DAG-CBOR record boundary. A missed encode corrupts a
 * capacity silently (a value over 2^53 loses precision as a JS number, or throws as a bigint), so
 * the round-trip is covered by a test whose `freeUnits` exceeds 2^53.
 */

import { mathEdge, type RouteMathEdge } from './discovery.js'
import type { LiftTerms, RateQuote } from './terms.js'

/**
 * The wire form of an `L`-intent edge's terms: {@link LiftTerms} with its two `bigint` capacity
 * fields decimal-string-encoded so the record round-trips through JSON and DAG-CBOR. Everything else
 * is already JSON-safe (strings/numbers).
 */
export interface WireLiftTerms {
	intent: 'L'
	denom: string
	divisor: number
	/** {@link LiftTerms.freeUnits} as a decimal integer string (JSON rejects any bigint; DAG-CBOR rejects one past 64-bit). */
	freeUnits: string
	/** {@link LiftTerms.rewardedUnits} as a decimal integer string. */
	rewardedUnits: string
	reward: number
	clutch: number
}

/** The wire form of a `C`-only (pure comms/relay) intent's terms — no capacity, no denomination. */
export interface WireCommsTerms {
	intent: 'C'
}

/** The adapter's TallyNet `TTerms`: the union TallyNet carries opaquely on every link/query intent. */
export type WireTerms = WireLiftTerms | WireCommsTerms

/** Encode an `L`-intent term record for the wire (bigint capacity fields → decimal strings). */
export function encodeLiftTerms(terms: LiftTerms): WireLiftTerms {
	return {
		intent: 'L',
		denom: terms.denom,
		divisor: terms.divisor,
		freeUnits: terms.freeUnits.toString(),
		rewardedUnits: terms.rewardedUnits.toString(),
		reward: terms.reward,
		clutch: terms.clutch,
	}
}

/** Decode an `L`-intent wire term record back to {@link LiftTerms} (decimal strings → bigint). */
export function decodeLiftTerms(wire: WireLiftTerms): LiftTerms {
	return {
		intent: 'L',
		denom: wire.denom,
		divisor: wire.divisor,
		freeUnits: parseUnits(wire.freeUnits, 'freeUnits'),
		rewardedUnits: parseUnits(wire.rewardedUnits, 'rewardedUnits'),
		reward: wire.reward,
		clutch: wire.clutch,
	}
}

/** Decode an `L`-intent wire term record straight onto the accumulator's math edge, attaching the boundary quote. */
export function decodeToMathEdge(wire: WireLiftTerms, convertQuote?: RateQuote | null): RouteMathEdge {
	return mathEdge(decodeLiftTerms(wire), convertQuote)
}

/**
 * The originator's target descriptor, carried as the query's `L` intent term: the payee edge's
 * denomination + divisor, plus the requested amount encoded into `freeUnits` (so the whole query is
 * self-describing on the wire). TallyNet never interprets it — it only steers the originator's own
 * hooks — and in this slice the hooks read only the `L` code's presence; the real amount/costing is
 * applied originator-side by {@link NegotiateCallbacks.negotiatePlan} from the Taleus `LiftQuery`.
 */
export function encodeQueryTerms(payeeDenom: string, payeeDivisor: number, amount: bigint): WireLiftTerms {
	return { intent: 'L', denom: payeeDenom, divisor: payeeDivisor, freeUnits: amount.toString(), rewardedUnits: '0', reward: 0, clutch: 0 }
}

/** Parse a decimal integer string to `bigint`, with a field-named error instead of `BigInt`'s opaque `SyntaxError`. */
function parseUnits(value: string, field: string): bigint {
	try {
		return BigInt(value)
	} catch {
		throw new Error(`lift-wire-terms: ${field} is not a decimal integer string: ${JSON.stringify(value)}`)
	}
}
