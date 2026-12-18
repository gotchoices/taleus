import { DEFAULT_CONSENSUS_METHOD, settlesUnder, type ConsensusMethod } from './types.js'

describe('settlesUnder (the shared settlement-math helper)', () => {
	const half = DEFAULT_CONSENSUS_METHOD // 1/2 → plain strict majority

	it('a majority of zero never settles (the isConsensus(0,0) guard, at the helper level)', () => {
		// getRecordState rejects an empty voter set before calling this, but lock the invariant here too:
		// 0*2 > 0 is false, so no count can settle against zero total weight.
		expect(settlesUnder(half, 0, 0)).toBe(false)
	})

	it('1 voter: a single vote settles (majority of one)', () => {
		expect(settlesUnder(half, 1, 1)).toBe(true)
		expect(settlesUnder(half, 0, 1)).toBe(false)
	})

	it('2 voters: a 1-vote tie never settles; both do', () => {
		expect(settlesUnder(half, 1, 2)).toBe(false) // even split — neither side wins
		expect(settlesUnder(half, 2, 2)).toBe(true)
	})

	it('3 voters: 2 of 3 settles, 1 of 3 does not', () => {
		expect(settlesUnder(half, 2, 3)).toBe(true)
		expect(settlesUnder(half, 1, 3)).toBe(false)
	})

	it('a raised threshold (2/3) only ever raises the bar', () => {
		const twoThirds: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 }
		// 3 voters: a plain majority is 2, but 2/3 threshold needs count*3 >= 2*3 → count >= 2, still 2.
		expect(settlesUnder(twoThirds, 2, 3)).toBe(true)
		// 5 voters: strict majority is 3, but 2/3 needs count*3 >= 2*5 → count >= 10/3 → count >= 4.
		expect(settlesUnder(twoThirds, 3, 5)).toBe(false)
		expect(settlesUnder(twoThirds, 4, 5)).toBe(true)
	})

	it('unanimity (1/1, the top of the valid range) needs every voter', () => {
		const all: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 1 }
		// 3 voters: a plain majority is 2, but 1/1 needs count*1 >= 1*3 → count >= 3.
		expect(settlesUnder(all, 2, 3)).toBe(false)
		expect(settlesUnder(all, 3, 3)).toBe(true)
	})
})
