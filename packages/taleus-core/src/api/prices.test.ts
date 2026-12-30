import { generateKeyPair, sign } from '../crypto/index.js'
import { convertBoundary } from '../lifts/convert.js'
import { toText } from '../crypto/digest.js'
import { approvalSignatureHolds, priceConverts, priceFields, quoteOf, quotesFrom, type Price } from './prices.js'

const USD = { denom: 'iso4217:USD', divisor: 100 }
const GB = { denom: 'goldback', divisor: 1000 }
const CHIP = { denom: 'CHIP', divisor: 1000 }
const NOW = () => new Date('2026-12-17T12:00:00Z')
const SIGNED = { ownerKey: 'k', signature: 's' }

/** Jan's price for a Goldback: $4.20 to give one up. */
const sellGoldback: Price = {
	give: GB,
	receive: USD,
	giveUnits: 1000,
	receiveUnits: 420,
	expires: '2026-12-24T12:00:00Z',
	setAt: '2026-12-17T11:00:00Z',
	approval: SIGNED,
}

test('a price is the quote for taking value in what it receives and releasing what it gives', () => {
	// $4.20 per Goldback: From = USD (taken in), To = Goldbacks (released), 21/5 dollars per Goldback.
	expect(quoteOf(sellGoldback)).toEqual({ fromDenom: 'iso4217:USD', toDenom: 'goldback', rateNum: 21n, rateDen: 5n })
})

test('the lift converts at exactly the price: one Goldback out needs $4.20 in', () => {
	const quote = quoteOf(sellGoldback)
	const reqIn = convertBoundary({ reqOut: 1000n, rateNum: quote.rateNum, rateDen: quote.rateDen, divisorIn: USD.divisor, divisorOut: GB.divisor })
	expect(reqIn).toBe(420n)
})

test('only the direction priced converts, and nothing through a third unit', () => {
	const quote = quotesFrom([sellGoldback], NOW)
	expect(quote('iso4217:USD', 'goldback', '2026-12-17')).not.toBeNull()
	// Not turned around: taking Goldbacks in for dollars was never priced.
	expect(quote('goldback', 'iso4217:USD', '2026-12-17')).toBeNull()
	// Not derived: no price between CHIP and Goldbacks, whatever else is priced.
	expect(quotesFrom([sellGoldback, { ...sellGoldback, give: CHIP }], NOW)('CHIP', 'goldback', '2026-12-17')).toBeNull()
})

test('an expired or unsigned price converts nothing', () => {
	expect(priceConverts({ ...sellGoldback, expires: '2026-12-17T11:59:59Z' }, NOW())).toBe(false)
	expect(priceConverts({ ...sellGoldback, approval: undefined }, NOW())).toBe(false)
	expect(quotesFrom([{ ...sellGoldback, approval: undefined }], NOW)('iso4217:USD', 'goldback', '2026-12-17')).toBeNull()
})

test('what is signed covers the units, both amounts and the expiry', () => {
	expect(priceFields(sellGoldback)).toEqual(['goldback', '1000', 'iso4217:USD', '100', '1000', '420', '2026-12-24T12:00:00Z'])
})

test("an approval holds only over the message its owner signed", () => {
	const owner = generateKeyPair()
	const message = new TextEncoder().encode(priceFields(sellGoldback).join('|'))
	const approval = { ownerKey: toText(owner.publicKey), signature: toText(sign(owner.secretKey, message)) }
	expect(approvalSignatureHolds(approval, message)).toBe(true)
	// The same signature over a changed price (a different amount) does not hold.
	const changed = new TextEncoder().encode(priceFields({ ...sellGoldback, receiveUnits: 1 }).join('|'))
	expect(approvalSignatureHolds(approval, changed)).toBe(false)
	expect(approvalSignatureHolds({ ...approval, signature: 'not base64url!' }, message)).toBe(false)
})
