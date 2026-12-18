/**
 * Outcome detail — the **pure**, headless "explain the settled outcome in words" helpers behind the live
 * panel's step-5 detail (ux.md § Step 5). Two independent pieces, both unit-tested with no DOM:
 *   - {@link voidReasonSentence}: turn a `PaymentAnswer.reason` **code** into one plain sentence.
 *   - {@link harmByHop}: bucket a faulted payment's route members by hop-distance from the injected fault and
 *     judge the lift-containment pass/fail ("no harm beyond the fault's direct partners").
 *
 * ── Why these live in core (not the live panel) ──────────────────────────────────────────────────────
 * The live panel (`live/controls.ts`) is browser-only and gated by build + manual check, never jest. Both of
 * these are small decisions worth a unit test (a wrong void sentence, or a mis-bucketed harm count, is a
 * subtle lie), so they are pulled out here where `core/` is the tested tier. The panel only wires them.
 */

import type { Network } from 'tallysim'
import { hopsFromSources } from './hops.js'

/**
 * One plain sentence for a `PaymentAnswer.reason` **code** (the live answer carries a raw `VoidReason` string
 * such as `'refused-promise'`, never a sentence — see `tallysim`'s `state-query.ts`). Unknown or undefined
 * reasons fall back to a generic "did not commit" rather than printing a bare code.
 *
 * NOTE: `'expired'` is mapped for completeness, but the consensus layer effectively never emits it — a
 * deadline void comes through as `'voted-no-commit'` (a voter's NC at its own deadline). See the tallynet
 * consensus-metrics NOTE on `deriveVoidReason`.
 */
export function voidReasonSentence(reason: string | undefined): string {
	switch (reason) {
		case 'refused-promise': {
			return 'a partner refused to promise'
		}
		case 'voted-no-commit': {
			return 'a voter voted not to commit'
		}
		case 'stalled': {
			return 'the lift stalled — some voters could never be reached'
		}
		case 'expired': {
			return "the lift's deadline passed before it could settle"
		}
		default: {
			return 'the lift did not commit'
		}
	}
}

/**
 * What {@link harmByHop} measures over: the network graph, the fault seeds (hop 0), the route, and the raw
 * outcome facts it needs to decide how many route members were actually **harmed** (diverged from the lift's
 * overall outcome). The helper owns the harm semantics — the caller just forwards the settled lift's facts.
 */
export interface HarmByHopInput {
	/** The network whose undirected tally graph the hop distances are measured over. */
	network: Network
	/**
	 * The entities to measure hops **from** — every injected fault's seed(s), all at hop 0. An entity fault
	 * seeds its entity; a tally fault seeds both of that tally's endpoints (per the ticket). Pass distinct ids.
	 */
	faultSeeds: readonly number[]
	/**
	 * The faulted payment's distinct route-member entity ids (the chosen plan's reconstructed node path,
	 * deduped). The caller reconstructs these from the chosen plan — this module only buckets them.
	 */
	routeMembers: readonly number[]
	/**
	 * The lift's settled outcome (`lift.outcome`) — decides whether a completion gap counts as divergence/harm.
	 * A lift is atomic: on a clean `commit` every member commits and on a clean `void` none does, so it is the
	 * outcome, not the raw completion count, that says who (if anyone) was torn away from the group decision.
	 */
	outcome: 'commit' | 'void' | 'pending'
	/** Route members that reached commit (`lift.cooperatingCommitted`). */
	cooperatingCommitted: number
	/** Cooperating route members (`lift.cooperatingMembers`) — the completion denominator. */
	cooperatingMembers: number
}

/**
 * The harm-by-hop verdict: how many route members sit at each hop-from-fault bucket, the **harmed** member
 * count, and the containment pass/fail. This is **not** a per-entity value-lost figure (the live answer carries
 * none) — it measures reach (route members by hop) plus how many members diverged from the lift's outcome.
 */
export interface HarmByHop {
	/** Route members bucketed by hop-from-fault: at the fault (0), its direct partners (1), and 2-or-more. */
	buckets: { hop0: number; hop1: number; hop2plus: number }
	/**
	 * Members whose settled state **diverged** from the lift's overall outcome — the harm figure (see
	 * {@link harmFromOutcome}). 0 under correct protocol behaviour for every outcome; non-zero only on a torn
	 * (non-atomic) outcome.
	 */
	harmed: number
	/**
	 * The lift-containment pass/fail: PASS iff `harmed <= hop0 + hop1`. A byzantine actor can only alter the
	 * ledgers of entities it shares a tally with — its direct partners, hop ≤ 1 (design.md principle 5). An
	 * entity at hop ≥ 2 shares no tally with the fault and is structurally immune, so any **harmed** (diverged)
	 * member must lie within hop ≤ 1 for containment to hold.
	 *
	 * "Harm" is outcome-aware, not a raw completion gap: a clean **void** harms nobody (every hold released, no
	 * ledger moved — `harmed` 0), a clean **commit** harms nobody (everyone committed), and a **pending** lift
	 * made no decision for anyone to diverge from (`harmed` 0). So under correct behaviour this is PASS for
	 * **all three** outcomes. It flips to FAIL only on a genuinely torn outcome — a member that did not commit
	 * under an overall commit, or one that *did* commit under an overall void (broken atomicity) — beyond the
	 * fault's direct reach. That is the "break it and see" alarm; a correct faulted run never trips it.
	 */
	contained: boolean
}

/**
 * The harm figure for a settled lift: how many route members **diverged** from the lift's overall outcome,
 * computed from the outcome plus the raw completion counts. A lift is atomic, so divergence is the honest
 * measure of harm — not the raw completion gap, which is non-zero for every member on a perfectly correct void.
 *
 *   - `commit` ⇒ members that did **not** commit despite the commit decision (`cooperatingMembers −
 *     cooperatingCommitted`) — a torn commit.
 *   - `void`   ⇒ members that **did** commit despite the void decision (`cooperatingCommitted`) — a torn void.
 *   - `pending`⇒ 0 — no decision was reached, so there is nothing to diverge from (credit may still be held,
 *     but a held hold is not a ledger divergence; see the pending note in design.md).
 *
 * All three are 0 under correct protocol behaviour. Clamped ≥ 0 and truncated defensively.
 */
function harmFromOutcome(outcome: HarmByHopInput['outcome'], cooperatingMembers: number, cooperatingCommitted: number): number {
	const members = Math.max(0, Math.trunc(cooperatingMembers))
	const committed = Math.max(0, Math.trunc(cooperatingCommitted))
	switch (outcome) {
		case 'commit': {
			return Math.max(0, members - committed) // torn commit: members that failed to commit
		}
		case 'void': {
			return committed // torn void: members that committed despite the overall void
		}
		case 'pending': {
			return 0 // no decision ⇒ nothing to diverge from
		}
	}
}

/**
 * Bucket a faulted payment's route members by their hop distance from the injected fault(s) and judge
 * containment. Pure: a single multi-seed BFS over the undirected tally graph ({@link hopsFromSources}), then a
 * 0 / 1 / 2+ bucketing of the route members, and an outcome-aware harm figure ({@link harmFromOutcome}). A route
 * member unreachable from every fault seed (a different graph component) is bucketed as 2+ — it is structurally
 * beyond the fault's direct reach. See {@link HarmByHop.contained} for the pass/fail rationale.
 */
export function harmByHop(input: HarmByHopInput): HarmByHop {
	const harmed = harmFromOutcome(input.outcome, input.cooperatingMembers, input.cooperatingCommitted)
	const hops = hopsFromSources(input.network, input.faultSeeds)
	let hop0 = 0
	let hop1 = 0
	let hop2plus = 0
	for (const member of input.routeMembers) {
		const hop = hops.get(member)
		if (hop === 0) {
			hop0 += 1
		} else if (hop === 1) {
			hop1 += 1
		} else {
			// hop >= 2, or undefined (unreachable from any fault seed ⇒ shares no tally with it ⇒ beyond reach).
			hop2plus += 1
		}
	}
	return { buckets: { hop0, hop1, hop2plus }, harmed, contained: harmed <= hop0 + hop1 }
}
