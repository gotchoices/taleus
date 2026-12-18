import { estimate, priceState, type Price } from './rates.js'

const USD = { denom: 'iso4217:USD', divisor: 100 }
const CHIP = { denom: 'CHIP', divisor: 1000 }
const NOW = Date.parse('2026-09-07T12:00:00Z')

const sell: Price = { give: CHIP, receive: USD, giveUnits: 1000, receiveUnits: 158, expires: '2026-09-14T00:00:00Z', setAt: '2026-09-06T00:00:00Z', signed: true }
const buy: Price = { give: USD, receive: CHIP, giveUnits: 146, receiveUnits: 1000, expires: '2026-09-14T00:00:00Z', setAt: '2026-09-06T00:00:00Z', signed: true }

test('an estimate uses the one price set, or the average of the two directions', () => {
	// 40 CHIP: $63.20 at the selling price, $58.40 at the buying price, $60.80 averaged.
	expect(estimate([sell], 40_000, CHIP, USD)).toBe(6320)
	expect(estimate([buy], 40_000, CHIP, USD)).toBe(5840)
	expect(estimate([sell, buy], 40_000, CHIP, USD)).toBe(6080)
})

test('an estimate needs a price joining the two units, and a unit is its own estimate', () => {
	expect(estimate([sell], 40_000, { denom: 'goldback', divisor: 1000 }, USD)).toBeUndefined()
	expect(estimate([], 1234, USD, USD)).toBe(1234)
})

test('an expired price still serves an estimate; only a signed, current one converts', () => {
	const expired = { ...sell, expires: '2026-09-01T00:00:00Z' }
	expect(priceState(expired, NOW)).toBe('expired')
	expect(estimate([expired], 40_000, CHIP, USD)).toBe(6320)
	expect(priceState({ ...sell, signed: false }, NOW)).toBe('unsigned')
	expect(priceState(sell, NOW)).toBe('converts')
})
