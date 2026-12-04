/**
 * The **inspector derivation**: the pure, headless logic behind the pinned details panel (ux.md § One payment
 * § Inspector). Given a pinned selection — an entity id or an *exact* tally index — plus the loaded
 * trace/active-set/hops state at a `currentTime`, {@link deriveInspector} returns the panel's content as plain
 * data: what the thing is, its role in the payment, and a timed list of what happened to it. A later ticket
 * (`tallysim-viewer-inspector-panel`) renders this data to DOM; this module owns no colour, palette or DOM, so
 * it stays unit-testable with hand-built fixtures.
 *
 * ── The omission rule (load-bearing) ────────────────────────────────────────────────────────────────
 * ux.md: "Fields the loaded data does not carry are omitted, not shown empty." So every field the trace does
 * not carry is an **absent optional** here — never an empty string, a `0` placeholder or a raw code. Phase-1
 * traces carry no profiles, no live tally balances and no pending holds, so those fields are simply unset; the
 * structure still lists them (as optionals) to document the full intended panel for later phases.
 *
 * ── What this reuses (no duplicated logic) ──────────────────────────────────────────────────────────
 *   - `core/narration.ts` — each "what happened" line is an event run through {@link narrate}; prune-reason
 *     wording comes from the shared {@link pruneReasonText}. This module re-words nothing.
 *   - `core/timeline.ts` — the caller passes the {@link ActiveSet} at `currentTime` (we do not re-derive it);
 *     tally settlement/rejection read from its `consensus.edges` / `pruned`.
 *   - `core/hops.ts` — the {@link HopModel} gives an entity's hop-from-payer and a tally's asked-at-hop.
 *   - `core/trace-index.ts` — the {@link TraceIndex} gives the network, the query (payer/recipient/amount) and
 *     the settled lift's route; the {@link LiftResolver} decodes consensus member keys to entity ids.
 *
 * ── Which events "touch" an entity ──────────────────────────────────────────────────────────────────
 * The "what happened to it" list is this session's events whose resolved entity is the selection — resolved the
 * same way `replay/controls.ts`'s `entityOfEvent` does: a discovery event's `nodeId` is an entity id; a
 * consensus event's `nodeId` is a member key (via the resolver). An event touches entity X if X is any of its
 * resolved endpoints — at minimum the primary `nodeId`, plus a `record-pushed`'s `to` (so a pushed record shows
 * in the receiver's history too). See {@link entitiesTouchedBy}.
 */

import { entityId, type Network, type Tally } from 'tallysim'
import type { PruneReason, TraceEvent } from 'tallynet'
import type { LiftResolver, TraceIndex } from './trace-index.js'
import type { ActiveSet } from './timeline.js'
import type { HopModel } from './hops.js'
import { narrate, pruneReasonText, type NarrationContext } from './narration.js'

/** What is pinned. A tally is pinned by its **exact** index (edge key), so two tallies between one pair stay distinct. */
export type InspectorSelection = { kind: 'entity'; entity: number } | { kind: 'tally'; tally: number }

/** Everything {@link deriveInspector} reads. The caller passes the already-derived `active`/`hops` so we never re-derive them. */
export interface InspectorInput {
	/** The pinned entity or tally. */
	selection: InspectorSelection
	/** The loaded, indexed trace (network, queries, settled lifts). */
	index: TraceIndex
	/** The selected payment's session code. */
	sessionCode: string
	/** The index-timeline active set at `currentTime` (lit/pruned/consensus state) — passed in, not re-derived. */
	active: ActiveSet
	/** The selected session's hop model (on-path distance / asked-at-hop), when a payer exists. */
	hops?: HopModel
	/** The lift resolver (`createLiftResolver(lift)`) for the selected session, when it settled a lift. */
	resolver?: LiftResolver
	/** The playback head: the history re-derives at this time (`time ≤ currentTime`). */
	currentTime: number
}

/** One line in an entity's "what happened to it" list: when it happened, and the narration sentence. */
export interface InspectorEventLine {
	time: number
	text: string
}

/**
 * The inspected entity's role in the selected payment. Every field but {@link inPayment} is an **absent
 * optional** when it does not apply; `inPayment` is `false` when the payment never touched the entity
 * (ux.md: "not in this payment"). Nominator links ("nominated by whom") are a known trace-format gap and are
 * never emitted (see `docs/design.md` § Consensus phase, format gaps).
 */
export interface EntityRole {
	/** The entity is the payer (`query.from`). */
	payer?: boolean
	/** The entity is the recipient (`query.to`). */
	recipient?: boolean
	/** The entity sits on the settled lift's route. */
	onPath?: boolean
	/** The entity cast a voter vote — `participant` (a route voter) by the only path an entity id reaches here. */
	voter?: 'participant' | 'referee'
	/** Breadth-first hops from the payer, when a hop model is supplied and the entity is reachable in the graph. */
	hopFromPayer?: number
	/** `false` when the payment never touched this entity (no role, no events) — ux.md's "not in this payment". */
	inPayment: boolean
}

/**
 * One tally the inspected entity holds — a Balances row. Carries the **exact** tally index so a click can pin
 * that tally, the partner and which side the entity holds, and the two static credit limits (always in the
 * network). `balance`/`pendingHolds` are absent in phase-1 (no live tally balance in the trace).
 */
export interface EntityTallyRow {
	/** The exact tally index (edge key) — lets the DOM row pin this precise tally. */
	tally: number
	/** The other endpoint of the tally, from the inspected entity's view. */
	partner: number
	/** Which side the inspected entity holds on this tally. */
	side: 'stock' | 'foil'
	/** How far the stock lets the foil owe it (`Infinity` = unbounded; kept as Infinity for the DOM to format). */
	stockCreditLimit: number
	/** How far the foil lets the stock owe it (`Infinity` = unbounded). */
	foilCreditLimit: number
	/** The live balance — absent in phase-1 (the trace carries no live tally balance). */
	balance?: number
	/** Pending holds against this tally — absent (not in the trace format). */
	pendingHolds?: number
}

/** A drawn profile property (phase-1: none — the trace carries no profile). */
export interface EntityProperty {
	label: string
	value: string | number
}

/** The derived content for a pinned **entity** (ux.md § Inspector § Entity). */
export interface InspectorEntityContent {
	kind: 'entity'
	/** What it is: the entity id (phase-1 traces carry nothing more for this section). */
	id: number
	/** The entity's profile, when the trace carries one (phase-1: absent). */
	profile?: string
	/** Drawn profile properties, when the trace carries them (phase-1: absent — the whole group is omitted). */
	properties?: EntityProperty[]
	/** The entity's net balance across its tallies, when the trace carries live balances (phase-1: absent). */
	netBalance?: number
	/** One selectable row per tally this entity holds (always derivable from the network). */
	tallies: EntityTallyRow[]
	/** The entity's role in this payment. */
	role: EntityRole
	/** Time-ordered list of this payment's events that touched the entity, in the narration's wording. */
	events: InspectorEventLine[]
}

/** The static facts of one tally, from the network snapshot (ux.md § Inspector § Tally § What it is). */
export interface TallyFacts {
	/** The exact tally index (edge key). */
	tally: number
	/** Entity holding the stock side. */
	stockHolder: number
	/** Entity holding the foil side. */
	foilHolder: number
	/** How far the stock lets the foil owe it (`Infinity` = unbounded; kept as Infinity for the DOM to format). */
	stockCreditLimit: number
	/** How far the foil lets the stock owe it (`Infinity` = unbounded). */
	foilCreditLimit: number
	/** The live balance — absent in phase-1 (the trace carries no live tally balance). */
	balance?: number
	/** Capacity now for value flowing stock → foil — absent in phase-1 (needs a live balance). */
	capacityStockToFoil?: number
	/** Capacity now for value flowing foil → stock — absent in phase-1 (needs a live balance). */
	capacityFoilToStock?: number
}

/** A tally's state in the selected payment (ux.md § Inspector § Tally § In this payment). Each field is absent when it does not apply. */
export interface TallyPaymentState {
	/** The hop of the entity that asked over this tally during the search (from the hop model). */
	askedAtHop?: number
	/** The tally sits on the settled lift's route. */
	onPath?: boolean
	/** The tally is a **discarded track** — every crossing was pruned and no query ever reached its far side. */
	rejected?: boolean
	/** Why it was rejected, in plain words — omitted when there is no recorded/wordable reason (never a raw code). */
	rejectedReason?: string
	/**
	 * A soft note for a **search-hop** tally (a query *did* reach its far side) that nonetheless dropped a
	 * candidate — almost always a loop-back the search correctly ignored. Surfaced so the detail is not lost, but
	 * NEVER as `rejected`: the tally is a real hop. Absent when the tally dropped nothing, or when no reason words.
	 */
	droppedCandidateNote?: string
	/** The tally's settlement phase, once a promise/settle has reached it by `currentTime`. */
	settlement?: 'promised' | 'committed' | 'released'
	/** The amount moved across this tally — the payment amount, present only once the tally has committed. */
	amountMoved?: number
}

/** The derived content for a pinned **tally** (ux.md § Inspector § Tally). */
export interface InspectorTallyContent {
	kind: 'tally'
	/** What it is: the two partners and the static credit limits. */
	facts: TallyFacts
	/** Its state in this payment. */
	inPayment: TallyPaymentState
}

/** The whole derived panel content — an entity or a tally. */
export type InspectorContent = InspectorEntityContent | InspectorTallyContent

/**
 * Derive the inspector panel content for a pinned selection. Pure: a function of the passed state, re-derived
 * at `currentTime`. Never throws — an off-path/unreached entity yields "not in this payment" with an empty
 * history, not an error.
 */
export function deriveInspector(input: InspectorInput): InspectorContent {
	if (input.selection.kind === 'entity') {
		return deriveEntity(input.selection.entity, input)
	}
	return deriveTally(input.selection.tally, input)
}

// ── Entity ────────────────────────────────────────────────────────────────────────────────────────

function deriveEntity(entity: number, input: InspectorInput): InspectorEntityContent {
	const events = whatHappened(entity, input)
	const tallies = entityTallyRows(entity, input.index.network)
	const role = entityRole(entity, input, events.length > 0)
	// profile / properties / netBalance are omitted — phase-1 traces carry none (see module header).
	return { kind: 'entity', id: entity, tallies, role, events }
}

/** This session's events (by `time ≤ currentTime`) whose resolved entity is `entity`, each narrated. Time-ordered. */
function whatHappened(entity: number, input: InspectorInput): InspectorEventLine[] {
	const ctx = narrationContext(input)
	const lines: InspectorEventLine[] = []
	for (const event of input.index.eventsForSession(input.sessionCode)) {
		if (event.time > input.currentTime) {
			continue
		}
		if (!entitiesTouchedBy(event, input.resolver).includes(entity)) {
			continue
		}
		lines.push({ time: event.time, text: narrate(event, ctx) })
	}
	// The session's events are stored in time order already; sort defensively so the "time-ordered" contract
	// holds even for a hand-built or out-of-order event list.
	return lines.sort((a, b) => a.time - b.time)
}

/**
 * The entity ids an event touches: a discovery event's `nodeId` is an entity id; a consensus event's `nodeId`
 * is a member key (resolved via the lift resolver). A `record-pushed` also touches its `to` member, so the
 * receiver's history shows the pushed record too. Mirrors `replay/controls.ts`'s `entityOfEvent`.
 */
function entitiesTouchedBy(event: TraceEvent, resolver: LiftResolver | undefined): number[] {
	if ('transactionCode' in event) {
		const ids: number[] = []
		const primary = resolver?.entityOfMember(event.nodeId)
		if (primary !== undefined) {
			ids.push(primary)
		}
		if (event.type === 'record-pushed') {
			const to = resolver?.entityOfMember(event.to)
			if (to !== undefined && to !== primary) {
				ids.push(to)
			}
		}
		return ids
	}
	const id = entityId(event.nodeId)
	return Number.isNaN(id) ? [] : [id]
}

/** One Balances row per tally the entity holds, carrying the exact index, partner, side and static credit limits. */
function entityTallyRows(entity: number, network: Network): EntityTallyRow[] {
	const rows: EntityTallyRow[] = []
	network.tallies.forEach((t: Tally, index: number) => {
		if (t.stock !== entity && t.foil !== entity) {
			return
		}
		const side = t.stock === entity ? 'stock' : 'foil'
		const partner = side === 'stock' ? t.foil : t.stock
		// balance / pendingHolds omitted — no live tally balance in a phase-1 trace.
		rows.push({ tally: index, partner, side, stockCreditLimit: t.stockCreditLimit, foilCreditLimit: t.foilCreditLimit })
	})
	return rows
}

/** The entity's role, derived from the query ends, the settled lift's route, the active voters and the hop model. */
function entityRole(entity: number, input: InspectorInput, hasEvents: boolean): EntityRole {
	const query = input.index.queryFor(input.sessionCode)
	const lift = input.index.liftFor(input.sessionCode)
	const role: EntityRole = { inPayment: false }
	if (query?.from === entity) {
		role.payer = true
	}
	if (query?.to === entity) {
		role.recipient = true
	}
	if (lift?.route.includes(entity)) {
		role.onPath = true
	}
	const voter = input.active.consensus?.voters.find((v) => v.node === entity)
	if (voter !== undefined) {
		role.voter = voter.role
	}
	const hop = input.hops?.nodeHops.get(entity)
	if (hop !== undefined) {
		role.hopFromPayer = hop
	}
	role.inPayment = Boolean(role.payer || role.recipient || role.onPath || role.voter !== undefined || hasEvents)
	return role
}

/** Build the {@link NarrationContext} for the session: its payer/recipient ends, member resolver and degree map. */
function narrationContext(input: InspectorInput): NarrationContext {
	const query = input.index.queryFor(input.sessionCode)
	const degree = degreeMap(input.index.network)
	return {
		payer: query?.from ?? -1,
		recipient: query?.to ?? -1,
		resolveMember: (key) => input.resolver?.entityOfMember(key),
		degreeOf: (entity) => degree.get(entity) ?? 0,
	}
}

/** Per-entity partner count (each tally is one partner for both its ends) — a count, not edge decoding. */
function degreeMap(network: Network): Map<number, number> {
	const degree = new Map<number, number>()
	for (const t of network.tallies) {
		degree.set(t.stock, (degree.get(t.stock) ?? 0) + 1)
		degree.set(t.foil, (degree.get(t.foil) ?? 0) + 1)
	}
	return degree
}

// ── Tally ─────────────────────────────────────────────────────────────────────────────────────────

function deriveTally(tallyIndex: number, input: InspectorInput): InspectorTallyContent {
	// NOTE: the tally index is assumed in range — the DOM only ever pins a real network tally (a Balances row or
	// a graph edge). The capacity-now/balance fields are omitted (no live balance in a phase-1 trace).
	const t = input.index.network.tallies[tallyIndex]
	const facts: TallyFacts = {
		tally: tallyIndex,
		stockHolder: t.stock,
		foilHolder: t.foil,
		stockCreditLimit: t.stockCreditLimit,
		foilCreditLimit: t.foilCreditLimit,
	}
	return { kind: 'tally', facts, inPayment: tallyPaymentState(tallyIndex, input) }
}

/** A tally's state in the payment: asked-at-hop, on-path, rejected (+reason), settlement phase and amount moved. */
function tallyPaymentState(tallyIndex: number, input: InspectorInput): TallyPaymentState {
	const state: TallyPaymentState = {}
	const askedHop = input.hops?.tallyHops.get(tallyIndex)
	if (askedHop !== undefined) {
		state.askedAtHop = askedHop
	}
	const lift = input.index.liftFor(input.sessionCode)
	if (lift?.tallyPath.includes(tallyIndex)) {
		state.onPath = true
	}
	const prunedEntry = input.active.pruned.find((p) => p.tally === tallyIndex)
	if (prunedEntry !== undefined) {
		// `active.pruned` is the discarded set only (every crossing pruned, none received) → a true rejection.
		state.rejected = true
		const text = pruneReasonText(prunedEntry.reason)
		if (text !== undefined) {
			state.rejectedReason = text // omitted when the reason has no wording — never a raw code (ux.md edge case)
		}
	} else {
		// A received search hop may still have dropped a (loop-back) candidate on its nonce. Surface that as a soft
		// note from the edge's full reason set — never as `rejected`, since a query did reach the tally's far side.
		const note = droppedCandidateNote(input.active.edges.find((e) => e.tally === tallyIndex)?.pruneReasons)
		if (note !== undefined) {
			state.droppedCandidateNote = note
		}
	}
	const edge = input.active.consensus?.edges.find((e) => e.tally === tallyIndex)
	if (edge !== undefined) {
		state.settlement = edge.phase
		if (edge.phase === 'committed') {
			const amount = input.index.queryFor(input.sessionCode)?.amount
			if (amount !== undefined) {
				state.amountMoved = amount // the lift moved the payment amount across every committed route hop
			}
		}
	}
	return state
}

/**
 * The soft "a candidate was dropped here" note for a search-hop tally that carried one or more prunes (a
 * loop-back the search ignored). Words each distinct reason via the shared {@link pruneReasonText}; returns
 * `undefined` when there is nothing to word (no prunes, or none with wording) so the caller omits the field
 * rather than surface an empty row or a raw code.
 */
function droppedCandidateNote(reasons: readonly PruneReason[] | undefined): string | undefined {
	if (reasons === undefined || reasons.length === 0) {
		return undefined
	}
	const worded = [...new Set(reasons)].map(pruneReasonText).filter((text): text is string => text !== undefined)
	if (worded.length === 0) {
		return undefined
	}
	return `a candidate here was dropped during the search (${worded.join('; ')})`
}
