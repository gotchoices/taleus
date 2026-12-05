/**
 * **Phase boundaries**: the virtual-time each of the four one-payment stages (search, promise, vote, settle —
 * ux.md § Step 4, design.md § Consensus phase) began in a recorded session. Pure, headless, no DOM — a sibling
 * to `core/steps.ts` and `core/narration.ts`. It backs two things:
 *   - the bottom bar's stage-jump transport (`[>|]`/`[|<]`), via {@link nextPhaseBoundary}/{@link prevPhaseBoundary};
 *   - the phase-segmented timeline, via {@link phaseBoundaryTimes}.
 *
 * ── Nothing fabricated ───────────────────────────────────────────────────────────────────────────────
 * Every reported time is an event time actually present in the run. A stage the run never reached (a no-path
 * run past search, a void-before-vote run past promise, a stalled lift past promise) is simply absent from
 * {@link PhaseBoundaries} — never guessed, never defaulted to the last known time.
 *
 * NOTE: this whole module (and the active-set reducer in `core/timeline.ts` and the playback head in
 * `core/clock.ts`) is purely **time-based** — it has no event-index tiebreak. A trace in which every event
 * shares one `time` (e.g. a zero-latency run) collapses all four phase boundaries onto that one time, so the
 * replay cannot separate search from promise/vote/settle and the painter never advances past the search
 * picture. Live/MCP runs no longer produce such a trace (the World gives every sim a default base latency —
 * `DEFAULT_BASE_LATENCY_MS` in `tallysim/src/world/world.ts`), and all bundled samples carry latency, so this
 * is latent, not reachable today. If a genuinely zero-latency *loaded* trace ever needs to animate, add an
 * event-index tiebreak across clock.ts / timeline.ts / phases.ts rather than relying on `time` alone.
 */

import type { TraceEvent } from 'tallynet'

/** The consensus events carry a `transactionCode` (discovery events do not); mirrors `core/timeline.ts`. */
type ConsensusTraceEvent = Extract<TraceEvent, { transactionCode: string }>

function isConsensusEvent(event: TraceEvent): event is ConsensusTraceEvent {
	return 'transactionCode' in event
}

/** The consensus event kinds that open the promise stage: the first record/promise traffic for the lift. */
const PROMISE_OPENING_TYPES: ReadonlySet<ConsensusTraceEvent['type']> = new Set([
	'record-pushed',
	'record-pulled',
	'record-received',
	'promise-signed',
])

/** The virtual-time each one-payment stage began in a recorded run; a stage the run never reached is absent. */
export interface PhaseBoundaries {
	/** Always present when the session has ≥1 event — the first event's time. */
	searchStart: number
	/** First consensus record/promise event time; absent if the run never left discovery (no-path). */
	promiseStart?: number
	/** First voter-vote time; absent if no vote was cast (e.g. void by refusal before any vote). */
	voteStart?: number
	/** The `settled` event time; absent for a stalled / unsettled lift. */
	settleTime?: number
}

/**
 * Read a session's events into its stage-start times. `undefined` when the session has no events. Takes the
 * **minimum** time per stage without assuming the list is sorted — the same no-assumption choice `headEvent`
 * in `narration.ts` makes.
 */
export function derivePhaseBoundaries(events: readonly TraceEvent[]): PhaseBoundaries | undefined {
	if (events.length === 0) {
		return undefined
	}
	let searchStart = events[0].time
	let promiseStart: number | undefined
	let voteStart: number | undefined
	let settleTime: number | undefined
	for (const event of events) {
		if (event.time < searchStart) {
			searchStart = event.time
		}
		if (isConsensusEvent(event)) {
			if (PROMISE_OPENING_TYPES.has(event.type) && (promiseStart === undefined || event.time < promiseStart)) {
				promiseStart = event.time
			}
			if (event.type === 'voter-vote' && (voteStart === undefined || event.time < voteStart)) {
				voteStart = event.time
			}
			if (event.type === 'settled' && (settleTime === undefined || event.time < settleTime)) {
				settleTime = event.time
			}
		}
	}
	return { searchStart, promiseStart, voteStart, settleTime }
}

/**
 * The ascending list of the boundary times that are present (for segmenting + navigation).
 *
 * NOTE: sorted by time, which coincides with stage order (search → promise → vote → settle) only for a
 * well-formed trace. A consumer that labels segments by stage must read the named {@link PhaseBoundaries}
 * fields, not map this list's positions back to stages — a malformed/reordered trace could emit a later
 * stage's first event before an earlier one and reorder the list.
 */
export function phaseBoundaryTimes(boundaries: PhaseBoundaries): number[] {
	const times = [boundaries.searchStart]
	if (boundaries.promiseStart !== undefined) {
		times.push(boundaries.promiseStart)
	}
	if (boundaries.voteStart !== undefined) {
		times.push(boundaries.voteStart)
	}
	if (boundaries.settleTime !== undefined) {
		times.push(boundaries.settleTime)
	}
	return times.sort((a, b) => a - b)
}

/** The next boundary strictly greater than `currentTime`, or the last one when none is (clamp — never run off the end). */
export function nextPhaseBoundary(boundaries: PhaseBoundaries, currentTime: number): number {
	const times = phaseBoundaryTimes(boundaries)
	for (const time of times) {
		if (time > currentTime) {
			return time
		}
	}
	return times[times.length - 1]
}

/** The previous boundary strictly less than `currentTime`, or the first one when none is (clamp). */
export function prevPhaseBoundary(boundaries: PhaseBoundaries, currentTime: number): number {
	const times = phaseBoundaryTimes(boundaries)
	for (let i = times.length - 1; i >= 0; i--) {
		if (times[i] < currentTime) {
			return times[i]
		}
	}
	return times[0]
}
