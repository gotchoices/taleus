/**
 * Translate a replay's **derived** state into a plain styling {@link ReplayOverlay} the renderer applies — the
 * "what colour is each node/edge right now" step, kept **pure** (no sigma, no DOM) so it can be unit-tested and
 * so the renderer owns none of the replay's meaning. {@link controls.ts} calls this each frame with the
 * {@link ActiveSet} at the current time; {@link import('../graph/render.js').GraphView.setReplayOverlay} applies
 * the result.
 *
 * ── What the overlay encodes ───────────────────────────────────────────────────────────────────────
 *   - **Hop fill** — when {@link PaintInput.colourBy} is `'hops'`, a lit entity takes a colour from
 *     {@link Palette.hopScale} by its **hop distance from the payer** ({@link PaintInput.hops}): colour means
 *     *how far out the payment reached*, not search rounds. A lit node takes its own hop; a lit (non-pruned)
 *     tally takes the hop of the entity it **reaches** (its farther endpoint, `tallyReachHop`), so a ring's
 *     tallies and that ring's nodes read as one colour — hop N → step N−1. The **payer** (hop 0) takes **no**
 *     fill — it is marked by its ring only — so it rests neutral underneath its ring, and a graph-unreachable
 *     entity (absent from `nodeHops`) is likewise left **unkeyed** and rests neutral. Once a plan is found
 *     ({@link ActiveSet.foundPlans} non-empty) the **recipient** and its **final-hop tallies**
 *     ({@link HopModel.recipientFinalTallies}) are lit from the graph at their hop step, even though no discovery
 *     event ever reaches them (the recipient is found by a peer-match) — so a discovery-only run with no bound
 *     lift still reaches the recipient; a bound-lift run then greens over it (see **Found route**). Any other
 *     `colourBy` (`'payment-state'`, `'profile'`, `'balance'`) emits **no** hop fill; entities rest neutral and
 *     only the consensus layer below colours them. The `colourBy` selection itself is Phase C's legend dropdown.
 *   - **Role rings and vote badges** — each lit-or-roled node can carry one **ring** ({@link OverlayNodeStyle.ring})
 *     and zero or more **badges** ({@link OverlayNodeStyle.badges}) as plain names; the render tier draws the
 *     marks and resolves their colour from the palette by name (see `theme.ts`). The ring is the single
 *     highest-precedence role of: payer > recipient > fault (equivocator) > offline (sleeping) > slow (late) >
 *     voter. Badges accumulate: `C`/`V` from a participant's commit/no-commit vote, `!` for an equivocator, `↓`
 *     for a pull-recovered member. These replace the old recolour-by-sleeping/late fills (now `offline`/`slow`
 *     rings) — colour is never the sole channel, each ring/badge is backed by a legend row + narration wording.
 *   - **Discarded tracks** fade to {@link Palette.pruned} (distinct from a never-reached edge) and carry the
 *     reason as a hover note. {@link ActiveSet.pruned} now carries *only* discarded tracks — a tally a query
 *     never crossed to the far side (`core/timeline.ts`'s hop-vs-discarded rule) — so a received **search hop**
 *     keeps its hop colour even when a loop-back candidate was dropped on its nonce. Only a genuinely discarded
 *     track fades to rose, which is why the clean samples paint none.
 *   - **Isolate** — when a found route is selected, the overlay keys *only* that route's nodes/edges (in
 *     {@link Palette.found}) and sets {@link ReplayOverlay.dim}, so the renderer recedes everything else and the
 *     one route stands alone. In isolate mode the hop fill, the rings/badges, and the consensus layer are all
 *     suppressed by design (isolate stays the single green route selection).
 *   - **Found route** — when {@link PaintInput.foundRoute} is set (a plan has been found but the route is *not*
 *     isolated), the overlay keys that chosen route's nodes/edges in {@link Palette.found} at the `found` draw
 *     rank, **merging** over the spread (the route keeps its ring/hop fill underneath) and **leaving the rest of
 *     the graph shown**. It sits below the consensus layer, so the promise/commit walk overwrites each hop as it
 *     reaches it. This lights the recipient (and the final tally) the moment the plan is found — they never
 *     appear in a discovery frame — so the route visibly reaches them before the settlement colours walk
 *     (ux.md § Large networks item 10). Suppressed in isolate mode (isolate already owns the route).
 *   - **Consensus** — when {@link PaintInput.consensus} is set (a settling lift's state at `currentTime`), the
 *     sign-and-settle phase is layered **over** the spread marks: promised hops take {@link Palette.promised},
 *     a committed route turns solid {@link Palette.committed}, and a voided route's held hops flash
 *     {@link Palette.voidFlash} for {@link VOID_FLASH_MS} then clear back to their resting/discovery style. Over
 *     the settled nodes come the voter-model accents — {@link Palette.pulled} (a member recovered by a pull),
 *     {@link Palette.equivocator} (a both-faces signer), {@link Palette.contradiction} (an outcome-mismatch
 *     detector) — recolouring the node while keeping its settled size. Off-route *referee* voters have no entity
 *     id and are never drawn here (side panel counts them). The whole layer is composed last (consensus is later
 *     in event time than discovery, so it wins past settlement) and is **suppressed in isolate mode** (isolate
 *     stays the green route selection). See the design doc's *Consensus phase*.
 *
 * On top of the overlay {@link buildOverlay} produces, this module also exports {@link applyFocusResult} — the
 * Focus/Filter **hide/dim** fold the replay controller composes *after* `buildOverlay` (a `FocusResult` in, the
 * overlay mutated in place), kept here beside the key-mapping helpers rather than in the browser-only controller
 * so it can be unit-tested. It is the one overlay channel not built by `buildOverlay` itself.
 *
 * This module is sigma-free on purpose: it imports only the key-mapping helpers (`edgeKeyForTally`,
 * `entityName`) that are the one documented place the tally-index↔edge-key and id↔node-key conventions live.
 */

import { entityName } from 'tallysim'
import { edgeKeyForTally } from '../graph/model.js'
import { drawRank } from '../core/draw-order.js'
import type { FocusResult } from '../core/focus.js'
import type {
	ActiveSet,
	ConsensusDecision,
	ConsensusEdgeState,
	ConsensusNodeState,
	ConsensusState,
} from '../core/timeline.js'
import { hopRampIndex, type HopModel } from '../core/hops.js'
import type { ColourBy } from '../core/legend.js'
import type { ImportantNodeSets } from '../core/lod.js'
import type { Palette } from '../app/theme.js'

/** A node's role ring (the render tier draws the shape; its colour resolves from the palette by this name). */
export type NodeRing = 'payer' | 'recipient' | 'voter' | 'fault' | 'offline' | 'slow'
/** A vote/status badge glyph on a node (commit vote `C`, void vote `V`, equivocated `!`, pull-recovered `↓`). */
export type NodeBadge = 'C' | 'V' | '!' | '↓'

/** Overlay styling for one node (keyed by node key). Any field left `undefined` keeps the renderer's base. */
export interface OverlayNodeStyle {
	color?: string
	size?: number
	/**
	 * The node's paint-order rank (from `core/draw-order.ts`, mirroring {@link OverlayEdgeStyle.zIndex}). Higher
	 * draws on top, so an active route node always paints above the resting/dimmed crowd. Left `undefined` keeps
	 * the renderer's resting rank.
	 */
	zIndex?: number
	/** The node's single role ring, by precedence (payer > recipient > fault > offline > slow > voter). */
	ring?: NodeRing
	/** Zero or more vote/status badges (a node can e.g. vote commit (`C`) and recover by pull (`↓`)). */
	badges?: NodeBadge[]
	/** When `true`, the node is not drawn — the Focus **hide** channel (see `controls.ts`'s focus fold). */
	hidden?: boolean
}

/** Overlay styling for one edge (keyed by edge key). `note` extends the hover tooltip (e.g. a prune reason). */
export interface OverlayEdgeStyle {
	color?: string
	size?: number
	zIndex?: number
	hidden?: boolean
	note?: string
	/**
	 * `true` when this tally is **touched by the payment** (searched / pruned / promised / committed / on the
	 * isolated route) — as opposed to a resting tally the payment never reached, or one a Focus/Filter fold merely
	 * dimmed. The level-of-detail renderer keeps a touched tally's colour and width at every zoom and thins the
	 * untouched ones to hairlines when zoomed out (ux.md § Large networks item 4). Set here, in `paint.ts`, at each
	 * payment-keying site; the later Focus/Filter folds preserve it (they spread the existing style).
	 */
	touched?: boolean
}

/**
 * A plain, sigma-free description of the replay's current paint. The renderer looks each node/edge key up in
 * these maps; a key that is absent keeps its resting style, unless {@link ReplayOverlay.dim} is set (isolate
 * mode), when the absent item recedes to the dim colour instead.
 */
export interface ReplayOverlay {
	nodes: Map<string, OverlayNodeStyle>
	edges: Map<string, OverlayEdgeStyle>
	/** When set (a route is isolated), the recede colours for every node/edge *not* keyed above. */
	dim?: { node: string; edge: string }
	/**
	 * The entity-id sets the render tier feeds {@link import('../core/lod.js').isImportantNode} to keep a node's
	 * label (and role mark) at any zoom (ux.md § Large networks item 4). Built once per overlay by {@link buildOverlay}
	 * from this paint's payer / recipient / isolated-path / voter / selected roles; the renderer adds the hovered
	 * node itself. Absent on an overlay built with no payment context (every set empty).
	 */
	important?: ImportantNodeSets
}

/** The inputs that decide the paint at one instant. */
export interface PaintInput {
	/** The lit/pruned/found set at the current time, from one session's {@link import('../core/timeline.js').Timeline}. */
	active: ActiveSet
	/** Entities made asleep (never answer) — get the `offline` ring whether or not the search reached them. */
	sleeping: ReadonlySet<number>
	/** Entities made late (answer only after a long delay) — get the `slow` ring, told apart from `sleeping`. */
	late: ReadonlySet<number>
	palette: Palette
	/**
	 * How to colour the entity fill (from `core/legend.ts`). Only `'hops'` produces a hop fill (needs {@link hops});
	 * every other mode rests the fill neutral and lets the consensus layer be the only colour. Phase C's legend
	 * dropdown (`tallysim-viewer-visual-legend`) owns the live *selection* of this; the caller passes a default.
	 */
	colourBy: ColourBy
	/** The session's static hop model (payer-distance + searched-tally hops); required for a `'hops'` fill. */
	hops?: HopModel
	/** The paying entity (`query.from`) — takes the `payer` ring (highest ring precedence). */
	payer?: number
	/** The receiving entity (`query.to`) — takes the `recipient` ring. */
	recipient?: number
	/** The currently pinned entity, if any — counts as "important" (keeps its label at any zoom). */
	selected?: number
	/** When set, isolate just this route: key only its nodes/edges and dim everything else. */
	isolate?: IsolatedRoute
	/**
	 * When set, light the chosen route **in place** (not isolated): key its nodes/edges in {@link Palette.found}
	 * once a plan has been found, layered under the consensus walk so the recipient is visibly reached before the
	 * promise colours arrive (ux.md § Large networks item 10). Reuses the {@link IsolatedRoute} `{nodes, tallies}`
	 * shape — exactly what `liftIsolate(lift)` returns — but, unlike {@link isolate}, keeps the rest of the graph
	 * shown. Ignored in isolate mode (the isolate overlay already owns the route). The caller (`controls.ts`
	 * `foundRouteToShow`) supplies it only after `active.foundPlans` is non-empty and a lift is bound.
	 */
	foundRoute?: IsolatedRoute
	/**
	 * When set, the selected lift's settlement state at {@link currentTime} — layered over the spread marks
	 * (never in isolate mode). Omit for a discovery-only timeline (no lift bound).
	 */
	consensus?: ConsensusState
	/** The playback head time, for the void-flash window (`currentTime − settledTime ≤ VOID_FLASH_MS`). */
	currentTime?: number
	/** Entities carrying an injected fault — take the red `fault` ring (outranks offline/slow; payer/recipient win). */
	faultedEntities?: ReadonlySet<number>
	/** Tallies carrying an injected link fault (`cut-link`/`slow-link`) — their edge is coloured red. */
	faultedTallies?: ReadonlySet<number>
}

/** A route to isolate, as entity ids and the tally indices its links traverse (from `routes.ts`). */
export interface IsolatedRoute {
	nodes: readonly number[]
	tallies: readonly number[]
}

/** The size a route's nodes take when isolated (above the base so the route stands out against the dimmed rest). */
const ISOLATE_NODE_SIZE = 7
/** The size a route's edges take when isolated (above the finite capacity maximum so the route is unmistakable). */
const ISOLATE_EDGE_SIZE = 6

/**
 * How long (in the trace's **virtual-time** ms) a voided lift's released hops flash before clearing to their
 * resting/discovery style. A fixed, brief window: long enough to notice the "let go", short enough not to
 * linger. If a `settled` event sits within this window of the trace's last event, the flash can still be
 * showing at `t = max` (the head cannot advance past it) — acceptable; the route reads as "just voided".
 */
export const VOID_FLASH_MS = 400
/** The size a committed/flashing route's edges take (a solid boost above the finite-capacity maximum). */
const CONSENSUS_EDGE_SIZE = 6
/** The size a settled (committed or flashing-void) route's nodes take, so the settled route stands out. */
const CONSENSUS_NODE_SIZE = 7

// `hopRampIndex` (hop N → ramp step N−1) lives in `core/hops.ts` so the pure legend-presence logic can share it
// without a `core → replay` import; it is re-exported here for this module's own tests and callers.
export { hopRampIndex }

/** The hop-ramp colour for a ramp index (defensive: an empty ramp is black, an out-of-range index clamps). */
function hopColor(scale: readonly string[], index: number): string {
	if (scale.length === 0) {
		return '#000000'
	}
	return scale[Math.min(Math.max(index, 0), scale.length - 1)]
}

/** Build the overlay for one session's active set (or, with {@link PaintInput.isolate}, the isolate overlay). */
export function buildOverlay(input: PaintInput): ReplayOverlay {
	const overlay = buildPaintOverlay(input)
	// The level-of-detail "important nodes" set (ux.md § Large networks item 4), built from this paint's roles once
	// here so the render tier can force their labels on at any zoom. Independent of isolate/consensus branching.
	overlay.important = importantSets(input)
	return overlay
}

/** The styled overlay (spread + consensus, or the isolate view) before the level-of-detail `important` set is attached. */
function buildPaintOverlay(input: PaintInput): ReplayOverlay {
	if (input.isolate !== undefined) {
		// Isolate is the green route-selection view; the consensus phase is suppressed by design here.
		return isolateOverlay(input.isolate, input.palette)
	}
	const overlay = spreadOverlay(input)
	// Light the chosen route once a plan is found (but not isolated), BELOW the consensus walk: the recipient and
	// final tally join the lit route at `plan-found` even though no discovery event ever reaches them (the far
	// hops arrive by member key in the record-walk, not a search frame). See `docs/design.md` § Found routes.
	if (input.foundRoute !== undefined) {
		applyFoundRoute(overlay, input.foundRoute, input.palette)
	}
	if (input.consensus !== undefined) {
		applyConsensus(overlay, input.consensus, input.currentTime, input.palette)
	}
	return overlay
}

/**
 * Key the chosen found route's nodes/edges in {@link Palette.found} (merging over any spread fill/ring so the
 * route keeps its ring and hop badge), at the `found` draw rank — above the searched spread, below the
 * settlement walk. {@link applyConsensus} runs next and overwrites each hop as it promises/commits (green →
 * teal → green per hop): the intended "found, then settling" story. No size boost — the green fill + edges are
 * the signal; a boost would shout mid-spread.
 */
function applyFoundRoute(overlay: ReplayOverlay, route: IsolatedRoute, palette: Palette): void {
	for (const id of route.nodes) {
		const key = entityName(id)
		overlay.nodes.set(key, { ...overlay.nodes.get(key), color: palette.found, zIndex: drawRank('found') })
	}
	for (const tally of route.tallies) {
		const key = edgeKeyForTally(tally)
		overlay.edges.set(key, { ...overlay.edges.get(key), color: palette.found, zIndex: drawRank('found'), touched: true })
	}
}

/**
 * Fold a Focus (or Filter-shaped) hide/dim decision into the overlay, mutating it in place — the browser-wiring
 * half of Focus (ux.md § Large networks item 1; the pure decision is `core/focus.ts`'s `computeFocus`). Mirrors
 * `applyFoundRoute`/`applyConsensus`'s shape: a core result in, the overlay mutated, no return.
 *   - hidden nodes: `hidden: true`, and the role ring/badges are stripped (`marks.ts` drops a mark whose node
 *     style has neither, so a hidden-but-roled node — a payer, say — leaves no floating ring over empty space).
 *   - hidden edges: `hidden: true`.
 *   - dimmed nodes/edges: recoloured to `dimColor`, ring/badges and every other existing field preserved.
 * Every branch spreads the existing style first, so a node/edge this fold has not touched is unaffected, and a
 * field set by an earlier layer (hop fill, found-route, consensus) survives unless this fold explicitly
 * overwrites it (ring/badges on hide; color on dim).
 */
export function applyFocusResult(overlay: ReplayOverlay, result: FocusResult, dimColor: string): void {
	for (const id of result.hiddenNodes) {
		const key = entityName(id)
		overlay.nodes.set(key, { ...overlay.nodes.get(key), ring: undefined, badges: undefined, hidden: true })
	}
	for (const tally of result.hiddenEdges) {
		const key = edgeKeyForTally(tally)
		overlay.edges.set(key, { ...overlay.edges.get(key), hidden: true })
	}
	for (const id of result.dimmedNodes) {
		const key = entityName(id)
		overlay.nodes.set(key, { ...overlay.nodes.get(key), color: dimColor })
	}
	for (const tally of result.dimmedEdges) {
		const key = edgeKeyForTally(tally)
		overlay.edges.set(key, { ...overlay.edges.get(key), color: dimColor })
	}
}

/**
 * Collect the entity-id sets that make a node "important" (ux.md § Large networks item 4): the payer, the
 * recipient, the pinned entity, every node on the isolated path, and every participant voter. The hovered node is
 * **not** included here (the render tier knows it and adds it); isolate mode suppresses voters by design, so this
 * yields path + payer/recipient/selected there, consistent with the isolate overlay.
 */
function importantSets(input: PaintInput): ImportantNodeSets {
	const path = new Set<number>(input.isolate?.nodes ?? [])
	const voters = new Set<number>()
	if (input.isolate === undefined && input.consensus !== undefined) {
		for (const voter of input.consensus.voters) {
			if (voter.role === 'participant' && voter.node !== undefined) {
				voters.add(voter.node)
			}
		}
	}
	return { selected: input.selected, payer: input.payer, recipient: input.recipient, path, voters }
}

/**
 * Layer a lift's settlement state over the spreading overlay (mutating it in place). Consensus is later in
 * event time than discovery, so it **wins** on the hops/nodes it touches past settlement. A released (voided)
 * hop or node that has fallen outside the flash window is deliberately **not keyed** — it is left to show the
 * resting/discovery style underneath, not forced to a colour.
 */
function applyConsensus(overlay: ReplayOverlay, consensus: ConsensusState, currentTime: number | undefined, palette: Palette): void {
	const flashing =
		consensus.settledTime !== undefined && currentTime !== undefined && currentTime - consensus.settledTime <= VOID_FLASH_MS
	for (const edge of consensus.edges) {
		const style = consensusEdgeStyle(edge, palette, flashing)
		if (style !== undefined) {
			overlay.edges.set(edgeKeyForTally(edge.tally), style)
		}
	}
	for (const node of consensus.nodes) {
		const style = consensusNodeStyle(node, consensus.decision, palette, flashing)
		if (style !== undefined) {
			// Merge, not replace: the payment-state colour/size wins the fill, but the node's ring/badges (set in
			// the spread path) must survive — they are separate marks, not fill.
			const key = entityName(node.node)
			overlay.nodes.set(key, { ...overlay.nodes.get(key), ...style })
		}
	}
	// Voter-model node accents, layered LAST over the settled node styles (recolour only — any settled size boost
	// underneath is kept). Off-route referee voters carry no entity id, so they are never keyed here (side-panel
	// only). Applied pulled → equivocator → contradiction so a "misbehaving" mark wins over the recovery mark on
	// the (rare) node that is both.
	for (const id of consensus.pulled) {
		markNode(overlay, id, palette.pulled)
	}
	for (const id of consensus.equivocators) {
		markNode(overlay, id, palette.equivocator)
	}
	for (const id of consensus.contradictions) {
		markNode(overlay, id, palette.contradiction)
	}
}

/** Recolour a node's overlay style to `color`, preserving any size the consensus layer already set under it. */
function markNode(overlay: ReplayOverlay, id: number, color: string): void {
	const key = entityName(id)
	overlay.nodes.set(key, { ...overlay.nodes.get(key), color })
}

/**
 * One consensus hop's edge style, or `undefined` to leave it resting:
 *   - `promised` — the promise colour, risen above the discovery edges, keeping its capacity thickness;
 *   - `committed` — solid (colour + a size boost), risen highest;
 *   - `released` — flash the void colour while inside the window, else `undefined` (back to resting/discovery).
 */
function consensusEdgeStyle(state: ConsensusEdgeState, palette: Palette, flashing: boolean): OverlayEdgeStyle | undefined {
	switch (state.phase) {
		case 'promised': {
			return { color: palette.promised, zIndex: drawRank('promised'), touched: true }
		}
		case 'committed': {
			return { color: palette.committed, size: CONSENSUS_EDGE_SIZE, zIndex: drawRank('settled'), touched: true }
		}
		case 'released': {
			return flashing
				? { color: palette.voidFlash, size: CONSENSUS_EDGE_SIZE, zIndex: drawRank('settled'), touched: true }
				: undefined
		}
	}
}

/**
 * One consensus member node's style, or `undefined` to leave it resting:
 *   - `promised` — the promise colour;
 *   - `voted` — a commit-pending (`C`) vote previews committed; a no-commit (`NC`) vote previews the void flash,
 *     so the two read differently before the lift settles;
 *   - `settled` — committed ⇒ the commit colour (boosted); void ⇒ flash while inside the window, else resting.
 */
function consensusNodeStyle(
	state: ConsensusNodeState,
	decision: ConsensusDecision | undefined,
	palette: Palette,
	flashing: boolean,
): OverlayNodeStyle | undefined {
	switch (state.phase) {
		case 'promised': {
			return { color: palette.promised, zIndex: drawRank('promised') }
		}
		case 'voted': {
			// A vote is a mid-settlement preview, so it rises to the promised rank (not yet the settled tier).
			return { color: state.vote === 'NC' ? palette.voidFlash : palette.committed, zIndex: drawRank('promised') }
		}
		case 'settled': {
			if (decision === 'commit') {
				return { color: palette.committed, size: CONSENSUS_NODE_SIZE, zIndex: drawRank('settled') }
			}
			return flashing ? { color: palette.voidFlash, size: CONSENSUS_NODE_SIZE, zIndex: drawRank('settled') } : undefined
		}
	}
}

/** Isolate: only the route's nodes/edges are lit (in `found`); `dim` makes the renderer recede the rest. */
function isolateOverlay(route: IsolatedRoute, palette: Palette): ReplayOverlay {
	const nodes = new Map<string, OverlayNodeStyle>()
	const edges = new Map<string, OverlayEdgeStyle>()
	for (const id of route.nodes) {
		nodes.set(entityName(id), { color: palette.found, size: ISOLATE_NODE_SIZE, zIndex: drawRank('settled') })
	}
	for (const tally of route.tallies) {
		edges.set(edgeKeyForTally(tally), { color: palette.found, size: ISOLATE_EDGE_SIZE, zIndex: drawRank('settled'), touched: true })
	}
	return { nodes, edges, dim: { node: palette.dimmed, edge: palette.dimmed } }
}

/**
 * The normal spreading overlay: the hop fill (when `colourBy === 'hops'`), pruned fades, and the role-ring /
 * vote-badge marks. The consensus/payment-state layer composes over this afterwards (in {@link buildOverlay}).
 */
function spreadOverlay(input: PaintInput): ReplayOverlay {
	const { active, palette } = input
	const nodes = new Map<string, OverlayNodeStyle>()
	const edges = new Map<string, OverlayEdgeStyle>()

	const prunedTallies = new Set(active.pruned.map((p) => p.tally))

	// NOTE: per-message dots are not drawn yet — the payment unfolds through timed tally colour changes, but the
	// per-message dot layer (live per-message stepping) is phase 5 (see docs/ux.md § First use). When a dot layer
	// lands, gate it with `dotsAsColourOnly(count)` from
	// `core/lod.ts`: above the cap (200 simultaneous messages), show the tally colour change only, no per-message dot
	// (ux.md § Large networks item 4). The policy function is wired + tested now so the rule is a one-call hook then.

	// Hop fill, gated on the colour-by setting. `'hops'` is the only mode that fills by distance-from-payer; the
	// others (payment-state / profile / balance) leave the fill neutral so the consensus layer is the only colour.
	if (input.colourBy === 'hops' && input.hops !== undefined) {
		applyHopFill(nodes, edges, active, input.hops, prunedTallies, palette, input.recipient)
	} else {
		// No hop fill: lit (non-pruned) edges still rise above the un-lit ones so the frontier reads, keeping their
		// resting (neutral) colour. (The hop-fill path does this and also colours the searched ones.)
		for (const edge of active.edges) {
			if (!prunedTallies.has(edge.tally)) {
				edges.set(edgeKeyForTally(edge.tally), { zIndex: drawRank('searched'), touched: true })
			}
		}
	}

	// Discarded tracks fade and carry the reason as a hover note — regardless of colourBy (the rejected channel
	// is its own legend row, not the fill). `active.pruned` is the discarded set only (a tally no query crossed to
	// the far side), so this overrides the hop colour on exactly those tallies; a received search hop that merely
	// dropped a loop-back candidate is NOT here and keeps its hop colour.
	for (const candidate of active.pruned) {
		edges.set(edgeKeyForTally(candidate.tally), { color: palette.pruned, zIndex: drawRank('pruned'), note: `rejected: ${candidate.reason}`, touched: true })
	}

	// Role rings + vote badges (plain names; the render tier draws the marks and resolves their colour). Emitted
	// in the spread path only — isolate suppresses them (handled in buildOverlay), consistent with the consensus
	// layer's isolate suppression.
	applyRolesAndBadges(nodes, input)

	// Faulted link edges (`cut-link`/`slow-link`) read red (live faults), merged over any hop/pruned style on the
	// same tally. A dropped cut-link stays red (it is never promised/committed); a slow-link still on the committed
	// route is later overwritten by the consensus layer's committed colour — acceptable (committed is the better read).
	for (const tally of input.faultedTallies ?? []) {
		const key = edgeKeyForTally(tally)
		edges.set(key, { ...edges.get(key), color: palette.voidFlash, note: 'faulted', touched: true })
	}

	return { nodes, edges }
}

/**
 * Colour lit entities by hop distance from the payer. A lit node takes its own hop, **except the payer** (hop 0),
 * which is marked by its ring only and is skipped so it rests neutral underneath; a node absent from `nodeHops`
 * (graph-unreachable, or a malformed trace) is likewise left **unkeyed** and rests neutral. A lit (non-pruned)
 * edge takes the hop of the entity it **reaches** (`tallyReachHop` — the farther endpoint), so a ring's tallies
 * and that ring's nodes read as one colour; an edge with no reach hop (defensive) rises uncoloured.
 *
 * Finally, once a plan is found, the recipient and its final-hop tallies are lit from the graph (see the
 * recipient note below) — the Defect-1 lighting for the peer-matched recipient that no discovery event reaches.
 */
function applyHopFill(
	nodes: Map<string, OverlayNodeStyle>,
	edges: Map<string, OverlayEdgeStyle>,
	active: ActiveSet,
	hops: HopModel,
	prunedTallies: ReadonlySet<number>,
	palette: Palette,
	recipient: number | undefined,
): void {
	const rampLen = palette.hopScale.length
	for (const node of active.nodes) {
		const hop = hops.nodeHops.get(node.node)
		if (hop === undefined || hop === 0) {
			continue // the payer (hop 0) is ring-only, and a graph-unreachable node rests neutral — both left unkeyed
		}
		nodes.set(entityName(node.node), { color: hopColor(palette.hopScale, hopRampIndex(hop, rampLen)), zIndex: drawRank('searched') })
	}
	for (const edge of active.edges) {
		if (prunedTallies.has(edge.tally)) {
			continue // a discarded track reads rose, set in the pruned loop below; a received hop never lands here
		}
		const reachHop = hops.tallyReachHop.get(edge.tally)
		const style: OverlayEdgeStyle = reachHop === undefined
			? { zIndex: drawRank('searched'), touched: true }
			: { color: hopColor(palette.hopScale, hopRampIndex(reachHop, rampLen)), zIndex: drawRank('searched'), touched: true }
		edges.set(edgeKeyForTally(edge.tally), style)
	}

	// Defect 1: the recipient is found by a peer-match, so no `query-*` ever crosses the final tally and no event
	// ever reaches the recipient — both stay out of the active set and never light above. Once a plan is found,
	// light the recipient and its final-hop tallies from the GRAPH (hop distance), so a discovery-only run with no
	// bound lift still reaches the recipient. Gated on `foundPlans` so scrubbing back before `plan-found` un-lights
	// it, exactly like every other active-set element. A bound-lift run greens over this in `applyFoundRoute`
	// (which runs next in `buildPaintOverlay`); see `docs/design.md` § Found routes.
	if (active.foundPlans.length > 0 && recipient !== undefined) {
		const recipientHop = hops.nodeHops.get(recipient)
		if (recipientHop !== undefined && recipientHop >= 1) {
			const key = entityName(recipient)
			nodes.set(key, { ...nodes.get(key), color: hopColor(palette.hopScale, hopRampIndex(recipientHop, rampLen)), zIndex: drawRank('searched') })
			for (const tally of hops.recipientFinalTallies) {
				const reachHop = hops.tallyReachHop.get(tally) ?? recipientHop
				const edgeKey = edgeKeyForTally(tally)
				edges.set(edgeKey, { ...edges.get(edgeKey), color: hopColor(palette.hopScale, hopRampIndex(reachHop, rampLen)), zIndex: drawRank('searched'), touched: true })
			}
		}
	}
}

/** Attach each node's single role ring and its vote badges onto the node styles (merging over any hop fill). */
function applyRolesAndBadges(nodes: Map<string, OverlayNodeStyle>, input: PaintInput): void {
	for (const [id, ring] of computeRings(input)) {
		// A roled node rises to the searched rank so its mark draws above the resting crowd. Runs before
		// `applyConsensus`, whose later merge spreads this and lets a settled node's higher rank win.
		mergeNode(nodes, id, { ring, zIndex: drawRank('searched') })
	}
	for (const [id, badges] of computeBadges(input)) {
		if (badges.length > 0) {
			mergeNode(nodes, id, { badges })
		}
	}
}

/** Merge a patch onto a node's overlay style, preserving the fields already set (hop fill, a prior ring/badge). */
function mergeNode(nodes: Map<string, OverlayNodeStyle>, id: number, patch: Partial<OverlayNodeStyle>): void {
	const key = entityName(id)
	nodes.set(key, { ...nodes.get(key), ...patch })
}

/**
 * The single ring each node carries, resolving the precedence payer > recipient > fault > offline > slow > voter.
 * Built by applying the sources lowest-precedence first so a higher one overwrites. Payer/recipient (from the
 * query) and offline/slow (the whole conditioned sets) are always-on; voter/fault need a bound lift.
 */
function computeRings(input: PaintInput): Map<number, NodeRing> {
	const rings = new Map<number, NodeRing>()
	const consensus = input.consensus
	if (consensus !== undefined) {
		for (const voter of consensus.voters) {
			if (voter.role === 'participant' && voter.node !== undefined) {
				rings.set(voter.node, 'voter')
			}
		}
	}
	for (const id of input.late) {
		rings.set(id, 'slow')
	}
	for (const id of input.sleeping) {
		rings.set(id, 'offline')
	}
	if (consensus !== undefined) {
		// `fault` = equivocators: a "bad actor" signal a consensus trace carries on its own.
		for (const id of consensus.equivocators) {
			rings.set(id, 'fault')
		}
	}
	// Injected-fault entities (live faults) take the same red `fault` ring, at the same precedence level as
	// equivocators (after offline/slow, before recipient/payer) — a faulted payer/recipient still shows its own ring.
	for (const id of input.faultedEntities ?? []) {
		rings.set(id, 'fault')
	}
	if (input.recipient !== undefined) {
		rings.set(input.recipient, 'recipient')
	}
	if (input.payer !== undefined) {
		rings.set(input.payer, 'payer')
	}
	return rings
}

/**
 * The vote/status badges each node carries, in the fixed order `C`/`V` (a participant's commit / no-commit vote),
 * then `!` (equivocated), then `↓` (recovered by pull). All sources need a bound lift; without one, no badges.
 */
function computeBadges(input: PaintInput): Map<number, NodeBadge[]> {
	const badges = new Map<number, NodeBadge[]>()
	const consensus = input.consensus
	if (consensus === undefined) {
		return badges
	}
	const add = (id: number, badge: NodeBadge): void => {
		const list = badges.get(id) ?? []
		if (!list.includes(badge)) {
			list.push(badge)
		}
		badges.set(id, list)
	}
	for (const voter of consensus.voters) {
		if (voter.role === 'participant' && voter.node !== undefined) {
			if (voter.vote === 'C') {
				add(voter.node, 'C')
			} else if (voter.vote === 'NC') {
				add(voter.node, 'V')
			}
		}
	}
	for (const id of consensus.equivocators) {
		add(id, '!')
	}
	for (const id of consensus.pulled) {
		add(id, '↓')
	}
	return badges
}
