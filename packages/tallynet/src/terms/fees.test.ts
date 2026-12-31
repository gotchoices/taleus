import { grossUp, takeIn } from './fees.js'

describe('lift fees', () => {
	it('grosses up so 1 − rate of what arrives is what passes on, rounded up', () => {
		expect(grossUp(5000n, 0)).toBe(5000n)
		expect(grossUp(5000n, 10_000)).toBe(5051n) // 1%: 5050.5… up
		expect(grossUp(98n, 20_000)).toBe(100n) // 2%: 100 in, 98 on
	})

	it('takes less where the rate is negative: the party pays to carry', () => {
		expect(grossUp(102n, -20_000)).toBe(100n)
	})

	it('passes nothing on at a rate of one whole or more', () => {
		expect(grossUp(1n, 1_000_000)).toBeUndefined()
		expect(grossUp(1n, 1_500_000)).toBeUndefined()
	})

	it('takes in free up to the target, then charges the reward on the rest, within the bound', () => {
		const intake = { free: 1000, rewarded: 9000, rewardPpm: 20_000 }
		expect(takeIn(800n, intake)).toBe(800n)
		expect(takeIn(1000n, intake)).toBe(1000n)
		expect(takeIn(1980n, intake)).toBe(2000n) // 1000 free, 980 on after 2% of 1000
		expect(takeIn(10_000n, intake)).toBeUndefined() // the 9000 beyond the target would need 9184
	})
})
