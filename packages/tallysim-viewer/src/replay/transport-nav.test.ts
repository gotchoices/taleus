import type { PhaseBoundaries } from '../core/phases.js'
import type { TimeBounds } from './clock.js'
import { nextEventTimeAfter, phaseSegmentsOf, prevEventTimeBefore } from './transport-nav.js'

describe('nextEventTimeAfter', () => {
	const times = [1, 3, 5, 7]

	it('returns the first event time strictly greater than t', () => {
		expect(nextEventTimeAfter(times, 0)).toBe(1)
		expect(nextEventTimeAfter(times, 1)).toBe(3) // strict: sitting on a stop steps to the next
		expect(nextEventTimeAfter(times, 4)).toBe(5)
	})

	it('clamps to the last time when t is at or past the end (never runs off)', () => {
		expect(nextEventTimeAfter(times, 7)).toBe(7)
		expect(nextEventTimeAfter(times, 99)).toBe(7)
	})

	it('returns t unchanged for an empty list', () => {
		expect(nextEventTimeAfter([], 4)).toBe(4)
	})
})

describe('prevEventTimeBefore', () => {
	const times = [1, 3, 5, 7]

	it('returns the last event time strictly less than t', () => {
		expect(prevEventTimeBefore(times, 8)).toBe(7)
		expect(prevEventTimeBefore(times, 5)).toBe(3) // strict: sitting on a stop steps to the previous
		expect(prevEventTimeBefore(times, 4)).toBe(3)
	})

	it('clamps to the first time when t is at or before the start', () => {
		expect(prevEventTimeBefore(times, 1)).toBe(1)
		expect(prevEventTimeBefore(times, -5)).toBe(1)
	})

	it('returns t unchanged for an empty list', () => {
		expect(prevEventTimeBefore([], 4)).toBe(4)
	})
})

describe('phaseSegmentsOf', () => {
	const bounds: TimeBounds = { min: 0, max: 100 }

	it('returns [] when there are no boundaries', () => {
		expect(phaseSegmentsOf(undefined, bounds)).toEqual([])
	})

	it('maps each present stage onto [start, end] fractions, the last running to bounds.max', () => {
		const boundaries: PhaseBoundaries = { searchStart: 0, promiseStart: 40, voteStart: 60, settleTime: 90 }
		expect(phaseSegmentsOf(boundaries, bounds)).toEqual([
			{ stage: 'search', start: 0, end: 0.4 },
			{ stage: 'promise', start: 0.4, end: 0.6 },
			{ stage: 'vote', start: 0.6, end: 0.9 },
			{ stage: 'settle', start: 0.9, end: 1 },
		])
	})

	it('omits stages the run never reached (a discovery-only run is search alone, full width)', () => {
		const boundaries: PhaseBoundaries = { searchStart: 0 }
		expect(phaseSegmentsOf(boundaries, bounds)).toEqual([{ stage: 'search', start: 0, end: 1 }])
	})

	it('names present stages honestly in equal widths on a zero-span trace (all events at one time)', () => {
		// A zero-span trace (bounds.max <= bounds.min — e.g. a hand-built or degenerate fixture) collapses the fractions.
		const zero: TimeBounds = { min: 0, max: 0 }
		const boundaries: PhaseBoundaries = { searchStart: 0, promiseStart: 0, voteStart: 0, settleTime: 0 }
		expect(phaseSegmentsOf(boundaries, zero)).toEqual([
			{ stage: 'search', start: 0, end: 0.25 },
			{ stage: 'promise', start: 0.25, end: 0.5 },
			{ stage: 'vote', start: 0.5, end: 0.75 },
			{ stage: 'settle', start: 0.75, end: 1 },
		])
	})

	it('labels segments from the named fields, so a reordered trace keeps stage labels (width clamps to 0)', () => {
		// A malformed/reordered trace: voteStart lands before promiseStart in time. The labels follow the named
		// fields (search → promise → vote → settle), not the time order; the backward span yields a negative
		// raw width that the renderer floors to 0 — the stage is still named, never mislabelled.
		const boundaries: PhaseBoundaries = { searchStart: 0, promiseStart: 80, voteStart: 20, settleTime: 90 }
		const segments = phaseSegmentsOf(boundaries, bounds)
		expect(segments.map((s) => s.stage)).toEqual(['search', 'promise', 'vote', 'settle'])
		const promise = segments[1]
		expect(promise.start).toBeCloseTo(0.8)
		expect(promise.end).toBeCloseTo(0.2) // end < start — the render floors (end - start) to 0
	})
})
