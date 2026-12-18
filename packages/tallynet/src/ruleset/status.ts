/**
 * The consumer-facing lift status read-out: one pure assembly over the convergence core
 * (`evaluator.ts`) and the forward-looking layer (`finality.ts`) that answers, for one lift and one
 * member, "where is this lift, what is mine at stake, is it safe to ship, what can I do"
 * ({@link liftStatus}), plus the attention signal an app's inbox reads ({@link attentionState},
 * {@link attentionEvents}) and the builder that turns a chosen action into the fact to sign
 * ({@link toSignedFact}).
 *
 * Nothing here is new protocol and nothing holds state: every function is a pure function of an
 * already-built {@link LiftContext} plus a member key (the base64url topology key, exactly as
 * `ctx.payer` / `ctx.participants` / facts' `signer` use it). The engine guards a missing context
 * upstream (`SettlementNode.liftContext` returns `undefined` for an unseen lift); these functions
 * are only ever called with a real context. A `member` that is neither a participant nor a referee
 * gets a clean, empty status — never a throw.
 *
 * Signing stays with the host: {@link toSignedFact} only builds the fact, and the host hands it to
 * its `FactSigner` (`../settlement/node.js`) itself —
 * `signer.sign(liftRef, toSignedFact(action, me), action.key)`. Pulling the signer port in here
 * would drag the settlement layer into `ruleset/` and invert the dependency direction.
 */

import { signedUnbound } from './facts.js'
import type { KeyClass, SignedFact } from './facts.js'
import {
	alarms,
	liftOutcome,
	liftOutcomeDetail,
	licenceKey,
	releasableReading,
	seatOf,
	tallyValue,
	type Alarm,
	type EffectiveValue,
	type LiftContext,
} from './evaluator.js'
import {
	affordances,
	canFinishByItself,
	everyTallyAgreed,
	shipReady,
	tallyFinality,
	tallyFinalityDetail,
	type Affordance,
	type CanFinish,
	type Finality,
	type Signable,
	type TallyEffect,
} from './finality.js'

/* ── the status shapes ────────────────────────────────────────────────────────────────── */

/**
 * A rule-set-neutral summary of where the lift is. The authoritative per-tally truth is `effect`/
 * `finality` on each {@link TallyPosition}; this is the one-word headline an app shows above them.
 */
export type LiftPhase =
	| 'forming' //   not every participant has promised yet
	| 'promised' //  every participant has a `promise` fact; no outcome yet
	| 'deciding' //  outcome still null but a vote-face fact (vote.commit / vote.void) is present
	| 'decided' //   liftOutcome(ctx) !== null, but the payee's ship signal does not hold yet
	| 'settled' //   outcome decided AND the ship signal holds (or the rule set declares none) — or
	//               every tally reads an agreed value: the lift has ended, whatever the outcome reads

/** The payee's "safe to act on the outside world" state, for the member asked. */
export type ShipState =
	| 'safe' //     shipReady(ctx, member) === true
	| 'not-yet' //  shipReady false, outcome not a terminal non-commit, lift not ended; or (no ship
	//                declared) the payee's incoming tally is not yet a `moves` that is final or that only
	//                the payee's own new double signature could undo
	| 'failed' //   shipReady false and liftOutcome is a decided non-commit (e.g. void), or the lift
	//                has ended (every tally agreed) without the ship signal; shipping never becomes safe
	| 'n/a' //      the member has no ship concern: not in the lift, or not the payee nor on its tally
	//                AND the rule set declares no ship

/**
 * How one tally sits for the member: still held (pending / set aside) vs. released at its effect. A
 * tally is held while its reading is one a settlement node does not release yet ({@link
 * releasableReading}): effect `pending`, or an undecided lift's catch-all reading (e.g. the escalation
 * ladder's `else → none` before anything has happened). The read-out sees the fact set, not the node's
 * release lock, so a reading that moves after the node released reads the new value here (the node
 * traces `tally-release-conflict`).
 */
export type Disposition =
	| 'pending' //    held, and the member has NOT signed its lift-wide promise
	| 'set-aside' //  held, and the member signed its lift-wide promise — credit is reserved
	| 'uneven' //     released at effect 'moves' — a real balance shift stands on this tally
	| 'cleared' //    released at effect 'none' — nothing moved
	| 'void' //       released at effect 'void'

/** One of the member's own tallies: its qualitative value, finality and disposition. */
export interface TallyPosition {
	/** The {@link TallyRef} id (the link nonce). */
	tally: string
	/** The member's side of this tally. */
	role: 'giver' | 'receiver'
	/** The {@link TallyRef} position (0 = the payee's own tally). */
	position: number
	/** The tally's effective value (`tallyValue`), passed through unchanged. */
	effect: EffectiveValue
	/** The tally's finality grade (`tallyFinality`), passed through unchanged. */
	finality: Finality
	/** The member-facing reading of `effect` + the member's own promise. */
	disposition: Disposition
	// NOTE: amounts live with the engine (tally intents/terms), never here — TallyNet reports the
	//   qualitative position only. A future consumer attaches the amount by `tally` id.
}

/** A lift member and how to show them. */
export interface LiftMember {
	/** The member's base64url topology key. */
	member: string
	/** Every role the member fills (a circular lift's origin is payer AND payee AND participant). */
	roles: readonly ('payer' | 'payee' | 'participant' | 'referee')[]
	/** Hops from the payee (payee = 0); absent for an off-route referee. */
	seat?: number
	/** The member has signed at least one fact in `ctx.facts`. */
	heardFrom: boolean
}

/**
 * An action a person could take now: an {@link Affordance} projected onto the app surface, with the
 * contract pointer a reader follows to the clause that licenses it.
 */
export interface LiftAction {
	/** The fact kind signing it would produce (`'convene'`, `'abandon'`, `'vote.commit'`, …). */
	kind: string
	/** The weakest key class that authorises it (`'routine'` unless `'high'` is required). */
	key: KeyClass
	/** `true` only when EVERY authorising licence marks it a person's choice. */
	human: boolean
	/** The tally/arc/slot the fact binds to; absent for a lift-scoped fact. */
	binding?: { tally?: string; arc?: readonly string[]; slot?: number }
	/** The `factId` of the predecessor a chained kind would extend. */
	extends?: string
	/** What signing it changes, per tally (empty = changes nothing but is still signable). */
	effect: readonly TallyEffect[]
	/** `ctx.ruleSet.prose` — the Stroc lift-contract CID. */
	prose: string
	/**
	 * The licence key the action fires: the kind suffixed by its binding shape, e.g. `'abandon(e)'`
	 * — the anchor a reader uses to find the clause in the prose contract.
	 */
	clause: string
}

/** The full per-lift, per-member read-out {@link liftStatus} assembles. */
export interface LiftStatus {
	/** The one-word headline — see {@link LiftPhase}. */
	phase: LiftPhase
	/** `liftOutcome(ctx)`: the decided outcome name, or `null` while undecided. */
	outcome: string | null
	/** `liftOutcomeDetail(ctx).tie` — several outcomes hold and `order` did not resolve them. */
	tie: boolean
	/** `alarms(ctx)`, unfiltered: every contradiction the fact set raises. */
	alarms: readonly Alarm[]
	/** The MEMBER's own tallies (where they give or receive), position-sorted. */
	tallies: readonly TallyPosition[]
	/** The ship state for this member — see {@link ShipState}. */
	ship: ShipState
	/**
	 * `canFinishByItself(ctx)` — lift-wide: can machines alone still finish it? `true` once the lift has
	 * ended (every tally agreed); `'unknown'` when the bounded search could not decide (not an alarm).
	 */
	canFinish: CanFinish
	/** This member's affordances, projected — see {@link LiftAction}. */
	actions: readonly LiftAction[]
	/** Every participant and referee, lift-wide — see {@link LiftMember}. */
	roster: readonly LiftMember[]
	/** Roster members with `heardFrom === false` — who has not been heard from. */
	silent: readonly string[]
}

/* ── small shared derivations ─────────────────────────────────────────────────────────── */

/** Has `m` signed an unbound `promise` (the lift-scoped promise, no tally/arc/slot binding)? */
function promisedBy(ctx: LiftContext, m: string): boolean {
	return signedUnbound(ctx.facts, 'promise', m)
}

/** Derive the one-word {@link LiftPhase} headline — see the union's per-value comments. */
function liftPhase(ctx: LiftContext): LiftPhase {
	// An ended lift reuses `settled` so an inbox closes on the `settled` event. Its `outcome` may still
	// read `commit` (the ladder payee voted, then a majority abandoned): what moved is `ship`'s answer.
	if (everyTallyAgreed(ctx)) {
		return 'settled'
	}
	if (liftOutcome(ctx) !== null) {
		// `null` (no declared ship) counts as satisfied: a design without a ship signal settles on decide.
		// NOTE: accepted tradeoff — a decided void whose ship can never hold (the ladder after the payee's
		//   cancel) stays `decided` until a majority ends it; settling at the cancel was declined, since the payee
		//   can still flip it by voting commit (integration.md § 2); revisit if the rule set makes a void final.
		return shipReady(ctx, ctx.payee) !== false ? 'settled' : 'decided'
	}
	if (ctx.facts.some((f) => f.kind === 'vote.commit' || f.kind === 'vote.void')) {
		return 'deciding'
	}
	if (ctx.participants.length > 0 && ctx.participants.every((m) => promisedBy(ctx, m))) {
		return 'promised'
	}
	return 'forming'
}

/** Derive one member's {@link ShipState} — see the union's per-value comments. */
function shipState(ctx: LiftContext, member: string): ShipState {
	if (!ctx.participants.includes(member) && !ctx.referees?.includes(member)) {
		return 'n/a' // an outsider: the lift-wide ship signal is not its concern (liftStatus's contract)
	}
	const r = shipReady(ctx, member)
	if (r === true) {
		return 'safe'
	}
	const outcome = liftOutcome(ctx)
	const ended = everyTallyAgreed(ctx)
	const decidedNonCommit = outcome !== null && outcome !== 'commit'
	if (r === false) {
		// NOTE: `ended` reads failed on trust that every catalog agreed `value` rule implies the ship
		//   signal (the ladder's rung 1 IS the full seal). If a design ever agrees `moves` on every tally
		//   before its ship holds, this reads failed until the ship turns true — gate on the effects then.
		return decidedNonCommit || ended ? 'failed' : 'not-yet'
	}
	// r === null: the rule set declares no ship. Fall back to the payee's incoming tally (position 0)
	// for the payee and that tally's parties; everyone else has no ship concern.
	const t0 = ctx.tallies.find((t) => t.position === 0)
	const onPayeeTally = t0 !== undefined && (t0.giver === member || t0.receiver === member)
	if (member !== ctx.payee && !onPayeeTally) {
		return 'n/a'
	}
	if (t0 === undefined) {
		return 'not-yet' // the payee with no route yet: nothing to read
	}
	const effect = tallyValue(ctx, t0.id).effect
	// NOTE: accepted tradeoff — `safe` on `final-unless-double` when every undo needs the payee's own new
	//   double signature (decided 2026-12-18): a value only the payee could undo is final for an honest payee.
	//   Declined: declaring a `ship` on payee-decides / repairable release (CIDs change; a void never settles)
	//   and keeping `ship` never-safe there. Revisit if a design should read safe on a path that needs only the
	//   payee's honest consent (two-signed reversal, today `not-yet`: no double signature on its path).
	if (effect === 'moves' && finalForHonestPayee(ctx, t0.id)) {
		return 'safe'
	}
	if ((effect === 'void' || effect === 'none') && (outcome !== null || ended)) {
		return 'failed'
	}
	return 'not-yet'
}

/**
 * Is tally `e`'s value final for an honest payee: `final` outright, or `final-unless-double` with every
 * path that could still change it needing a new double signature by the payee itself? Payee-keyed, so
 * the payee's tally partner reads the same answer.
 */
function finalForHonestPayee(ctx: LiftContext, e: string): boolean {
	const { finality, undoNeeds } = tallyFinalityDetail(ctx, e)
	return finality === 'final' || (finality === 'final-unless-double' && undoNeeds.includes(ctx.payee))
}

/** Map one effect (`pending` while held) + the member's own promise to the member-facing {@link Disposition}. */
function dispositionOf(effect: EffectiveValue, promised: boolean): Disposition {
	switch (effect) {
		case 'pending':
			return promised ? 'set-aside' : 'pending'
		case 'moves':
			return 'uneven'
		case 'none':
			return 'cleared'
		case 'void':
			return 'void'
	}
}

/**
 * The member's own tallies, position-sorted: effect and finality straight from the evaluator, the
 * disposition held until the reading is one a node would release ({@link releasableReading}).
 */
function memberTallies(ctx: LiftContext, member: string): readonly TallyPosition[] {
	const promised = promisedBy(ctx, member)
	const undecided = liftOutcome(ctx) === null
	return ctx.tallies
		.filter((t) => t.giver === member || t.receiver === member)
		.sort((a, b) => a.position - b.position)
		.map((t) => {
			const read = tallyValue(ctx, t.id)
			return {
				tally: t.id,
				role: t.receiver === member ? ('receiver' as const) : ('giver' as const),
				position: t.position,
				effect: read.effect,
				finality: tallyFinality(ctx, t.id),
				disposition: dispositionOf(releasableReading(ctx, read, undecided) ? read.effect : 'pending', promised),
			}
		})
}

/** Project one affordance onto the app surface: attach the prose pointer and its clause anchor. */
function toLiftAction(ctx: LiftContext, a: Affordance): LiftAction {
	// The clause anchor is exactly the licence key the fact would look up — reuse the evaluator's.
	const probe: SignedFact = {
		kind: a.kind,
		signer: a.signer,
		key: a.key,
		...(a.binding?.tally !== undefined && { tally: a.binding.tally }),
		...(a.binding?.arc !== undefined && { arc: [...a.binding.arc] }),
		...(a.binding?.slot !== undefined && { slot: a.binding.slot }),
	}
	return {
		kind: a.kind,
		key: a.key,
		human: a.human,
		...(a.binding !== undefined && { binding: a.binding }),
		...(a.extends !== undefined && { extends: a.extends }),
		effect: a.effect,
		prose: ctx.ruleSet.prose,
		clause: licenceKey(probe),
	}
}

/** Every participant and referee, de-duplicated, with roles, seat and heard-from. */
function liftRoster(ctx: LiftContext): readonly LiftMember[] {
	const everyone = [...new Set([...ctx.participants, ...(ctx.referees ?? [])])]
	return everyone.map((m) => {
		const roles: ('payer' | 'payee' | 'participant' | 'referee')[] = []
		if (m === ctx.payer) {
			roles.push('payer')
		}
		if (m === ctx.payee) {
			roles.push('payee')
		}
		if (ctx.participants.includes(m)) {
			roles.push('participant')
		}
		if (ctx.referees?.includes(m)) {
			// NOTE: a member in BOTH ctx.participants and ctx.referees gets both roles. Catalog
			//   contexts keep the sets disjoint, so this is moot today; a future on-route referee
			//   would read `['participant','referee']` here — intentional, not a suppressed role.
			roles.push('referee')
		}
		const seat = seatOf(ctx, m)
		return {
			member: m,
			roles,
			...(seat !== undefined && { seat }),
			heardFrom: ctx.facts.some((f) => f.signer === m),
		}
	})
}

/* ── the read-out ─────────────────────────────────────────────────────────────────────── */

/**
 * The full status of one lift as one member sees it: phase, outcome, alarms, the member's own
 * tallies, ship state, available actions, and the lift-wide roster with its silence scan. Pure:
 * a function of the context and the member key alone. A `member` that is neither a participant nor
 * a referee gets a clean status (empty `tallies`/`actions`, `ship: 'n/a'`) — never a throw.
 */
export function liftStatus(ctx: LiftContext, member: string): LiftStatus {
	const detail = liftOutcomeDetail(ctx)
	const roster = liftRoster(ctx)
	return {
		phase: liftPhase(ctx),
		outcome: detail.outcome,
		tie: detail.tie,
		alarms: alarms(ctx),
		tallies: memberTallies(ctx, member),
		ship: shipState(ctx, member),
		canFinish: canFinishByItself(ctx),
		actions: affordances(ctx, member).map((a) => toLiftAction(ctx, a)),
		roster,
		silent: roster.filter((r) => !r.heardFrom).map((r) => r.member),
	}
}

/* ── the attention signal ─────────────────────────────────────────────────────────────── */

/** Why a lift is on (or near) a member's attention list — see {@link AttentionState}. */
export type AttentionReason = 'human-step' | 'alarm' | 'stalled'

/**
 * Whether one lift needs this member's attention, and why. `needsAttention` is true when a human
 * step waits on THIS member or an alarm touches the lift; `'stalled'` (the lift needs a person, but
 * someone ELSE) is informational and never sets `needsAttention` by itself.
 */
export interface AttentionState {
	/** A human step is waiting on THIS member, or an alarm touches the lift. */
	needsAttention: boolean
	/**
	 * - `'human-step'` — this member has a `human: true` affordance
	 * - `'alarm'`      — `alarms(ctx)` is non-empty
	 * - `'stalled'`    — `canFinishByItself(ctx) === false` (a definite answer; `'unknown'` never
	 *   stalls, and an ended lift reads `true`) AND outcome null AND this member has NO human
	 *   affordance (the lift needs a person, but someone ELSE — informational)
	 */
	reasons: readonly AttentionReason[]
	/** The lift's phase is `'settled'`. */
	settled: boolean
	/** `liftOutcome(ctx)`. */
	outcome: string | null
}

/**
 * The attention read-out for one member — a pure reading of the current frontier, idempotent: it
 * reports a waiting human step whenever one is present (the once-only-offer discipline is the
 * settlement node's, not this read-out's).
 */
export function attentionState(ctx: LiftContext, member: string): AttentionState {
	// NOTE: this and liftStatus each re-enumerate the frontier (affordances) and recompute the
	//   outcome independently. An inbox that reads both per lift doubles that work; if a member's
	//   lift count ever makes it show up as slow, derive both from one shared frontier pass.
	const outcome = liftOutcome(ctx)
	// NOTE: accepted tradeoff — every `human: true` step counts, optional rungs too (the ladder's convene on
	//   a healthy lift); discounting them while `canFinish` holds was declined because a silent payee keeps
	//   `canFinish` true and would hide convene when it is needed. Apps debounce (integration.md § 6).
	const humanStep = affordances(ctx, member).some((a) => a.human)
	const alarmed = alarms(ctx).length > 0
	const reasons: AttentionReason[] = []
	if (humanStep) {
		reasons.push('human-step')
	}
	if (alarmed) {
		reasons.push('alarm')
	}
	if (!humanStep && outcome === null && canFinishByItself(ctx) === false) {
		reasons.push('stalled')
	}
	return {
		needsAttention: humanStep || alarmed,
		reasons,
		settled: liftPhase(ctx) === 'settled',
		outcome,
	}
}

/** A transition between two attention readings — what a notifier delivers. */
export type AttentionEvent = 'needs-attention' | 'cleared' | 'settled'

/**
 * The transitions between two readings (e.g. before/after a fact merge), for a notifier to deliver.
 * `'needs-attention'` on a false→true `needsAttention` edge, `'cleared'` on a true→false edge,
 * `'settled'` on a false→true `settled` edge. A settling that also clears emits both, `'settled'`
 * last; no event when nothing changed.
 */
export function attentionEvents(before: AttentionState, after: AttentionState): readonly AttentionEvent[] {
	const events: AttentionEvent[] = []
	if (!before.needsAttention && after.needsAttention) {
		events.push('needs-attention')
	}
	if (before.needsAttention && !after.needsAttention) {
		events.push('cleared')
	}
	if (!before.settled && after.settled) {
		events.push('settled')
	}
	return events
}

/* ── actions → facts ──────────────────────────────────────────────────────────────────── */

/**
 * The {@link SignedFact} a chosen action produces, ready for the host's `FactSigner`
 * (`signer.sign(liftRef, toSignedFact(action, me), action.key)`). Pure — no signing happens here;
 * a high-key action still builds its fact (`key: 'high'`) and the host's signer returns `undefined`
 * cleanly when it holds no such key. Takes a projected {@link LiftAction} or a raw {@link Signable}
 * — the binding and `extends` fields come straight from the action; `signer` is the member signing.
 */
export function toSignedFact(action: LiftAction | Signable, signer: string): SignedFact {
	const binding = action.binding
	return {
		kind: action.kind,
		signer,
		key: action.key,
		...(binding?.tally !== undefined && { tally: binding.tally }),
		...(binding?.arc !== undefined && { arc: [...binding.arc] }),
		...(binding?.slot !== undefined && { slot: binding.slot }),
		...(action.extends !== undefined && { extends: action.extends }),
	}
}
