import { DEFAULT_PROPERTIES, MIX_SUM_TOLERANCE, type EntityProperties } from './model.js'

describe('DEFAULT_PROPERTIES', () => {
	it('is a complete, neutral set of economic defaults (one per non-provenance field)', () => {
		expect(DEFAULT_PROPERTIES).toEqual({
			reach: 0.5,
			creditGiven: 0,
			creditTaken: 0,
			incomePerPeriod: 0,
			incomePattern: 'steady',
			incomePeriod: 1,
			spendPerPeriod: 0,
			savingShare: 0,
			repeatShare: 0,
			paymentSizeMean: 0,
			paymentSizeSpread: 0,
			timing: 'debit',
			clearing: { target: 0, bound: 0, reward: 0, clutch: 0, joinsOthers: false },
			availabilityShare: 1,
			voterRole: 'self',
			hostility: 'none',
		})
	})

	it('spreads into a complete EntityProperties once a profile name is supplied', () => {
		// This line only compiles if DEFAULT_PROPERTIES covers every EntityProperties field except `profile`
		// — the compile-time half of the completeness guarantee the Omit<> annotation enforces.
		const drawn: EntityProperties = { profile: 'worker', ...DEFAULT_PROPERTIES }
		expect(drawn.profile).toBe('worker')
		expect(drawn.reach).toBe(0.5)
		expect(drawn.clearing.joinsOthers).toBe(false)
	})

	it('zeroes every value that drives the economy, so an omitting profile is a no-op there', () => {
		expect(DEFAULT_PROPERTIES.creditGiven).toBe(0)
		expect(DEFAULT_PROPERTIES.creditTaken).toBe(0)
		expect(DEFAULT_PROPERTIES.incomePerPeriod).toBe(0)
		expect(DEFAULT_PROPERTIES.spendPerPeriod).toBe(0)
		expect(DEFAULT_PROPERTIES.savingShare).toBe(0)
		expect(DEFAULT_PROPERTIES.repeatShare).toBe(0)
		expect(DEFAULT_PROPERTIES.paymentSizeMean).toBe(0)
		expect(DEFAULT_PROPERTIES.paymentSizeSpread).toBe(0)
		expect(DEFAULT_PROPERTIES.clearing).toEqual({ target: 0, bound: 0, reward: 0, clutch: 0, joinsOthers: false })
		expect(DEFAULT_PROPERTIES.hostility).toBe('none')
	})

	it('defaults availability to always-online and income to every period', () => {
		expect(DEFAULT_PROPERTIES.availabilityShare).toBe(1)
		expect(DEFAULT_PROPERTIES.incomePeriod).toBe(1)
	})
})

describe('MIX_SUM_TOLERANCE', () => {
	it('is the small slack a hand-edited mix may stray from 1', () => {
		expect(MIX_SUM_TOLERANCE).toBe(0.001)
	})
})
