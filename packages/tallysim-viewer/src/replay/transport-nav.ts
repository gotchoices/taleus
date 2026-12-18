/**
 * The **pure navigation math** behind the bottom-bar transport: stepping the playback head between event times,
 * and mapping a session's {@link PhaseBoundaries} onto the phase-segmented timeline's `0..1` fractions. Like
 * `clock.ts`, this is the DOM-free half of `controls.ts` — the browser module only reads these results and writes
 * them to the scrub/segments — so the clamp behaviour and the zero-span fallback are unit-testable without a
 * browser.
 */

import type { PhaseBoundaries } from '../core/phases.js'
import { progressFraction, type TimeBounds } from './clock.js'

/** One phase-segmented-timeline segment: its stage name and its `[start, end]` fractions along the scrub. */
export interface PhaseSegment {
	stage: 'search' | 'promise' | 'vote' | 'settle'
	start: number
	end: number
}

/** The next distinct event time strictly greater than `t`, or the last one when none is (clamp — never run off the end). */
export function nextEventTimeAfter(times: readonly number[], t: number): number {
	for (const time of times) {
		if (time > t) {
			return time
		}
	}
	return times.length > 0 ? times[times.length - 1] : t
}

/** The previous distinct event time strictly less than `t`, or the first one when none is (clamp). */
export function prevEventTimeBefore(times: readonly number[], t: number): number {
	for (let i = times.length - 1; i >= 0; i--) {
		if (times[i] < t) {
			return times[i]
		}
	}
	return times.length > 0 ? times[0] : t
}

/**
 * The phase-segmented-timeline segments from the named {@link PhaseBoundaries} fields (never the sorted times —
 * so the stage labels stay correct even on a reordered trace; see `phases.ts`). Each present stage spans from its
 * start to the next present stage's start (the last runs to `bounds.max`). On a zero-span trace (every event at
 * the same time — a hand-built or degenerate fixture; the bundled samples now carry spread-out times) the fractions
 * all collapse, so the present stages are laid out in equal widths instead, which still names the stages honestly
 * even though time does not advance.
 */
export function phaseSegmentsOf(boundaries: PhaseBoundaries | undefined, bounds: TimeBounds): PhaseSegment[] {
	if (boundaries === undefined) {
		return []
	}
	const stages: { stage: PhaseSegment['stage']; time: number }[] = [{ stage: 'search', time: boundaries.searchStart }]
	if (boundaries.promiseStart !== undefined) {
		stages.push({ stage: 'promise', time: boundaries.promiseStart })
	}
	if (boundaries.voteStart !== undefined) {
		stages.push({ stage: 'vote', time: boundaries.voteStart })
	}
	if (boundaries.settleTime !== undefined) {
		stages.push({ stage: 'settle', time: boundaries.settleTime })
	}
	const zeroSpan = bounds.max <= bounds.min
	return stages.map((entry, i) => {
		const nextTime = i + 1 < stages.length ? stages[i + 1].time : bounds.max
		const start = zeroSpan ? i / stages.length : progressFraction(entry.time, bounds)
		const end = zeroSpan ? (i + 1) / stages.length : progressFraction(nextTime, bounds)
		return { stage: entry.stage, start, end }
	})
}
