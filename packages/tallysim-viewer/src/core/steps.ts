/**
 * The One-payment **five-step model**. From a recorded run's already-derived state at a `currentTime`, it
 * says which of the five steps (Payment, Search, Paths, Settle, Outcome) is current, gives each step a
 * collapsed one-line summary, fills the Settle sub-phase checklist, and writes the final Outcome line.
 *
 * ── Pure, and fed derived state (not a Timeline) ────────────────────────────────────────────────────
 * {@link deriveSteps} reads what the playback tier has **already computed** — the session's header
 * {@link TraceQueryEntry}/{@link TraceLiftEntry} and its {@link ActiveSet} at the current head (from
 * {@link Timeline.deriveActiveSet}) — never a live clock or timeline. So it is unit-tested headless and the
 * browser ticket (`tallysim-viewer-task-bottom-ui`) binds a thin five-step DOM over {@link PaymentStepModel}
 * with no logic of its own. Because the active set is recomputed from scratch at every `currentTime`, so is
 * this model: a backward scrub un-settles and re-reads, it never replays.
 *
 * ── The five steps (ux.md § One payment) ────────────────────────────────────────────────────────────
 *   1. **Payment** — the selected payment: who pays whom, how much, and its outcome once known.
 *   2. **Search** — the route search spreading outward; how far it reached and how many paths it found. If
 *      the run ends here having found nothing, this is the terminal **"No path found."** state.
 *   3. **Paths** — the chosen route (exact, from the lift header) plus how many routes the search found. The
 *      per-route clickable rows (each with its exact shape, reconstructed from the `plan-found` paths) are built
 *      in the DOM tier; this pure model carries the chosen route and the found count only (design.md § Found routes).
 *   4. **Settle** — the atomic sign-and-settle, as a four-line checklist (record out, promises, votes,
 *      outcome spreads).
 *   5. **Outcome** — the one-line result: Committed / Voided (with the plain reason) / Unsettled.
 *
 * The **current** step is the furthest the head has reached: a settled decision ⇒ 5; a promise in flight ⇒ 4;
 * a found plan ⇒ 3; otherwise 2 (step 1 is `done` the moment a payment is selected, which replay always has).
 * A run that ends at step 4 with no decision (a **stalled** lift) is shown at step 5 with the "Unsettled"
 * outcome — the run is over, so its (non-)result is the current thing to read, never a spinner.
 *
 * ── Recorded vs live ({@link DeriveStepsInput.mode}) ────────────────────────────────────────────────
 * A **recorded** run (a loaded trace) never has an actionable step 1 — the payment is already chosen — so this
 * model splits it out as {@link PaymentStepModel.heading} and returns only the four numbered steps (Search…
 * Outcome), whose {@link StepLine.displayNumber} runs 1–4 while their logical {@link StepLine.id} stays 2–5. A
 * **live** run keeps all five steps (step 1 titled "Choose payer and recipient"), numbered 1–5. The ids never
 * move, so `current` and every id-keyed branch is mode-independent; only the heading split and the rendered
 * numeral differ.
 */

import type { TraceEvent } from 'tallynet'
import type { TraceLiftEntry, TraceQueryEntry } from 'tallysim'
// NOTE: core → replay import. `liftRoute`/`liftOutcome` are pure header-reading helpers that happen to live in
// the replay tier; reusing them avoids re-deriving the chosen route. No cycle (routes.ts imports only core
// types), but if the layering ever bites, promote these two functions into core/.
import { liftOutcome, liftRoute, type LiftOutcome, type LiftRoute } from '../replay/routes.js'
import type { ActiveSet, ConsensusState } from './timeline.js'
import type { LiftResolver } from './trace-index.js'

/** The step numbers, in order. 1 Payment, 2 Search, 3 Paths, 4 Settle, 5 Outcome. */
export type StepId = 1 | 2 | 3 | 4 | 5

/**
 * A step's position relative to the current head:
 *   - `done` — the head has moved past it (collapsed to its summary line, reopenable in the UI);
 *   - `current` — where the head is now;
 *   - `unreached` — not yet reached (shown inert).
 */
export type StepPhase = 'done' | 'current' | 'unreached'

/** One step's row in the task panel: its stable id, rendered numeral, title, phase, and collapsed summary. */
export interface StepLine {
	/** The stable logical step id (1 Payment … 5 Outcome) — fixed across modes, keyed by every switch/comparison. */
	id: StepId
	/**
	 * The numeral the UI renders for this step, independent of the stable logical {@link id}. Live: `=== id`
	 * (1–5). Recorded: `id - 1` (Search reads "1" … Outcome "4"), since the recorded panel shows no numbered
	 * step 1 — the payment is the panel's heading instead.
	 */
	displayNumber: number
	title: string
	phase: StepPhase
	/** The collapsed one-liner the UI shows under the title (always meaningful, even when unreached). */
	summary: string
}

/**
 * The Settle step's four sub-phase lines (ux.md § Step 4), each a ready-to-render string:
 *   - {@link recordGoesOut} — "reached N of M" (route nodes a record/promise has touched, of all route nodes);
 *   - {@link promises} — "K of M promised" (hops a promise has reached, of all hops);
 *   - {@link votes} — "commit C, no-commit NC". The "needed X of Y" **threshold is not in the trace**, so it is
 *     deliberately absent (never fabricated — see the NOTE at the vote count below);
 *   - {@link outcomeSpreads} — the settle result once decided ("settled on T of T tallies" on commit, "holds
 *     released" on void), or "awaiting outcome" while still in flight.
 */
export interface SettleChecklist {
	recordGoesOut: string
	promises: string
	votes: string
	outcomeSpreads: string
}

/**
 * The cost figures the **trace itself carries** (ux.md § Step 5). Figures the format does not record (messages,
 * signatures, credit held and for how long) are **omitted, not shown empty** — so a caller renders only what
 * is present.
 */
export interface OutcomeCost {
	/** How many entities the search reached (the discovery active set's node count). */
	entitiesReached: number
	/** Virtual-time from the run's first event to the `settled` event, when both are known; else omitted. */
	timeToSettle?: number
}

/** The Outcome step's one line (ux.md § Step 5): the badge, the plain sentence, and the trace-carried cost. */
export interface OutcomeLine {
	/** The outcome badge — committed / voided / stalled (stalled reads as "Unsettled" in the text). */
	outcome: LiftOutcome
	/** The plain-English result sentence. */
	text: string
	/** The cost figures the trace carries; present once the outcome is known. */
	cost: OutcomeCost
}

/** The terminal "No path found" detail (ux.md § Step 2), present only when the search ended empty. */
export interface NoPathInfo {
	/** The search depth the query ran to (from the header), so the UI can say how far it looked. */
	searchedDepth: number
	/**
	 * The whole-network comparison ("…a path exists (5 hops) but the search depth was 4"). The caller fills this
	 * after `deriveSteps` returns, from `core/oracle-check.ts` (`checkNoRoute`); this module never runs an oracle,
	 * so it is left undefined here.
	 */
	comparison?: string
}

/**
 * The Paths step's **pure** data (ux.md § Step 3): the settled lift's chosen route (read straight from the lift
 * header) plus how many routes the search has found by the current head. The found routes' exact shapes are now
 * recorded (format v3 carries each `plan-found` path), but reconstructing them needs the de-anonymiser — a
 * controller-held concern — so the clickable per-route rows are built in `replay/controls.ts` from the route
 * source; this pure model carries only the count (design.md § Found routes).
 */
export interface PaymentPathsModel {
	/** The chosen route (the "A" row): exact nodes + tallies from the lift header. Absent on a no-lift run. */
	route?: LiftRoute
	/** How many routes the search has found by the current head (`active.foundPlans.length`); 0 before the first. */
	foundCount: number
}

/** The whole five-step model the task panel binds to at one `currentTime`. */
export interface PaymentStepModel {
	/** The furthest step the head has reached (what the panel highlights as current). */
	current: StepId
	/**
	 * The panel heading above the numbered steps — the selected payment ("{from} pays {to}, {amount}", with the
	 * outcome appended once decided). Set for a **recorded** run only (where the payment is a heading, not a
	 * numbered step); `undefined` for a live run (there the payment is the numbered step 1).
	 */
	heading?: string
	/** The step rows, in order, each with its phase + summary: four for a recorded run (Search…Outcome), five for live. */
	steps: StepLine[]
	/** The Paths step data (chosen route + other-plans count). */
	paths: PaymentPathsModel
	/** The Settle checklist — present once step 4 is reached (a promise is in flight or the lift settled). */
	settle?: SettleChecklist
	/** The Outcome line — present once the outcome is known (settled, or a stalled lift at the run's end). */
	outcome?: OutcomeLine
	/** The terminal no-path detail — present only when the search ended having found nothing. */
	noPath?: NoPathInfo
}

/** What {@link deriveSteps} needs: the session's header entries, its active set, and two run-level facts. */
export interface DeriveStepsInput {
	/**
	 * Which panel this model feeds. `recorded` (a loaded trace) splits the payment out as the panel
	 * {@link PaymentStepModel.heading} and drops it from {@link PaymentStepModel.steps}, so the numbered list
	 * starts at Search; `live` keeps the payment as numbered step 1 (titled "Choose payer and recipient").
	 * Required — the two panels number their steps differently, so no safe default exists.
	 */
	mode: 'recorded' | 'live'
	/** The selected payment's header entry (payer/recipient/amount/depth). */
	query: TraceQueryEntry
	/** The lift the session settled into, if any (absent on a discovery-only / no-path run). */
	lift?: TraceLiftEntry
	/** The session's derived view at the current head (from {@link Timeline.deriveActiveSet}). */
	active: ActiveSet
	/** The network's entity count (the "of M" in the search reach). */
	entityCount: number
	/** Whether the head is at/after this session's last event time (so an empty search is final, not mid-scrub). */
	atEnd: boolean
	/** The run's first event time, for the time-to-settle cost; omit if unknown (then that figure is omitted). */
	startTime?: number
	/** The entity that refused to promise, for the void reason; omit if not derivable (then a generic reason). */
	refuserEntity?: number
}

const STEP_TITLES: Record<StepId, string> = { 1: 'Payment', 2: 'Search', 3: 'Paths', 4: 'Settle', 5: 'Outcome' }

/**
 * A step's title for a given mode. Only step 1 differs: a **live** run keeps it as a numbered action, so it
 * reads "Choose payer and recipient"; every other title (and recorded step 1, which is sliced out of the
 * rendered list) comes straight from {@link STEP_TITLES}.
 */
function stepTitle(id: StepId, mode: 'recorded' | 'live'): string {
	return id === 1 && mode === 'live' ? 'Choose payer and recipient' : STEP_TITLES[id]
}

/** `"n thing"` / `"n things"` — simple count pluralisation for the summary lines. */
function plural(n: number, singular: string): string {
	return `${n} ${n === 1 ? singular : `${singular}s`}`
}

/** The distinct entity count on a route (a circular route's repeated origin counted once). */
function distinctRouteNodeCount(route: readonly number[]): number {
	return new Set(route).size
}

/** Has the lift reached settlement animation — a promise in flight or a settled decision? */
function hasPromised(consensus: ConsensusState | undefined): boolean {
	return consensus !== undefined && (consensus.nodes.length > 0 || consensus.edges.length > 0)
}

/**
 * The first entity to **refuse** to promise (a `promise-signed` with `signatureType: 'NP'`), resolved to its
 * entity id — the plain reason a lift voided. Scans the session's events for this lift only. Returns
 * `undefined` when no refusal is recorded or its member key does not resolve (the caller then shows a generic
 * reason). Pure; the caller passes the lift's {@link LiftResolver} (from `createLiftResolver`).
 */
export function findRefuser(events: readonly TraceEvent[], lift: TraceLiftEntry, resolver: LiftResolver): number | undefined {
	for (const event of events) {
		if (event.type === 'promise-signed' && event.transactionCode === lift.transactionCode && event.signatureType === 'NP') {
			const id = resolver.entityOfMember(event.nodeId)
			if (id !== undefined) {
				return id
			}
		}
	}
	return undefined
}

/**
 * Which step the head has reached: a settled decision (or a stalled lift at the run's end) ⇒ 5; a promise in
 * flight ⇒ 4; a found plan ⇒ 3; otherwise 2. Step 1 is never "current" — a payment is always selected in
 * replay, so the search (step 2) is the earliest live step.
 */
function deriveCurrentStep(input: DeriveStepsInput): StepId {
	const consensus = input.active.consensus
	const settled = consensus?.decision !== undefined
	const stalledTerminal = input.atEnd && input.lift !== undefined && hasPromised(consensus) && !settled
	if (settled || stalledTerminal) {
		return 5
	}
	if (hasPromised(consensus)) {
		return 4
	}
	if (input.active.foundPlans.length > 0) {
		return 3
	}
	return 2
}

/** A step's phase from the current step: before it is `done`, it is `current`, after it is `unreached`. */
function phaseOf(id: StepId, current: StepId): StepPhase {
	if (id < current) {
		return 'done'
	}
	return id === current ? 'current' : 'unreached'
}

/** Step 1 summary: "{from} pays {to}, {amount}", with the outcome word appended once the lift has settled. */
function paymentSummary(input: DeriveStepsInput): string {
	const base = `${input.query.from} pays ${input.query.to}, ${input.query.amount}`
	const decision = input.active.consensus?.decision
	return decision === undefined ? base : `${base}: ${liftOutcome(decision)}`
}

/** Step 2 summary: the terminal "No path found." or the live reach "reached N of M entities, K paths so far". */
function searchSummary(input: DeriveStepsInput, noPath: NoPathInfo | undefined): string {
	if (noPath !== undefined) {
		return 'No path found.'
	}
	const reached = input.active.nodes.length
	const found = input.active.foundPlans.length
	return `reached ${reached} of ${input.entityCount} entities, ${plural(found, 'path')} so far`
}

/** Step 3 collapsed summary: a truthful count of the routes found by the current head ("3 routes found"), since
 *  the expanded body now lists each found route's exact shape (no "shape not recorded" claim). */
function pathsSummary(paths: PaymentPathsModel): string {
	if (paths.foundCount === 0) {
		return 'no paths yet'
	}
	return `${plural(paths.foundCount, 'route')} found`
}

/** The Settle checklist from the consensus state and the lift's route/hop counts (ux.md § Step 4). */
function deriveSettle(consensus: ConsensusState, lift: TraceLiftEntry): SettleChecklist {
	const routeNodes = distinctRouteNodeCount(lift.route)
	const reached = consensus.nodes.filter((n) => n.phase === 'promised' || n.phase === 'voted' || n.phase === 'settled').length
	const hops = lift.tallyPath.length
	const promised = consensus.edges.filter((e) => e.phase === 'promised' || e.phase === 'committed' || e.phase === 'released').length
	// NOTE: the "needed X of Y" vote threshold is NOT in the trace (no event carries the quorum), so we report
	// only the raw tallies and never fabricate a denominator. Phase 2 can surface the threshold if it is recorded.
	const commit = consensus.voters.filter((v) => v.vote === 'C').length
	const noCommit = consensus.voters.filter((v) => v.vote === 'NC').length
	// NOTE: on a settled lift the timeline bumps EVERY route node to `settled` (commit or void), so after a
	// *void* `reached` reads the full node count even if the record only reached part of the path before the
	// refusal — correct on commit, an overcount on a partial-reach void. The acted-node count is unrecoverable
	// post-settlement; `promises` (edge-based) stays accurate. Tracked in debt-tallysim-viewer-settle-reach-void.
	return {
		recordGoesOut: `reached ${reached} of ${routeNodes}`,
		promises: `${promised} of ${hops} promised`,
		votes: `commit ${commit}, no-commit ${noCommit}`,
		outcomeSpreads: settleOutcomeLine(consensus.decision, hops),
	}
}

/** The fourth checklist line: the settle result, or "awaiting outcome" while still in flight / stalled. */
function settleOutcomeLine(decision: ConsensusState['decision'], hops: number): string {
	if (decision === 'commit') {
		return `settled on ${hops} of ${hops} tallies`
	}
	if (decision === 'void') {
		return 'holds released'
	}
	return 'awaiting outcome'
}

/** The Outcome line (ux.md § Step 5): the badge, the plain sentence, and the trace-carried cost. */
function deriveOutcome(input: DeriveStepsInput): OutcomeLine {
	const consensus = input.active.consensus
	const outcome = liftOutcome(consensus?.decision)
	return { outcome, text: outcomeText(outcome, input.refuserEntity), cost: deriveCost(input) }
}

/** The plain result sentence for each outcome; the void reason names the refuser when known (ux.md § Step 5). */
function outcomeText(outcome: LiftOutcome, refuserEntity: number | undefined): string {
	if (outcome === 'committed') {
		return 'Committed'
	}
	if (outcome === 'voided') {
		const reason = refuserEntity !== undefined ? `entity ${refuserEntity} refused to promise` : 'a partner refused to promise'
		return `Voided: ${reason}`
	}
	return 'Unsettled: voters could not be reached'
}

/** The cost figures the trace carries: entities reached always; time-to-settle only when both times are known. */
function deriveCost(input: DeriveStepsInput): OutcomeCost {
	const settledTime = input.active.consensus?.settledTime
	const entitiesReached = input.active.nodes.length
	if (settledTime !== undefined && input.startTime !== undefined) {
		return { entitiesReached, timeToSettle: settledTime - input.startTime }
	}
	return { entitiesReached }
}

/**
 * Derive the {@link PaymentStepModel} for one session at the current head. Pure — call it fresh at every
 * `currentTime` (it is cheap and direction-independent, exactly like the active set it reads).
 */
export function deriveSteps(input: DeriveStepsInput): PaymentStepModel {
	const consensus = input.active.consensus
	const current = deriveCurrentStep(input)

	// Terminal no-path: the run ended at the search having found nothing and never built a lift.
	const noPath: NoPathInfo | undefined =
		input.atEnd && input.active.foundPlans.length === 0 && input.lift === undefined
			? { searchedDepth: input.query.depth }
			: undefined

	const paths: PaymentPathsModel = {
		route: input.lift !== undefined ? liftRoute(input.lift) : undefined,
		foundCount: input.active.foundPlans.length,
	}

	// Step 4 is reached once a promise is in flight; a lift is then always present (consensus implies a binding).
	const settle = hasPromised(consensus) && input.lift !== undefined ? deriveSettle(consensus as ConsensusState, input.lift) : undefined
	const outcome = current === 5 ? deriveOutcome(input) : undefined

	const summaries: Record<StepId, string> = {
		1: paymentSummary(input),
		2: searchSummary(input, noPath),
		3: pathsSummary(paths),
		4: settle !== undefined ? settle.promises : 'not started',
		5: outcome !== undefined ? outcome.text : 'pending',
	}
	const allSteps: StepLine[] = ([1, 2, 3, 4, 5] as StepId[]).map((id) => ({
		id,
		// Recorded hides the step-1 payment (it becomes the heading), so the numbered list starts at Search = 1.
		displayNumber: input.mode === 'recorded' ? id - 1 : id,
		title: stepTitle(id, input.mode),
		phase: phaseOf(id, current),
		summary: summaries[id],
	}))
	// Recorded: drop step 1 from the rendered list (it is the heading). The id-1..5 meaning stays internal, so
	// `current` and every id-keyed switch in the replay panel keep working against the unchanged ids 2..5.
	const steps = input.mode === 'recorded' ? allSteps.slice(1) : allSteps

	const model: PaymentStepModel = { current, steps, paths }
	if (input.mode === 'recorded') {
		model.heading = paymentSummary(input)
	}
	if (settle !== undefined) {
		model.settle = settle
	}
	if (outcome !== undefined) {
		model.outcome = outcome
	}
	if (noPath !== undefined) {
		model.noPath = noPath
	}
	return model
}
