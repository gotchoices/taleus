/**
 * A party's prices (`design/specs/domain/rules.md` § Prices): what the party wants in one unit to give
 * up one of another. Directional and explicit — value converts from `give` to `receive` only at a
 * price set for exactly that direction, never through a third unit nor by turning a price around —
 * and expiring, and signed by one of the party's owner keys over {@link priceFields}.
 *
 * Kept in the party's portfolio (`portfolio.ts`, record kind `rate`), private to the party. The lift
 * agent reads them through {@link quotesFrom}, which answers the lift's `TermSource.quote` from
 * prices already checked: only a current, signed price converts.
 */
import { verify } from '../crypto/index.js'
import { fromText } from '../crypto/digest.js'
import type { RateQuote } from '../lifts/convert.js'

/** A unit as a price names it: its identifier and how many smallest parts make one. */
export interface PriceUnit {
	denom: string
	divisor: number
}

/** An owner's approval of a price: the owner key and its signature over {@link priceFields}. */
export interface PriceApproval {
	ownerKey: string
	signature: string
}

export interface Price {
	/** The unit given up. */
	give: PriceUnit
	/** The unit taken for it. */
	receive: PriceUnit
	/** How much of `give`, in its smallest parts, is given up for {@link receiveUnits}. */
	giveUnits: number
	/** How much of `receive`, in its smallest parts, is wanted for {@link giveUnits}. */
	receiveUnits: number
	/** After this instant (ISO) nothing converts at it. It still serves an estimate, as last set. */
	expires: string
	/** When it was set (ISO). */
	setAt: string
	/** Absent where nothing could sign it (no owner key on this machine): it then converts nothing. */
	approval?: PriceApproval
}

/** The action an owner approves when signing a price. */
export const PRICE_ACTION = 'price'

/** The portfolio record key of the price for giving up `give` for `receive`: one per direction. */
export function priceKey(give: string, receive: string): string {
	return `${give}>${receive}`
}

/** What an owner signs: the two units, the two amounts and the expiry, in this order. */
export function priceFields(price: Omit<Price, 'approval' | 'setAt'>): string[] {
	return [
		price.give.denom,
		String(price.give.divisor),
		price.receive.denom,
		String(price.receive.divisor),
		String(price.giveUnits),
		String(price.receiveUnits),
		price.expires,
	]
}

/**
 * Whether an approval's signature holds over `message`, the bytes the owner signed for this price's
 * {@link priceFields} (on a cadre, `buildExtensionApprovalMessage` of the portfolio). Whether its key
 * is one of the party's owner keys is the caller's to check. A malformed key or signature is false.
 */
export function approvalSignatureHolds(approval: PriceApproval, message: Uint8Array): boolean {
	try {
		return verify(fromText(approval.ownerKey), message, fromText(approval.signature))
	} catch {
		return false
	}
}

/** Whether a price may convert value now: signed, and not yet expired. Its signature is checked elsewhere. */
export function priceConverts(price: Price, now: Date): boolean {
	return price.approval !== undefined && Date.parse(price.expires) > now.getTime()
}

/**
 * The quote for converting at a price: value arrives in `receive` (the edge nearer the payer, `From`)
 * and leaves in `give` (the edge nearer the payee, `To`). A quote is stated per display unit —
 * `RateNum/RateDen` wholes of `From` per whole of `To` — so the price's smallest parts are scaled by
 * each unit's divisor, and the fraction reduced.
 */
export function quoteOf(price: Price): RateQuote {
	const num = BigInt(price.receiveUnits) * BigInt(price.give.divisor)
	const den = BigInt(price.giveUnits) * BigInt(price.receive.divisor)
	const common = gcd(num, den)
	return { fromDenom: price.receive.denom, toDenom: price.give.denom, rateNum: num / common, rateDen: den / common }
}

/**
 * The lift's `TermSource.quote`, answered from the party's prices: the quote to take value in
 * `fromDenom` and release it in `toDenom`, from the price for giving up `toDenom` for `fromDenom`, or
 * `null` where there is none that converts. `verified` holds only prices whose signature was checked
 * against the party's owner keys; expiry is judged at `now`, not at the date asked for.
 */
export function quotesFrom(
	verified: readonly Price[],
	now: () => Date,
): (fromDenom: string, toDenom: string, date: string) => RateQuote | null {
	return (fromDenom, toDenom) => {
		const price = verified.find(p => p.give.denom === toDenom && p.receive.denom === fromDenom)
		return price && priceConverts(price, now()) ? quoteOf(price) : null
	}
}

function gcd(a: bigint, b: bigint): bigint {
	let [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b]
	while (y !== 0n) [x, y] = [y, x % y]
	return x === 0n ? 1n : x
}
