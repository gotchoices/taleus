import { convertBoundary } from './convert.js'
import { intakeAt } from './fees.js'
import { amountsOnReturn, amountsSet, carried, offerIn, offerOut, offerToPayee } from './route.js'
import type { LiftTerms, Quote } from './terms.js'
import type { Plan } from '../discovery/types.js'

const CHIP = { denom: 'CHIP', divisor: 1000 }
const USD = { denom: 'iso4217:USD', divisor: 100 }
const landing: LiftTerms = { units: 5000, ...CHIP }
/** $2 a CHIP: take dollars in, give CHIP. */
const dollarsForChip: Quote = (from, to) => (from === USD.denom && to === CHIP.denom ? { fromDenom: from, toDenom: to, rateNum: 2n, rateDen: 1n } : null)

describe('standard terms on the way out', () => {
	it('offer the landing amount where the unit is the landing one and the partner has room for it', () => {
		expect(offerOut(CHIP, landing, undefined, 5000)).toEqual(landing)
		expect(offerOut(CHIP, landing, undefined, 4999)).toBeUndefined()
	})

	it('offer another unit with its amount left to set, where the party can convert into it and the partner has any room', () => {
		// The searcher, paying in dollars toward a payee wanting CHIP: some room is enough for now.
		expect(offerOut(USD, landing, undefined, 1)).toEqual({ units: 0, ...USD })
		expect(offerOut(USD, landing, undefined, 0)).toBeUndefined()
		// A party reached in dollars, giving CHIP: only at a rate it holds.
		expect(offerOut({ denom: 'CHIP', divisor: 1 }, landing, USD, 1, dollarsForChip)).toEqual({ units: 0, denom: 'CHIP', divisor: 1 })
		expect(offerOut({ denom: 'CHIP', divisor: 1 }, landing, USD, 1)).toBeUndefined()
	})

	it('from the payee’s end: the payee takes the landing amount, a party further up offers what it can convert from', () => {
		expect(offerToPayee(CHIP, landing, 5000)).toEqual(landing)
		expect(offerToPayee(USD, landing, 1_000_000)).toBeUndefined()
		expect(offerIn(USD, CHIP, 1, dollarsForChip)).toEqual({ units: 0, ...USD })
		expect(offerIn(USD, CHIP, 1)).toBeUndefined()
	})
})

describe('standard terms on the way back', () => {
	const free = intakeAt({ target: 1_000_000, bound: 1_000_000, reward: 0, balance: 0 })

	it('carry an amount across units at the party’s rate, rounding up so nobody is short', () => {
		expect(carried(dollarsForChip, USD, landing, 0, free)).toBe(1000n)
		expect(convertBoundary({ reqOut: 1n, rateNum: 1n, rateDen: 3n, divisorIn: 1, divisorOut: 1 })).toBe(1n)
	})

	it('set each party’s incoming amount from its outgoing one, with its fees, and drop a route it cannot carry', () => {
		const plan: Plan<LiftTerms, null> = {
			path: [
				{ nonce: 'ab', intents: { L: { units: 0, ...USD } } },
				{ nonce: 'bc', intents: { L: landing } },
			],
			members: [],
		}
		const charging = { intake: new Map([['ab', intakeAt({ target: 0, bound: 100_000, reward: 20_000, balance: 0 })]]), clutch: new Map([['bc', 10_000]]) }
		// B gives 5 CHIP (1% clutch: 5051 milliCHIP), converts at $2 (1011 cents), then its 2% reward: 1032.
		const set = amountsOnReturn<null>(charging, dollarsForChip)({ plan, inboundNonce: 'ab' })!
		expect(set.path.map((link) => link.intents.L.units)).toEqual([1032, 5000])
		expect(amountsSet(set)).toBe(true)
		expect(amountsSet(plan)).toBe(false)
		expect(amountsOnReturn<null>(charging)({ plan, inboundNonce: 'ab' })).toBeUndefined() // no rate: cannot carry
		expect(amountsOnReturn<null>(charging, dollarsForChip)({ plan })).toBe(plan) // the searcher sets nothing
	})
})
