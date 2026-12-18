/**
 * rates: the party's prices (story 41; `design/specs/domain/rules.md` § Prices), shapes and policy
 * shared by every implementation of the model.
 *
 * A price is what the party wants in one unit to give up one of another: directional, explicit,
 * expiring and signed. Value converts only at a signed, unexpired price for exactly that direction.
 * Every price, expired or not, serves the party's estimates.
 */
import type { Instant, Result, Unit, UnitAmount } from './types.js'
import type { HeldUnit } from './settings.js'

export interface Price {
	/** The unit given up. */
	give: Unit
	/** The unit taken for it. */
	receive: Unit
	/** How much of `give`, in its smallest parts, is given up for `receiveUnits`. */
	giveUnits: number
	/** How much of `receive`, in its smallest parts, is wanted for `giveUnits`. */
	receiveUnits: number
	/** After this nothing converts at it; it still serves an estimate, as last set. */
	expires: Instant
	setAt: Instant
	/** Signed by one of the party's owner keys, and the signature holds. */
	signed: boolean
}

/**
 * Where a price stands: `converts` (signed and current), `expired` (estimates only), or `unsigned`
 * (set where no owner key could sign it: estimates only).
 */
export type PriceState = 'converts' | 'expired' | 'unsigned'

export function priceState(price: Price, now: number = Date.now()): PriceState {
	if (Date.parse(price.expires) <= now) return 'expired'
	return price.signed ? 'converts' : 'unsigned'
}

/** A price as the party sets it: the model stamps and signs it. */
export type PriceDraft = Omit<Price, 'setAt' | 'signed'>

/** One conversion made at one of the party's prices (step 8). */
export interface Conversion {
	id: string
	from: string
	to: string
	fromAmount: UnitAmount
	toAmount: UnitAmount
	at: Instant
}

export interface RatesPage {
	prices: Price[]
	/** The units the party holds, priced or not: what a price can name. */
	held: HeldUnit[]
	/** Held units no price names at all: held, and outside everything (step 1). */
	unpriced: HeldUnit[]
	conversions: Conversion[]
}

/** What a screen can read and do about prices. Both the mock and the engine implement it. */
export interface RatesModel {
	readRates(): Promise<Result<RatesPage>>
	/** Step 7: set, or set again, the price for giving up `give` for `receive`; signed where it can be. */
	setPrice(draft: PriceDraft): Promise<Result<RatesPage>>
	/** Path G step 4: not pricing a direction one does not want to trade in. */
	clearPrice(give: string, receive: string): Promise<Result<RatesPage>>
}

/** The rule every implementation applies to a new price before keeping it. */
export function priceRefusal(draft: PriceDraft): string | undefined {
	if (draft.give.denom === draft.receive.denom) return 'A price names two different units.'
	if (!(draft.giveUnits > 0) || !(draft.receiveUnits > 0)) return 'Both sides of a price are more than nothing.'
	if (!Number.isInteger(draft.giveUnits) || !Number.isInteger(draft.receiveUnits)) return 'A price is in whole smallest parts.'
	return undefined
}

/**
 * The prices joining `unit` to `display`, for an estimate: the price for giving `unit` up in
 * `display`, the price for giving `display` up for `unit`, or both. Expired and unsigned ones too
 * (`rules.md` § Amounts): an estimate values, it converts nothing.
 */
export function pricesJoining(prices: readonly Price[], unit: Unit, display: Unit): Price[] {
	const sell = prices.find(p => p.give.denom === unit.denom && p.receive.denom === display.denom)
	const buy = prices.find(p => p.give.denom === display.denom && p.receive.denom === unit.denom)
	return [...(sell ? [sell] : []), ...(buy ? [buy] : [])]
}

/**
 * What `units` of `unit` come to in `display`, by the party's prices (`rules.md` § Amounts): at
 * the one price joining the two, or the average of the two where both directions are priced. In
 * `display`'s smallest parts, to the nearest; nothing where no price joins the two.
 */
export function estimate(prices: readonly Price[], units: number, unit: Unit, display: Unit): number | undefined {
	if (unit.denom === display.denom) return units
	// Each as display parts per unit part: selling gives up `giveUnits` of the unit for
	// `receiveUnits` of display; buying gives up `giveUnits` of display for `receiveUnits` of the unit.
	const rates = pricesJoining(prices, unit, display).map(p =>
		p.give.denom === unit.denom ? { num: p.receiveUnits, den: p.giveUnits } : { num: p.giveUnits, den: p.receiveUnits },
	)
	if (rates.length === 0) return undefined
	// Exactly: the average of units × num/den over the rates, as one fraction, rounded once.
	const den = rates.reduce((product, rate) => product * BigInt(rate.den), 1n) * BigInt(rates.length)
	const num = rates.reduce(
		(total, rate) => total + BigInt(units) * BigInt(rate.num) * (den / BigInt(rates.length) / BigInt(rate.den)),
		0n,
	)
	return Number((2n * num + den) / (2n * den))
}
