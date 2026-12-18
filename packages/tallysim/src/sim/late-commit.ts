/**
 * Late-commit measurement: **a committed lift's recorded trace in, delivery timing + late/dark
 * classification out.** A pure module (no network, no clock, no sim, no filesystem) in the exact spirit of
 * its siblings `protocol-metrics.ts` and `consensus-metrics.ts`, so it is testable from hand-built
 * {@link TraceEvent}s and reusable unchanged in a browser viewer. The sibling
 * `tallysim-late-commit-experiment` runner drives real lifts across a sweep of network conditions, feeds
 * each lift's trace to the three functions here, and writes the findings. See `docs/design.md`.
 *
 * ── Ground rule: this measures delivery TIMING only, which is rule-independent ───────────────────────────
 * A **late commit** is when a lift's commit decision is made but the commit (or its proof) reaches some
 * participant *after* that participant's own per-position release deadline — the moment at which, under the
 * release-as-written rule, the participant would already have released its credit and so be short when the
 * commit finally lands. A **dark party** is a participant the commit never reaches at all. What the formal
 * settlement studies (`packages/tallynet/formal/findings/summary.md`) need from tallysim is NOT which rule
 * settles the lift — the engine's own rule is none of the formal candidates — but "under realistic
 * latency/drops, how long does the commit take to reach each seat, and how often does that exceed a given
 * deadline schedule". That is a property of **message delivery**, not of the settlement rule. So nothing
 * here depends on a settlement rule; it reads only when the decision was made and when each seat received it.
 *
 * ── The deadline formula (from §13.62, `packages/tallynet/formal/findings/local-lift.md`) ────────────────
 * Each participant releases at `ReleaseTimeL(e) = Expire + Grace + position(e)·Step`. Position is **0-based**:
 * the payee's own receive-tally is position 0, rising **+1 per tally toward the payer** (the formal model's
 * `PositionL`, and this module's convention). The commit proof starts at the payee (who decides by `Expire`)
 * and walks one hop per delivery.
 *
 * **`Expire` cancels.** The decision and the position-0 deadline share the `Expire` origin, so late/dark
 * classification depends only on the *propagation delay* `recvMs − decisionMs` versus `Grace + Step·position`
 * — never on the absolute `expiry`. We compute delays relative to `decisionMs` and thread no absolute expiry
 * into the classifier. (Too small an `expiry` voids the lift `expired` before any commit exists — that is the
 * floor, measured by the experiment, not a rate this module reports.)
 *
 * **Strict same-tick boundary.** The formal derivation is strict (`<`, `local-lift.md:1765`): a proof arriving
 * on the *same tick* as the deadline **loses** — the release already happened. So a participant is **late**
 * when `recvMs − decisionMs >= Grace + Step·position` (note `>=`, not `>`). {@link classifyLateCommit} pins
 * this; the sibling test exercises the boundary and ±1 tick.
 *
 * **The decider (delay 0) is never late.** The formal strict `>=` and the physical model collide at exactly
 * one point: position 0 with `Grace = 0` has deadline `= decisionMs`, and the decider's own receipt is at
 * `decisionMs` (it casts `voter-vote{C}` and emits `settled{commit}` on the same VirtualClock tick), so the
 * raw `>=` would mislabel the decider as "late" at the `Grace = 0` conservative form the experiment uses. But
 * the decider is the SOURCE of the commit — it holds the proof at the decision tick and has no interval in
 * which it could have released short. So a participant whose delay is 0 (the decider at position 0, or any
 * co-located source) is categorically **not late**. This reconciles the formal boundary (which needs `>=` for
 * every *waiting* seat, delay > 0) with the formal/experiment anchor that position 0 is never late. A seat
 * that actually waits has delay > 0 (≥ one hop), so this exemption only ever clears the source, never a
 * genuinely-late downstream seat.
 *
 * ── Scope: self-voting single decider ────────────────────────────────────────────────────────────────────
 * This study pins `voterNomination: 'self'`: one voter at one end of the route, so the commit decision is a
 * single `voter-vote{decision:'C'}` by the route's position-0 node (the payee). If more than one distinct `C`
 * nodeId ever appears (out of scope), {@link analyzeLiftTiming} takes the **earliest** `C` time as the
 * decision. Circular / clearing routes (origin at both ends) are out of scope: positions are linear payment
 * routes only, so each position index is unambiguous.
 *
 * ── Convention note (do not edit either developer-owned doc) ──────────────────────────────────────────────
 * `local-lift.md` and the formal model use 0-based `PositionL`; `packages/tallynet/docs/lift-rules.md` states
 * `position(e)` **1-based**. This module uses **0-based** (payee's tally = 0), matching the ticket and the
 * formal model. Reconciling `lift-rules.md` is the developer's, not this module's.
 *
 * ── Degenerate inputs are guarded, not special-cased by the caller ────────────────────────────────────────
 * A fraction over zero is **0, never NaN**. A lift that never committed (`decisionMs === null`) contributes
 * **nothing** to the committed-lift denominators — it is a void/pending, measured by `consensus-metrics.ts`,
 * not a late commit. Iteration order is defined throughout (`perParticipant` by position, `bySetting` in the
 * given order, `lateByPosition` ascending) so a serialised summary is byte-stable. No `Math.random`, no
 * `node:` imports, no wall clock: the module passes `src/no-node-globals.test.ts`.
 */

import type { TraceEvent } from 'tallynet'

/** One lift's extracted delivery timing. `decisionMs` / `recvMs` are VirtualClock ms. */
export interface LiftTiming {
	/** The lift this timing concerns (every consensus trace event carries it). */
	transactionCode: string
	/** `decisionMs !== null` — the decider cast `voter-vote{decision:'C'}`. */
	committed: boolean
	/** Time of the deciding `voter-vote{decision:'C'}` (earliest, if more than one); `null` ⇒ no commit. */
	decisionMs: number | null
	/** Participant count on the route (`=== perParticipant.length`). */
	routeLength: number
	/** One entry per route seat, index === position (0-based from the decider/payee toward the payer). */
	perParticipant: Array<{
		/** 0-based hop distance from the decider (payee); +1 per tally toward the payer. */
		position: number
		/** First `settled{decision:'commit'}` time at this seat; `null` ⇒ **dark** (the commit never arrived). */
		recvMs: number | null
	}>
}

/**
 * A deadline schedule to test a {@link LiftTiming} against, in absolute VirtualClock ms. A participant at
 * position `p` releases at `grace + step·p` after the decision (the `Expire` origin having cancelled). The
 * conservative formal form the experiment uses sets `grace = 0`.
 */
export interface LateCommitSetting {
	/** Per-position deadline spacing: each hop toward the payer adds one `step` to the release deadline. */
	step: number
	/** Flat grace added to every position's deadline (0 in the conservative formal form). */
	grace: number
}

/** One lift's late/dark verdict under one {@link LateCommitSetting}. A position is in **at most one** list. */
export interface LiftClassification {
	/** Positions whose commit landed at/after their deadline (`delay >= grace + step·position`); excludes dark. */
	latePositions: number[]
	/** Positions the commit never reached (`recvMs === null`) — dark takes precedence over late. */
	darkPositions: number[]
	/** `latePositions.length > 0`. */
	anyLate: boolean
	/** `darkPositions.length > 0`. */
	anyDark: boolean
}

/** Aggregate many lifts across a grid of {@link LateCommitSetting}s into citable rates. */
export interface LateCommitSummary {
	/** Committed lifts (`decisionMs !== null`); the denominator for every lift-level rate. */
	committedLiftCount: number
	/** Participants summed over committed lifts (Σ `routeLength`); the denominator for participant-level rates. */
	totalParticipants: number
	/** Dark participants / `totalParticipants` (0 when none; never depends on the step setting). */
	darkParticipantFraction: number
	/** Committed lifts with ≥1 dark participant / `committedLiftCount` (0 when none). */
	darkLiftFraction: number
	/** One row per input setting, in the input order, so the experiment can slice by deadline spacing. */
	bySetting: Array<{
		setting: LateCommitSetting
		/** Committed lifts with ≥1 late participant / `committedLiftCount` (0 when none). */
		lateLiftFraction: number
		/** Late participants / `totalParticipants` (0 when none). */
		lateParticipantFraction: number
		/** Per-position late counts (ascending position) so the experiment can show WHERE lateness concentrates. */
		lateByPosition: Array<{ position: number; late: number; total: number }>
	}>
}

/** The {@link TraceEvent} variants that carry a `transactionCode` — i.e. the consensus events. */
type ConsensusTraceEvent = Extract<TraceEvent, { transactionCode: string }>

/**
 * Narrow a {@link TraceEvent} to a consensus event for the given lift. Discovery events lack
 * `transactionCode` and drop out; a consensus event for a different lift is filtered out too. Mirrors
 * `consensus-metrics.ts`'s `forTransaction`.
 */
function forTransaction(event: TraceEvent, transactionCode: string): event is ConsensusTraceEvent {
	return 'transactionCode' in event && event.transactionCode === transactionCode
}

/** The smaller of `current` and `candidate`, treating an `undefined` current as "no value yet". */
function earliest(current: number | undefined, candidate: number): number {
	return current === undefined || candidate < current ? candidate : current
}

/**
 * Extract one lift's delivery timing from its consensus trace events. Filters `events` by `transactionCode`
 * **internally** (so it works whether handed just this lift's events or a whole concurrent batch's — the same
 * `transactionCode` filter also drops discovery noise, since discovery events carry none). `decisionMs` is the
 * earliest `voter-vote{decision:'C'}` time; `recvMs(i)` is the earliest `settled{decision:'commit'}` time whose
 * `nodeId` equals `routeMemberKeys[i]`; `committed` is `decisionMs !== null`; a `recvMs` of `null` is a dark
 * seat. `routeMemberKeys[i]` is the member key (ed25519 pubkey, as a string) of the route participant at
 * position `i` — index === position, built by the caller inverting `liftMemberKeys`. Pure and O(events): one
 * pass over the events plus one map lookup per settle.
 */
export function analyzeLiftTiming(
	events: readonly TraceEvent[],
	transactionCode: string,
	routeMemberKeys: readonly string[],
): LiftTiming {
	// Earliest 'C' vote time (the decision) and earliest commit-settle time per route member key.
	let decisionMs: number | undefined
	const recvByKey = new Map<string, number>()
	// Which positions a member key occupies. A key appears once in routeMemberKeys for a linear route, but a
	// member that is both [P] and [V] on the SAME route still lists once (one position) — the map keys by the
	// string, so a settle maps to that single position regardless.
	const positionsByKey = new Map<string, number[]>()
	routeMemberKeys.forEach((key, position) => {
		const existing = positionsByKey.get(key)
		if (existing === undefined) {
			positionsByKey.set(key, [position])
		} else {
			existing.push(position)
		}
	})

	for (const event of events) {
		if (!forTransaction(event, transactionCode)) {
			continue
		}
		switch (event.type) {
			case 'voter-vote': {
				// Only a 'C' is a commit decision; an 'NC' (deadline void) is not (see consensus-metrics.ts).
				if (event.decision === 'C') {
					decisionMs = earliest(decisionMs, event.time)
				}
				break
			}
			case 'settled': {
				// Only a 'commit' settle is a commit receipt; a 'void' settle is not. releaseOnce fires at most
				// once per node per lift, so there is at most one settle per node — `earliest` is defensive.
				if (event.decision === 'commit' && positionsByKey.has(event.nodeId)) {
					recvByKey.set(event.nodeId, earliest(recvByKey.get(event.nodeId), event.time))
				}
				break
			}
			default: {
				// Every other consensus event (record-pushed, promise-signed, …) is irrelevant to delivery timing.
				break
			}
		}
	}

	const perParticipant = routeMemberKeys.map((key, position) => {
		const recv = recvByKey.get(key)
		return { position, recvMs: recv === undefined ? null : recv }
	})

	return {
		transactionCode,
		committed: decisionMs !== undefined,
		decisionMs: decisionMs ?? null,
		routeLength: routeMemberKeys.length,
		perParticipant,
	}
}

/**
 * Classify a {@link LiftTiming} against one deadline {@link LateCommitSetting}. A **dark** seat (`recvMs ===
 * null`) is counted dark and never also late (dark takes precedence). A seat that received the commit is
 * **late** iff `recvMs − decisionMs >= grace + step·position` (the strict same-tick boundary). The decider /
 * source (delay 0) is never late — see the module header. A non-committed lift (`decisionMs === null`) has no
 * decision, so nothing is late and nothing is dark: the empty classification. Each position lands in at most
 * one of `latePositions` / `darkPositions`; both lists are in ascending position order.
 */
export function classifyLateCommit(timing: LiftTiming, setting: LateCommitSetting): LiftClassification {
	const latePositions: number[] = []
	const darkPositions: number[] = []
	// A lift with no commit decision cannot have a late or dark commit — there is no commit to be late.
	if (timing.decisionMs !== null) {
		const decisionMs = timing.decisionMs
		for (const { position, recvMs } of timing.perParticipant) {
			if (recvMs === null) {
				// Dark takes precedence: a seat the commit never reached is dark, never also late.
				darkPositions.push(position)
				continue
			}
			const delay = recvMs - decisionMs
			const threshold = setting.grace + setting.step * position
			// Late iff the commit lands at/after the release deadline (strict: same tick loses). A delay of 0 holds
			// the commit at the decision tick (the decider/source) and is never late — the sole point the >= would
			// otherwise mislabel at grace 0. A waiting seat has delay > 0, so this never clears a genuine late.
			if (delay > 0 && delay >= threshold) {
				latePositions.push(position)
			}
		}
	}
	return {
		latePositions,
		darkPositions,
		anyLate: latePositions.length > 0,
		anyDark: darkPositions.length > 0,
	}
}

/**
 * Aggregate many {@link LiftTiming}s across a grid of {@link LateCommitSetting}s into {@link LateCommitSummary}.
 * Only **committed** lifts (`decisionMs !== null`) contribute to any denominator — a void/pending contributes
 * nothing (it is `consensus-metrics.ts`'s domain). Dark rates are computed once (darkness does not depend on
 * the step setting); the late rates are computed per setting. Every fraction is guarded to **0, never NaN**,
 * over zero committed lifts (or zero participants). `bySetting` preserves the input `settings` order and
 * `lateByPosition` is ascending by position, so the serialised summary is byte-stable. Pure and
 * O(committed lifts × (participants + settings × participants)).
 */
export function summarizeLateCommit(
	timings: readonly LiftTiming[],
	settings: readonly LateCommitSetting[],
): LateCommitSummary {
	const committed = timings.filter((timing) => timing.committed)
	const committedLiftCount = committed.length
	let totalParticipants = 0
	let darkParticipants = 0
	let darkLifts = 0
	let maxRouteLength = 0
	for (const timing of committed) {
		totalParticipants += timing.routeLength
		if (timing.routeLength > maxRouteLength) {
			maxRouteLength = timing.routeLength
		}
		const hasDark = timing.perParticipant.some((seat) => seat.recvMs === null)
		if (hasDark) {
			darkLifts++
		}
		for (const seat of timing.perParticipant) {
			if (seat.recvMs === null) {
				darkParticipants++
			}
		}
	}

	// NOTE: re-runs classifyLateCommit per (committed lift × setting), re-walking each lift's seats for every
	// setting — O(committed × settings × participants). Fine for the modest grids the experiment runs (a handful
	// of settings, ~tens of lifts per cell); if a grid ever gets large, precompute each seat's delay once per
	// lift and compare against the setting thresholds inline.
	const bySetting = settings.map((setting) => {
		let lateLifts = 0
		let lateParticipants = 0
		// Per-position tallies over committed lifts: `total[p]` lifts that HAVE position p, `late[p]` of those late.
		const lateByPositionTotal = new Array<number>(maxRouteLength).fill(0)
		const lateByPositionLate = new Array<number>(maxRouteLength).fill(0)
		for (const timing of committed) {
			const classification = classifyLateCommit(timing, setting)
			if (classification.anyLate) {
				lateLifts++
			}
			lateParticipants += classification.latePositions.length
			// Every seat this lift has contributes to its position's `total`; a late seat also to `late`.
			for (const seat of timing.perParticipant) {
				lateByPositionTotal[seat.position]++
			}
			for (const position of classification.latePositions) {
				lateByPositionLate[position]++
			}
		}
		const lateByPosition = lateByPositionTotal.map((total, position) => ({
			position,
			late: lateByPositionLate[position],
			total,
		}))
		return {
			setting,
			lateLiftFraction: committedLiftCount > 0 ? lateLifts / committedLiftCount : 0,
			lateParticipantFraction: totalParticipants > 0 ? lateParticipants / totalParticipants : 0,
			lateByPosition,
		}
	})

	return {
		committedLiftCount,
		totalParticipants,
		darkParticipantFraction: totalParticipants > 0 ? darkParticipants / totalParticipants : 0,
		darkLiftFraction: committedLiftCount > 0 ? darkLifts / committedLiftCount : 0,
		bySetting,
	}
}
