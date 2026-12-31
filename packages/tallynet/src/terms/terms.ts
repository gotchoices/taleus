/**
 * Standard lift terms: a tally's part in a route as an amount in that tally's unit. TallyNet's search and
 * settlement keep terms opaque (`TTerms`); this module is a set of terms, and the hooks over them, that a
 * tally-network host may use as they stand: what moves on each tally, in its own unit, converted at a
 * party's own rate where units differ, and charged for as MyCHIPs charges (`fees.ts`). The host supplies a
 * party's rates and room from wherever it keeps them; nothing here reads a tally.
 */
import type { RateQuote } from './convert.js'

/** The intent code standard lift terms are carried under on a route's links. */
export const LIFT_INTENT = 'L'

/** A unit of account: its identifier, and how many smallest parts make one. */
export interface Unit {
	readonly denom: string
	readonly divisor: number
}

/** What a route moves on one tally: a whole number of that tally's smallest parts. */
export interface LiftTerms extends Unit {
	readonly units: number
}

export const sameUnit = (a: Unit, b: Unit): boolean => a.denom === b.denom && a.divisor === b.divisor

/** A party's rate to take value in `fromDenom` and give it in `toDenom`, from its own prices; none, no conversion. */
export type Quote = (fromDenom: string, toDenom: string) => RateQuote | null
