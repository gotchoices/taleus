import type { TraceEvent } from 'tallynet'
import { derivePhaseBoundaries, nextPhaseBoundary, phaseBoundaryTimes, prevPhaseBoundary, type PhaseBoundaries } from './phases.js'

// Hand fixtures with controlled per-event times, so stage ordering is exercised against known boundaries
// (clearer and more direct than reading a bundled sample trace's spread-out times).

/** A committing run: search (t1) → promise (t10) → vote (t20) → settle (t40), all four ascending. */
const committingEvents: TraceEvent[] = [
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 2, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
	{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
	{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
	{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'P' },
	{ time: 20, nodeId: 'm2', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX1', decision: 'C' },
	{ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'commit' },
]

/** A no-path run: discovery only, never reaches consensus. */
const noPathEvents: TraceEvent[] = [
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 2, nodeId: '1', sessionCode: 'S1', type: 'query-received', nonce: 'n0', depth: 1, round: 1 },
	{ time: 3, nodeId: '1', sessionCode: 'S1', type: 'candidate-pruned', nonce: 'n0', reason: 'max-depth' },
]

/** A void-before-vote run: a refusal (NP) settles the lift void before any voter-vote is ever cast. */
const voidBeforeVoteEvents: TraceEvent[] = [
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
	{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
	{ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX1', signatureType: 'NP' },
	{ time: 20, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX1', decision: 'void' },
]

/** A stalled run: a promise goes out but no `settled` ever arrives. */
const stalledEvents: TraceEvent[] = [
	{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n0', depth: 1, round: 1 },
	{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX1', to: 'm1', promiseCount: 1, commitCount: 0, ok: true },
]

describe('derivePhaseBoundaries', () => {
	it('a committing run returns all four stage times, ascending', () => {
		expect(derivePhaseBoundaries(committingEvents)).toEqual({ searchStart: 1, promiseStart: 10, voteStart: 20, settleTime: 40 })
	})

	it('a no-path run returns only searchStart', () => {
		expect(derivePhaseBoundaries(noPathEvents)).toEqual({ searchStart: 1 })
	})

	it('a void-before-vote run returns search + promise + settle but no voteStart', () => {
		expect(derivePhaseBoundaries(voidBeforeVoteEvents)).toEqual({ searchStart: 1, promiseStart: 10, settleTime: 20 })
	})

	it('a stalled run returns search + promise, no settle', () => {
		expect(derivePhaseBoundaries(stalledEvents)).toEqual({ searchStart: 1, promiseStart: 10 })
	})

	it('returns undefined for an empty event list', () => {
		expect(derivePhaseBoundaries([])).toBeUndefined()
	})

	it('takes the minimum per stage without assuming the list is sorted', () => {
		const shuffled = [...committingEvents].reverse()
		expect(derivePhaseBoundaries(shuffled)).toEqual({ searchStart: 1, promiseStart: 10, voteStart: 20, settleTime: 40 })
	})
})

describe('phaseBoundaryTimes', () => {
	it('returns the present boundaries sorted ascending, regardless of field order', () => {
		const boundaries: PhaseBoundaries = { searchStart: 50, settleTime: 5, promiseStart: 20 }
		expect(phaseBoundaryTimes(boundaries)).toEqual([5, 20, 50])
	})

	it('drops absent stages with no hole in the list', () => {
		const boundaries: PhaseBoundaries = { searchStart: 1, promiseStart: 10, settleTime: 20 }
		expect(phaseBoundaryTimes(boundaries)).toEqual([1, 10, 20])
	})
})

describe('nextPhaseBoundary / prevPhaseBoundary — clamping at the ends', () => {
	const boundaries = derivePhaseBoundaries(committingEvents) as PhaseBoundaries

	it('nextPhaseBoundary past the last boundary clamps to the last one (no overrun)', () => {
		expect(nextPhaseBoundary(boundaries, 100)).toBe(40)
	})

	it('prevPhaseBoundary before the first boundary clamps to the first one', () => {
		expect(prevPhaseBoundary(boundaries, -5)).toBe(1)
	})

	it('nextPhaseBoundary steps to the next boundary strictly after currentTime', () => {
		expect(nextPhaseBoundary(boundaries, 1)).toBe(10)
		expect(nextPhaseBoundary(boundaries, 10)).toBe(20)
	})

	it('prevPhaseBoundary steps to the previous boundary strictly before currentTime', () => {
		expect(prevPhaseBoundary(boundaries, 40)).toBe(20)
		expect(prevPhaseBoundary(boundaries, 20)).toBe(10)
	})
})

describe('nextPhaseBoundary / prevPhaseBoundary — a missing middle stage is skipped, never landed on', () => {
	// promise present, vote absent, settle present: [1, 10, 20].
	const boundaries = derivePhaseBoundaries(voidBeforeVoteEvents) as PhaseBoundaries

	it('steps search → promise → settle one boundary at a time, forward', () => {
		expect(nextPhaseBoundary(boundaries, 1)).toBe(10)
		expect(nextPhaseBoundary(boundaries, 10)).toBe(20)
		expect(nextPhaseBoundary(boundaries, 20)).toBe(20) // clamp: no boundary after settle
	})

	it('steps settle → promise → search one boundary at a time, backward', () => {
		expect(prevPhaseBoundary(boundaries, 20)).toBe(10)
		expect(prevPhaseBoundary(boundaries, 10)).toBe(1)
		expect(prevPhaseBoundary(boundaries, 1)).toBe(1) // clamp: no boundary before search
	})
})
