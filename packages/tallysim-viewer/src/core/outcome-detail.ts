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

/** What {@link harmByHop} measures over: the network graph, the fault seeds (hop 0), the route, and the shortfall. */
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
	 * The settlement shortfall: route members that did **not** reach commit (`cooperatingMembers −
	 * cooperatingCommitted`, clamped ≥ 0). Omitted ⇒ 0 (a clean commit, or a clean void with holds released).
	 */
	stranded?: number
}

/**
 * The harm-by-hop verdict: how many route members sit at each hop-from-fault bucket, the settlement shortfall,
 * and the containment pass/fail. This is **not** a per-entity value-lost figure (the live answer carries none)
 * — it measures reach (route members by hop) plus the completion shortfall.
 */
export interface HarmByHop {
	/** Route members bucketed by hop-from-fault: at the fault (0), its direct partners (1), and 2-or-more. */
	buckets: { hop0: number; hop1: number; hop2plus: number }
	/** The settlement shortfall carried through from the input (route members that did not reach commit). */
	stranded: number
	/**
	 * The lift-containment pass/fail: PASS iff `stranded <= hop0 + hop1`. A byzantine actor can only alter the
	 * ledgers of entities it shares a tally with — its direct partners, hop ≤ 1 (design.md principle 5). An
	 * entity at hop ≥ 2 shares no tally with the fault and is structurally immune, so any un-completed member
	 * must lie within hop ≤ 1 for containment to hold. Under correct behaviour this is always PASS; it flips to
	 * FAIL only if a loss ever leaked beyond the fault's direct reach — the "break it and see" alarm.
	 */
	contained: boolean
}

/**
 * Bucket a faulted payment's route members by their hop distance from the injected fault(s) and judge
 * containment. Pure: a single multi-seed BFS over the undirected tally graph ({@link hopsFromSources}), then a
 * 0 / 1 / 2+ bucketing of the route members. A route member unreachable from every fault seed (a different
 * graph component) is bucketed as 2+ — it is structurally beyond the fault's direct reach. See
 * {@link HarmByHop.contained} for the pass/fail rationale.
 */
export function harmByHop(input: HarmByHopInput): HarmByHop {
	const stranded = Math.max(0, Math.trunc(input.stranded ?? 0))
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
	return { buckets: { hop0, hop1, hop2plus }, stranded, contained: stranded <= hop0 + hop1 }
}
