import type { TraceEvent } from 'tallynet'
import {
	analyzeLiftTiming,
	classifyLateCommit,
	summarizeLateCommit,
	type LateCommitSetting,
	type LiftTiming,
} from './late-commit.js'

// ── Trace-event builders ─────────────────────────────────────────────────────────────────────────────────
// Node ids in consensus events are member keys (ed25519 pubkeys); here plain strings 'K0','K1',… stand in.

/** A `voter-vote` event: `node` casts `decision` for lift `tx` at `time`. */
function vote(tx: string, node: string, time: number, decision: 'C' | 'NC'): TraceEvent {
	return { type: 'voter-vote', time, nodeId: node, sessionCode: 'S1', transactionCode: tx, decision }
}

/** A `settled` event: `node` finalises lift `tx` as `decision` at `time` (the moment the proof arrived there). */
function settle(tx: string, node: string, time: number, decision: 'commit' | 'void'): TraceEvent {
	return { type: 'settled', time, nodeId: node, sessionCode: 'S1', transactionCode: tx, decision }
}

/** Hand-build a {@link LiftTiming} for classify/summarize tests without routing through the event parser. */
function timing(tx: string, decisionMs: number | null, recv: Array<number | null>): LiftTiming {
	return {
		transactionCode: tx,
		committed: decisionMs !== null,
		decisionMs,
		routeLength: recv.length,
		perParticipant: recv.map((recvMs, position) => ({ position, recvMs })),
	}
}

describe('analyzeLiftTiming — decision time, per-position receipt, dark detection', () => {
	const tx = 'TX1'
	const route = ['K0', 'K1', 'K2'] // K0 = decider/payee at position 0, toward payer at K2.

	it('extracts the decision time, per-position receipt, and the self-decider mapping', () => {
		const events: TraceEvent[] = [
			vote(tx, 'K0', 5, 'C'), // K0 is both the payee (position 0) AND the single self-voter — one position.
			settle(tx, 'K0', 5, 'commit'), // decider settles on the same tick it decides ⇒ delay 0.
			settle(tx, 'K1', 15, 'commit'),
			settle(tx, 'K2', 25, 'commit'),
			// Noise that must be ignored: a discovery event (no transactionCode) and another lift's settle.
			{ type: 'query-sent', time: 3, nodeId: 'K9', sessionCode: 'S1', nonce: 'n', depth: 3, round: 0 },
			settle('OTHER', 'K7', 99, 'commit'),
		]
		const result = analyzeLiftTiming(events, tx, route)
		expect(result.committed).toBe(true)
		expect(result.decisionMs).toBe(5)
		expect(result.routeLength).toBe(3)
		expect(result.perParticipant).toEqual([
			{ position: 0, recvMs: 5 }, // decider: receipt == decision
			{ position: 1, recvMs: 15 },
			{ position: 2, recvMs: 25 },
		])
	})

	it('reports a seat with no commit settle as dark (recvMs null)', () => {
		const events: TraceEvent[] = [
			vote(tx, 'K0', 5, 'C'),
			settle(tx, 'K0', 5, 'commit'),
			settle(tx, 'K1', 15, 'commit'),
			// K2 never settles commit ⇒ dark.
		]
		const result = analyzeLiftTiming(events, tx, route)
		expect(result.perParticipant[2]).toEqual({ position: 2, recvMs: null })
	})

	it('takes the earliest of multiple C votes as the decision (out-of-scope multi-voter guard)', () => {
		const events: TraceEvent[] = [
			vote(tx, 'K0', 5, 'C'),
			vote(tx, 'K2', 3, 'C'), // earlier, different node ⇒ decision is the earliest C
			settle(tx, 'K0', 5, 'commit'),
		]
		expect(analyzeLiftTiming(events, tx, route).decisionMs).toBe(3)
	})

	it('ignores NC votes and void settles (neither is a commit decision / receipt)', () => {
		const events: TraceEvent[] = [
			vote(tx, 'K0', 5, 'NC'), // a deadline void, not a commit decision
			settle(tx, 'K1', 15, 'void'), // a void settle, not a commit receipt
		]
		const result = analyzeLiftTiming(events, tx, route)
		expect(result.committed).toBe(false)
		expect(result.decisionMs).toBeNull()
		expect(result.perParticipant[1]).toEqual({ position: 1, recvMs: null }) // void settle ⇒ still dark
	})

	it('takes the first commit settle when a node (impossibly) settles void then commit', () => {
		const events: TraceEvent[] = [
			vote(tx, 'K0', 5, 'C'),
			settle(tx, 'K1', 20, 'commit'),
			settle(tx, 'K1', 30, 'commit'), // releaseOnce is once-only; `earliest` keeps the first defensively
		]
		expect(analyzeLiftTiming(events, tx, route).perParticipant[1].recvMs).toBe(20)
	})
})

describe('classifyLateCommit — the strict same-tick boundary', () => {
	// position 2, step 10, grace 0 ⇒ deadline offset = 20. decisionMs = 100.
	const setting: LateCommitSetting = { step: 10, grace: 0 }

	// position 1 kept comfortably early (delay 5 < threshold 10) so only position 2 sits on the boundary.
	it('is late exactly at the boundary (delay === threshold: the release won the tie)', () => {
		const t = timing('TXB', 100, [100, 105, 120]) // position 2 delay = 20 === threshold
		expect(classifyLateCommit(t, setting).latePositions).toEqual([2])
	})

	it('is not late one tick before the boundary', () => {
		const t = timing('TXB', 100, [100, 105, 119]) // position 2 delay = 19 < 20
		expect(classifyLateCommit(t, setting).latePositions).toEqual([])
	})

	it('is late one tick after the boundary', () => {
		const t = timing('TXB', 100, [100, 105, 121]) // position 2 delay = 21 > 20
		expect(classifyLateCommit(t, setting).latePositions).toEqual([2])
	})
})

describe('classifyLateCommit — the position-0 (decider) anchor', () => {
	it('is never late for the decider (delay 0) at any non-negative setting, including grace 0', () => {
		const t = timing('TX0', 42, [42]) // single-seat lift: decider only, delay 0
		expect(classifyLateCommit(t, { step: 5, grace: 0 }).latePositions).toEqual([])
		expect(classifyLateCommit(t, { step: 0, grace: 0 }).latePositions).toEqual([]) // threshold 0, delay 0
		expect(classifyLateCommit(t, { step: 100, grace: 10 }).latePositions).toEqual([])
	})

	it('still classifies a downstream seat on the same lift by the formula', () => {
		// decisionMs 0; position 0 delay 0 (not late), position 1 delay 7 with step 5 ⇒ late.
		const t = timing('TX0', 0, [0, 7])
		expect(classifyLateCommit(t, { step: 5, grace: 0 }).latePositions).toEqual([1])
	})
})

describe('classifyLateCommit — dark precedence and non-commit lifts', () => {
	it('counts a dark seat as dark, never also late (dark takes precedence)', () => {
		// position 2 is dark; under a tiny step it WOULD be late had it arrived, but dark wins.
		const t = timing('TXD', 0, [0, 10, null])
		const c = classifyLateCommit(t, { step: 1, grace: 0 })
		expect(c.darkPositions).toEqual([2])
		expect(c.latePositions).toEqual([1]) // position 1 (delay 10 >= 1) is late; position 2 is only dark
		expect(c.anyDark).toBe(true)
		expect(c.anyLate).toBe(true)
	})

	it('classifies a non-commit lift (decisionMs null) as empty — no late, no dark', () => {
		const t = timing('TXV', null, [null, null, null])
		const c = classifyLateCommit(t, { step: 10, grace: 0 })
		expect(c).toEqual({ latePositions: [], darkPositions: [], anyLate: false, anyDark: false })
	})
})

describe('summarizeLateCommit — rates, 0-not-NaN guards, per-position and multi-setting breakdown', () => {
	it('is all-zero (never NaN) over empty input', () => {
		const summary = summarizeLateCommit([], [{ step: 10, grace: 0 }])
		expect(summary.committedLiftCount).toBe(0)
		expect(summary.totalParticipants).toBe(0)
		expect(summary.darkParticipantFraction).toBe(0)
		expect(summary.darkLiftFraction).toBe(0)
		expect(summary.bySetting[0].lateLiftFraction).toBe(0)
		expect(summary.bySetting[0].lateParticipantFraction).toBe(0)
		expect(summary.bySetting[0].lateByPosition).toEqual([]) // no committed lifts ⇒ no positions
		// No NaN anywhere.
		for (const value of [summary.darkParticipantFraction, summary.darkLiftFraction]) {
			expect(Number.isNaN(value)).toBe(false)
		}
	})

	it('excludes non-committed lifts from every denominator', () => {
		const summary = summarizeLateCommit([timing('TXV', null, [null, null])], [{ step: 10, grace: 0 }])
		expect(summary.committedLiftCount).toBe(0)
		expect(summary.totalParticipants).toBe(0)
		expect(summary.darkParticipantFraction).toBe(0)
	})

	it('aggregates two lifts across a sub-floor and an above-floor step', () => {
		// deliveryBound (illustrative) = 10. decisionMs 0 for both; routeLength 3.
		// Lift A: clean, recv = position·10 (delay 0/10/20). Lift B: position 2 dark.
		const lifts = [timing('A', 0, [0, 10, 20]), timing('B', 0, [0, 10, null])]
		const settings: LateCommitSetting[] = [
			{ step: 5, grace: 0 }, // sub-floor (step < deliveryBound): downstream seats late
			{ step: 15, grace: 0 }, // above-floor (step > deliveryBound): no seat late
		]
		const summary = summarizeLateCommit(lifts, settings)

		expect(summary.committedLiftCount).toBe(2)
		expect(summary.totalParticipants).toBe(6)
		// Darkness is independent of step: Lift B's position 2 is the only dark seat.
		expect(summary.darkParticipantFraction).toBeCloseTo(1 / 6)
		expect(summary.darkLiftFraction).toBe(0.5)

		// Sub-floor step 5: threshold(p) = 5p. A late at {1,2}; B late at {1} (2 is dark, not late).
		const low = summary.bySetting[0]
		expect(low.setting).toEqual({ step: 5, grace: 0 })
		expect(low.lateLiftFraction).toBe(1) // both lifts have a late seat
		expect(low.lateParticipantFraction).toBeCloseTo(3 / 6) // A:2 + B:1 late over 6 participants
		expect(low.lateByPosition).toEqual([
			{ position: 0, late: 0, total: 2 }, // deciders: never late
			{ position: 1, late: 2, total: 2 }, // both lifts late at position 1
			{ position: 2, late: 1, total: 2 }, // only A late at position 2 (B dark there)
		])

		// Above-floor step 15: threshold(p) = 15p. No seat late (delay 10 < 15, delay 20 < 30).
		const high = summary.bySetting[1]
		expect(high.setting).toEqual({ step: 15, grace: 0 })
		expect(high.lateLiftFraction).toBe(0)
		expect(high.lateParticipantFraction).toBe(0)
		expect(high.lateByPosition).toEqual([
			{ position: 0, late: 0, total: 2 },
			{ position: 1, late: 0, total: 2 },
			{ position: 2, late: 0, total: 2 },
		])
	})

	it('pads lateByPosition to the longest committed route (shorter lifts contribute only their own positions)', () => {
		// Lift A routeLength 2, Lift B routeLength 4 ⇒ positions 0..3; A has no position 2/3.
		const lifts = [timing('A', 0, [0, 50]), timing('B', 0, [0, 50, 50, 50])]
		const summary = summarizeLateCommit(lifts, [{ step: 10, grace: 0 }])
		const byPos = summary.bySetting[0].lateByPosition
		expect(byPos.map((p) => p.total)).toEqual([2, 2, 1, 1]) // both have 0/1; only B has 2/3
		// threshold(p)=10p: p1 delay50>=10 late (both); p2 delay50>=20 late (B); p3 delay50>=30 late (B).
		expect(byPos.map((p) => p.late)).toEqual([0, 2, 1, 1])
	})
})

describe('analyzeLiftTiming → classify/summarize end-to-end (built from events)', () => {
	it('drives a committed three-seat lift from raw events through to a rate', () => {
		const tx = 'E2E'
		const route = ['K0', 'K1', 'K2']
		const events: TraceEvent[] = [
			vote(tx, 'K0', 0, 'C'),
			settle(tx, 'K0', 0, 'commit'),
			settle(tx, 'K1', 30, 'commit'), // one hop, delay 30
			settle(tx, 'K2', 60, 'commit'), // two hops, delay 60
		]
		const t = analyzeLiftTiming(events, tx, route)
		// deliveryBound ≈ 30. step 40 > deliveryBound ⇒ no seat late (delay 30 < 40, delay 60 < 80).
		const summary = summarizeLateCommit([t], [{ step: 40, grace: 0 }])
		expect(summary.bySetting[0].lateParticipantFraction).toBe(0)
		// step 25 < deliveryBound ⇒ both downstream seats late (delay 30 >= 25, delay 60 >= 50).
		const summaryTight = summarizeLateCommit([t], [{ step: 25, grace: 0 }])
		expect(summaryTight.bySetting[0].lateParticipantFraction).toBeCloseTo(2 / 3)
	})
})
