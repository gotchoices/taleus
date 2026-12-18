import { estimatePosition, UNPRICED, type PerUnitPosition } from './position.js'
import type { Price } from './rates.js'

const USD = { denom: 'iso4217:USD', divisor: 100 }
const CHIP = { denom: 'CHIP', divisor: 1000 }
const HOURS = { denom: 'cid:bafy-dave-hours', divisor: 60, label: 'Dave-hours' }

const holding = (unit: typeof USD & { label?: string }, owedToMe: number, owedByMe: number): PerUnitPosition => ({
	...unit,
	owedToMe: { units: owedToMe },
	owedByMe: { units: owedByMe },
	owedToMeBy: [],
	pledged: { units: 0 },
	undelivered: { units: 0 },
})
const price = (give: typeof USD, receive: typeof USD, giveUnits: number, receiveUnits: number, expires = '2026-12-31T00:00:00Z'): Price => ({
	give,
	receive,
	giveUnits,
	receiveUnits,
	expires,
	setAt: '2026-12-01T00:00:00Z',
	signed: true,
})

/** Giving up a CHIP for $1.58, and $1.46 to take one in. */
const sell = price(CHIP, USD, 1000, 158)
const buy = price(USD, CHIP, 146, 1000)

test('everything in the display unit is not estimated: the position is simply the position', () => {
	expect(estimatePosition([holding(USD, 22200, 4250)], [sell], USD.denom)).toBeNull()
})

test('owed and owing are each valued, at the average where both directions are priced, and traced', () => {
	const estimate = estimatePosition([holding(USD, 22200, 4250), holding(CHIP, 40_000, 12_500)], [sell, buy], USD.denom)
	// 40 CHIP at $1.52 is $60.80; 12.5 CHIP is $19.00.
	expect(estimate).toMatchObject({
		unit: USD.denom,
		divisor: 100,
		owedToMe: { units: 22200 + 6080 },
		owedByMe: { units: 4250 + 1900 },
		net: { units: 22200 + 6080 - 4250 - 1900 },
		covers: [USD.denom, CHIP.denom],
		excluded: [],
	})
	expect(estimate?.converted).toEqual([
		{ unit: CHIP, prices: [sell, buy], owedToMe: { units: 6080 }, owedByMe: { units: 1900 } },
	])
})

test('a unit no price joins is left out and named; an expired price still values', () => {
	const expired = price(CHIP, USD, 1000, 158, '2026-01-01T00:00:00Z')
	const estimate = estimatePosition([holding(USD, 100, 0), holding(CHIP, 1000, 0), holding(HOURS, 120, 0)], [expired], USD.denom)
	expect(estimate?.owedToMe.units).toBe(100 + 158)
	expect(estimate?.excluded).toEqual([{ denom: HOURS.denom, label: 'Dave-hours', reason: UNPRICED }])
})

test('the display unit need not be held: a price names it', () => {
	const estimate = estimatePosition([holding(CHIP, 40_000, 0)], [sell], USD.denom)
	expect(estimate).toMatchObject({ unit: USD.denom, divisor: 100, owedToMe: { units: 6320 }, covers: [CHIP.denom] })
})

test('nothing valued in the display unit is no estimate', () => {
	expect(estimatePosition([holding(CHIP, 40_000, 0), holding(HOURS, 60, 0)], [], USD.denom)).toBeNull()
})
