/**
 * The sigma.js renderer: turn a built {@link TallyGraph} into an interactive WebGL view (pan, zoom, hover
 * tooltips, node search). This is the one browser-only module of the graph tier — it touches `document`,
 * WebGL and sigma, so it is **not** unit-tested (the gate is `vite build` plus a manual interactivity check;
 * see `docs/design.md` § Testing). The headless model (`model.ts`) and layout (`layout.ts`) stay testable;
 * everything visual lives here.
 *
 * ── Why reducers, not baked attributes ─────────────────────────────────────────────────────────────
 * sigma 4 evaluates its built-in styles (x/y/size/colour/label from node attrs) and then merges a
 * **reducer**'s `Partial<…DisplayData>` on top, per node/edge, every refresh. Putting all dynamic styling in
 * reducers — reading a mutable `palette` closure var and a capacity range computed once at setup — means a
 * theme switch is a single `setPalette` + `refresh`, with **no layout recompute** and no attribute rewrite.
 *
 * ── Capacity & degree encoding (the headline requirement) ──────────────────────────────────────────
 * An edge carries two directed capacities (`capStockToFoil`, `capFoilToStock`). If either is `Infinity` the
 * tally is **unlimited**: it is drawn in a distinct hue (`palette.edgeUnlimited`) at a fixed, moderate
 * thickness that is deliberately **below** the finite-scale maximum — so an unlimited edge can never be
 * mistaken for a merely-large finite one. A finite edge encodes its total swing `capStockToFoil +
 * capFoilToStock` as **thickness only** (log-normalised across the finite edges) in a neutral resting grey
 * (`palette.tallyResting`) — capacity carries no hue now (colour is reserved for the replay tier's payment
 * state). A direction with `0` capacity is still a present edge (zero ≠ missing); the arrowhead at the target
 * always shows the tally's stock → foil orientation. **Nodes** are sized by **degree** (their tally count,
 * log-normalised) over a small px span kept below the overlay/lit node sizes, so an active node always reads
 * bigger than the busiest resting hub.
 *
 * ── State, not attributes, for interaction ─────────────────────────────────────────────────────────
 * Hover and search selection ride sigma's built-in per-item **state** (`isHovered` / `isHighlighted`), read
 * in the reducers. The replay overlay is a separate channel — a plain {@link ReplayOverlay} (keyed by node/edge
 * key) held in a closure var and read in the same reducers — so the two **compose**: a node/edge takes its
 * overlay colour (or the dim colour when an isolate is active) at rest, and a hovered/selected item still wins
 * on top (the `highlight` accent). The overlay is built by the sigma-free `replay/paint.ts`, so the renderer
 * stays free of replay meaning.
 */

import Sigma, { Camera } from 'sigma'
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types'
import { entityId } from 'tallysim'
import type { TallyGraph, TallyEdgeAttributes, TallyNodeAttributes } from './model.js'
import type { Palette } from '../app/theme.js'
import type { ReplayOverlay } from '../replay/paint.js'
import { detailBand, isImportantNode, type DetailBand, type DetailThresholds } from '../core/lod.js'
import { drawRank } from '../core/draw-order.js'
import { createMarkLayer } from './marks.js'
import { entityUnderCursor, lensInverse, lensTransform, type LensParams, type LensPickNode } from './lens.js'
import { frameClearOfLegend, type CameraFrame, type FitContent, type PixelBox, type Point } from './legend-fit.js'

/** The interactive view a mounted graph exposes to the shell. */
export interface GraphView {
	/** `false` when WebGL2 is unavailable — the view is an inert stub that showed a message instead. */
	readonly webglAvailable: boolean
	/** Re-theme in place (no layout recompute): swap the palette, repaint the surface, refresh. */
	setPalette(palette: Palette): void
	/**
	 * Apply (or clear, with `undefined`) the replay overlay: per-node/-edge styling the reducers compose with
	 * the resting capacity style and the built-in hover/selection. Cheap to call every frame (it swaps the
	 * closure reference and refreshes; no structural recompute).
	 */
	setReplayOverlay(overlay: ReplayOverlay | undefined): void
	/** Highlight + centre the node whose key is `idText` (the entity id as typed). `false` if no such node. */
	search(idText: string): boolean
	/** Clear any search highlight. */
	clearSelection(): void
	/** Centre the camera on a node without changing selection. No-op if the key is unknown. */
	focusNode(key: string): void
	/** Zoom the camera in by one step (animated). */
	zoomIn(): void
	/** Zoom the camera out by one step (animated). */
	zoomOut(): void
	/**
	 * Fit the whole network: re-centre and reset the zoom to the default framing (keeps the current rotation).
	 * `legendBox`, when given a non-zero size, pads the frame so the legend panel (bottom-left over the graph)
	 * never lands on top of the fitted content — see `legend-fit.ts`.
	 */
	fit(legendBox?: PixelBox): void
	/** Reset the camera fully — fit **and** clear any rotation (the camera's state right after mount). */
	reset(): void
	/** Rotate the camera by `delta` radians (the shell passes ±{@link ROTATE_STEP} for the Rotate L/R buttons + `[`/`]` keys). */
	rotate(delta: number): void
	/** Pan the camera by `(dx, dy)`, each in `{-1, 0, 1}`, scaled by the current zoom (the arrow-key step). */
	pan(dx: number, dy: number): void
	/**
	 * Frame just the nodes named by `keys` (the "fit to payment" op): animate to the bounding box of their display
	 * positions. A **no-op when none of the keys resolve** to a drawn node, so the caller handles the empty case
	 * (the shell falls back to {@link fit} — whole network). `legendBox` pads the frame the same way {@link fit}'s
	 * does.
	 */
	fitToNodes(keys: readonly string[], legendBox?: PixelBox): void
	/**
	 * Register a click-to-pick handler: sigma fires it with the clicked node's key (`entityName(id)`, the same
	 * key {@link search} uses) on every `clickNode`. The live-run panel uses it to set the payer/payee.
	 */
	onNodeClick(callback: (nodeKey: string) => void): void
	/**
	 * Register an edge-click handler: sigma fires it with the clicked edge's key (`edgeKeyForTally(i)` = `"Ti"`,
	 * the same id the discovery link carries) on every `clickEdge`. The inspector uses it to pin the **exact**
	 * tally clicked — two tallies between one pair stay distinct, because the key names the edge, not the pair.
	 */
	onEdgeClick(callback: (edgeKey: string) => void): void
	/**
	 * Mark the click-picked payer (`from`) and payee (`to`) by their node keys (or clear with `undefined`). The
	 * marks compose **after** the replay overlay but **below** the built-in hover/selection accent (a hovered
	 * node still wins on top), and re-theme for free on the next {@link setPalette} refresh.
	 */
	setPicked(from: string | undefined, to: string | undefined): void
	/**
	 * Apply (or clear, with `undefined`) a graphical magnifying lens: a display-only distortion that zooms the
	 * nodes inside a round region (a uniform-magnification core, a compressing transition ring to the edge), so a
	 * dense cluster becomes readable without touching the layout or the model (the pure maths is {@link lensTransform}
	 * in `lens.ts`; the whole distortion lives inside `radius`, nothing outside it moves). `params` are
	 * in **viewport pixels relative to the graph container** and are computed against the **current camera**, so a
	 * caller that pans/zooms/rotates the camera while the lens is active must re-call `setLens` with fresh params —
	 * even a pure camera move with the cursor stationary (piece 3's `mousemove`/`wheel` path re-calls naturally).
	 * Params are clamped ({@link clampLens}); `undefined` clears the lens, restoring every node to its layout
	 * position and unfreezing the auto-rescale that is held while the lens is active.
	 */
	setLens(params: LensParams | undefined): void
	/**
	 * Re-freeze the active lens's normalisation snapshot against the graph's current node positions, and do a
	 * full refresh. No-op if no lens is currently active. Call this once the force-directed layout settles (see
	 * `layout.ts`'s `onSettled`) so a lens engaged while the layout was still relaxing self-corrects instead of
	 * staying pinned to the stale extent it was frozen against at activation time.
	 */
	resyncLensFraming(): void
	/**
	 * Resolve the entity drawn under `viewport` (viewport px relative to the container) THROUGH the active lens, for
	 * the shell's **fine-aiming** click path: in fine mode the lens centre (the ring, the aiming point) diverges from
	 * the OS cursor, so sigma's native click — which fires at the OS cursor — would pin the wrong entity. The shell
	 * calls this with the lens centre instead. Returns the node key (same key {@link search}/{@link onNodeClick} use)
	 * or `undefined` when there is no active lens, no node near the aim, or the nearest node is past the pick
	 * tolerance. Pure wiring over {@link entityUnderCursor}; no camera/selection side effects.
	 */
	pickAt(viewport: { x: number; y: number }): string | undefined
	/** Tear down sigma and remove the tooltip/message DOM. Idempotent-safe to call once on unmount. */
	destroy(): void
}

/** The click-picked payer/payee node keys the node reducer marks (either may be `undefined` = unset). */
interface PickedPair {
	from: string | undefined
	to: string | undefined
}

/**
 * A min/max range over the graph, computed once so a reducer can log-normalise without rescanning every frame:
 * finite edge total-swing (capacity) for the edge reducer, node degree (tally count) for the node reducer.
 * `undefined` when the source set is empty (no finite edge / no node).
 */
interface CapacityRange {
	min: number
	max: number
}

/** The two built-in state flags the reducers care about (hover and search selection). */
interface ItemState {
	isHovered: boolean
	isHighlighted: boolean
}

/** Finite edge thickness spans this range; unlimited edges sit at a fixed value strictly inside it. */
const FINITE_SIZE_MIN = 1
const FINITE_SIZE_MAX = 5
/** Unlimited edges: a fixed, moderate thickness that is NOT the finite maximum (so it never reads as "huge"). */
const UNLIMITED_SIZE = 3
/**
 * A node's resting radius spans `[NODE_SIZE_MIN, NODE_SIZE_MAX]` by its tally count (degree), log-normalised.
 * The max is kept deliberately **below** the overlay/consensus/isolate node size (7, set by `replay/paint.ts`)
 * and the hover/pick lit size ({@link NODE_SIZE_LIT}, 9), so a lit / picked / settled / isolated node always
 * reads bigger than even the busiest resting hub — which is what keeps the size-override order in
 * {@link nodeStyle} legible. At the ~2,000-entity scale a leaf rests near 2px and a hub near 5.5px.
 */
const NODE_SIZE_MIN = 2
const NODE_SIZE_MAX = 5.5
const NODE_SIZE_LIT = 9
/** Extra thickness and a raised depth bucket for a hovered/selected edge. */
const EDGE_SIZE_BOOST = 2

/**
 * The camera-ratio cut points for the level-of-detail bands (ux.md § Large networks item 4), the one tunable place
 * (passed into the pure {@link detailBand}). sigma's ratio is 1 at the whole-graph fit and shrinks as you zoom in,
 * so these are the "zoomed-out past this ⇒ less detail" lines: at or below `near` the view shows full detail
 * (arrowheads, the log-normalised thickness spread, all labels); past `mid` it is at its sparsest (`far`).
 */
const DETAIL_THRESHOLDS: DetailThresholds = { near: 0.5, mid: 1.2 }

/**
 * The per-band `labelRenderedSizeThreshold` (sigma's per-node "draw the label only if its scaled radius ≥ this"
 * gate; `marks.ts` reads the same setting to gate role rings in lock-step). Zoomed in (`near`) shows labels on
 * more nodes; `mid` is sigma's default; zoomed out (`far`) is effectively "none" so only the force-visible
 * **important** nodes keep a label/mark. Set on the camera's `updated` event when the band changes.
 */
const LABEL_THRESHOLD_BY_BAND: Record<DetailBand, number> = { near: 3, mid: 6, far: 1e9 }

/** An untouched resting tally's thickness when zoomed out past `near` — a single hairline, below the finite floor. */
const HAIRLINE_SIZE = 0.6
/** The alpha a resting untouched tally's neutral colour recedes to when zoomed out (still faintly visible). */
const HAIRLINE_ALPHA = 0.25
/**
 * The opacity a resting/dimmed node or edge takes at the `near` band **while a payment overlay is active**, so the
 * coloured route reads above the crowd without the crowd's shape vanishing. No overlay (no trace loaded) ⇒ the
 * crowd stays fully opaque, unchanged from before. Kept above {@link HAIRLINE_ALPHA} (the zoomed-out fade) so a
 * zoomed-in recede is gentler than the hairline fade.
 */
const RECESSIVE_ALPHA = 0.4

/** Rotate-button/key step, one press = 15°. Exported so the shell's Rotate L/R buttons + `[`/`]` keys pass ±this. */
export const ROTATE_STEP = Math.PI / 12
/** Arrow-key pan step, as a fraction of the camera's current ratio — keeps pan speed proportional to zoom level. */
const PAN_STEP_FRACTION = 0.1
/** Duration (ms) for every button/key-triggered camera animation: short, so repeated presses feel snappy, not laggy. */
const CAMERA_ANIMATE_DURATION = 200
/** fitToNodes: floor on the framed span so a single-node (or very tight) frame never over-zooms past readability. */
const FIT_MIN_SPAN = 0.1
/** fitToNodes: pad the framed span so the touched nodes sit inside the viewport, not hard against its edge. */
const FIT_PADDING = 1.3
/** fitToNodes animation duration (ms) — a touch longer than a button nudge, since it is a bigger camera jump. */
const FIT_ANIMATE_DURATION = 400

/**
 * Magnifying-lens parameter clamps. The pure {@link lensTransform} is identity for degenerate params, but rather
 * than lean on that fallback we keep the live params inside a sane, always-visibly-magnifying range (piece-1
 * review carry-forward). Exported so piece 3's wheel-to-resize / wheel-to-magnify handlers clamp to the same
 * bounds the renderer enforces.
 */
export const LENS_RADIUS_MIN = 24 // px; below this the lens is unusably small
export const LENS_RADIUS_MAX = 600 // px; generous sane cap
export const LENS_MAGNIFICATION_MIN = 1.5 // > 1 so an active lens is always visibly magnifying
// High ceiling so the loupe can isolate ONE entity in a dense cluster (the old cap of 8 topped out before a tight
// hub separated). The Gregory–Delbourgo profile is provably monotone for any positive end-derivatives, so it stays
// invertible with margin at 200× — verified numerically in `lens.test.ts` (round-trip + monotonicity at M=200),
// not merely asserted.
// NOTE: at an extreme magnification the uniform-zoom core shrinks to a tiny INPUT radius (`a = CORE_FRACTION / M`,
// so a = 0.003 of the radius at 200×) and the transition ring crushes to a near-hard edge near the boundary. That
// is inherent to a bounded loupe that pins its edge (see `graph/lens.ts`), acceptable (the user aims with
// discretion), and NOT a bug to chase — only the cap value lives here.
export const LENS_MAGNIFICATION_MAX = 200 // high cap for picking one entity in a crowd; profile stays monotone (see NOTE)

/**
 * Fine-mode pick tolerance ({@link GraphView.pickAt}): how forgiving the aim is, as a multiple of the largest
 * near-lens node's ON-SCREEN radius, so a click near — not dead-on — a magnified node still lands on it; floored by
 * {@link LENS_PICK_MIN_PX} so a cluster of tiny nodes stays pickable. This is an on-screen px tolerance; `pickAt`
 * converts it into the undistorted-space gate `entityUnderCursor` measures against (via `lensInverse` around the
 * centre), so it means "the aim is within a node's drawn body", not far-off empty space.
 */
const LENS_PICK_TOLERANCE = 1.5
const LENS_PICK_MIN_PX = 6

/** Clamp a lens's `radius`/`magnification` into their sane ranges; `cx`/`cy` pass through. */
function clampLens(p: LensParams): LensParams {
	return {
		cx: p.cx,
		cy: p.cy,
		radius: Math.min(LENS_RADIUS_MAX, Math.max(LENS_RADIUS_MIN, p.radius)),
		magnification: Math.min(LENS_MAGNIFICATION_MAX, Math.max(LENS_MAGNIFICATION_MIN, p.magnification)),
	}
}

/** Is WebGL2 available in this document? A dev tool must degrade to a message, not a blank canvas. */
function webgl2Supported(): boolean {
	try {
		return document.createElement('canvas').getContext('webgl2') !== null
	} catch {
		// Some locked-down environments throw from getContext rather than returning null.
		return false
	}
}

/** `#rrggbb` → `rgba(r,g,b,alpha)` so a resting tally can recede to low opacity for the hairline; a non-hex colour passes through. */
function withAlpha(color: string, alpha: number): string {
	const match = /^#([0-9a-fA-F]{6})$/.exec(color)
	if (match === null) {
		return color
	}
	const n = Number.parseInt(match[1], 16)
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** An edge is unlimited when either directed capacity is non-finite (`Infinity`). */
function isUnlimited(attrs: TallyEdgeAttributes): boolean {
	return !Number.isFinite(attrs.capStockToFoil + attrs.capFoilToStock)
}

/** Compute the finite total-swing range once, so the reducer can normalise without rescanning every frame. */
function finiteCapacityRange(graph: TallyGraph): CapacityRange | undefined {
	let min = Infinity
	let max = -Infinity
	graph.forEachEdge((_key, attrs) => {
		const total = attrs.capStockToFoil + attrs.capFoilToStock
		if (Number.isFinite(total)) {
			min = Math.min(min, total)
			max = Math.max(max, total)
		}
	})
	return min === Infinity ? undefined : { min, max }
}

/**
 * Compute the degree (tally-count) range once, so the node reducer can size by degree without rescanning. The
 * model is a `MultiDirectedGraph`, so both ends of each tally count toward a node's degree — hubs score high.
 */
function nodeDegreeRange(graph: TallyGraph): CapacityRange | undefined {
	let min = Infinity
	let max = -Infinity
	graph.forEachNode((key) => {
		const degree = graph.degree(key)
		min = Math.min(min, degree)
		max = Math.max(max, degree)
	})
	return min === Infinity ? undefined : { min, max }
}

/**
 * The graph's raw, un-lensed node extent — ground truth for `setLens`'s freeze snapshot (see its doc comment).
 * Reads each node's actual `x`/`y` graph attribute directly, the same way {@link nodesWithinLens}/`pickAt` do in
 * this file, so it is correct regardless of whether the layout has settled yet or the lens reducer
 * ({@link applyLens}) has already displaced some nodes' DISPLAY coordinates — neither touches these attributes.
 */
function rawNodeExtent(graph: TallyGraph): { x: [number, number]; y: [number, number] } {
	// NOTE: an empty graph yields [Infinity, -Infinity] here, which setCustomBBox cannot normalise. Fine now —
	// a lens only shows over a rendered graph mode and no empty network is loadable. If a 0-node graph ever
	// reaches the renderer, guard this (return a unit box) before it flows into setCustomBBox.
	let xMin = Infinity
	let xMax = -Infinity
	let yMin = Infinity
	let yMax = -Infinity
	graph.forEachNode((_key, attrs) => {
		if (attrs.x < xMin) {
			xMin = attrs.x
		}
		if (attrs.x > xMax) {
			xMax = attrs.x
		}
		if (attrs.y < yMin) {
			yMin = attrs.y
		}
		if (attrs.y > yMax) {
			yMax = attrs.y
		}
	})
	return { x: [xMin, xMax], y: [yMin, yMax] }
}

/** Log-normalise `total` to `[0,1]` within the finite range (log, so a heavy tail does not flatten the low end). */
function logNormalize(total: number, range: CapacityRange | undefined): number {
	if (range === undefined) {
		return 0.5
	}
	const lo = Math.log1p(range.min)
	const hi = Math.log1p(range.max)
	if (hi <= lo) {
		// Every finite edge has the same total — no spread to encode; sit mid-scale.
		return 0.5
	}
	const norm = (Math.log1p(total) - lo) / (hi - lo)
	return Math.min(1, Math.max(0, norm))
}

/** A node's resting radius from its degree (tally count), log-normalised across the graph's degree range. */
function degreeSize(degree: number, range: CapacityRange | undefined): number {
	return NODE_SIZE_MIN + logNormalize(degree, range) * (NODE_SIZE_MAX - NODE_SIZE_MIN)
}

/** The resting colour + thickness of an edge (before any hover/selection override). */
function edgeBaseVisual(
	attrs: TallyEdgeAttributes,
	range: CapacityRange | undefined,
	palette: Palette,
): { color: string; size: number } {
	if (isUnlimited(attrs)) {
		return { color: palette.edgeUnlimited, size: UNLIMITED_SIZE }
	}
	// Capacity is thickness-only now: a neutral resting grey carries no magnitude (colour is reserved for the
	// replay tier's payment state); the log-normalised thickness is the single capacity channel.
	const total = attrs.capStockToFoil + attrs.capFoilToStock
	const norm = logNormalize(total, range)
	return {
		color: palette.tallyResting,
		size: FINITE_SIZE_MIN + norm * (FINITE_SIZE_MAX - FINITE_SIZE_MIN),
	}
}

/**
 * Full edge style, composing three layers in order: the resting capacity visual, then the replay overlay (the
 * keyed style, or the dim colour when an isolate is active), then the built-in hover/selection accent — which
 * wins on top, and never leaves a hovered edge hidden. `head`/`path`/`parallel*` are the fixed orientation and
 * curving from the graph-view tier.
 */
function edgeStyle(
	key: string,
	attrs: TallyEdgeAttributes,
	state: ItemState,
	palette: Palette,
	range: CapacityRange | undefined,
	overlay: ReplayOverlay | undefined,
	band: DetailBand,
): Partial<EdgeDisplayData> {
	const base = edgeBaseVisual(attrs, range, palette)
	let color = base.color
	let size = base.size
	let zIndex = drawRank('resting')
	let hidden = false
	let touched = false
	if (overlay !== undefined) {
		const styled = overlay.edges.get(key)
		if (styled !== undefined) {
			color = styled.color ?? color
			size = styled.size ?? size
			zIndex = styled.zIndex ?? zIndex
			hidden = styled.hidden ?? false
			touched = styled.touched ?? false
		} else if (overlay.dim !== undefined) {
			color = overlay.dim.edge
			zIndex = drawRank('dimmed') // an isolate-dimmed edge sinks below the resting crowd (lowest rank)
		}
	}
	const lit = state.isHovered || state.isHighlighted
	// Draw order + level of detail (ux.md § Large networks): a RECESSIVE tally (not hovered/selected, not touched by
	// the payment) recedes so the payment's touched tallies read above it at any zoom. At `near` it keeps its full
	// thickness but goes translucent whenever a payment overlay is active (a loaded trace), so the coloured route
	// reads through the crowd; with no overlay it stays opaque, as before. Below `near` it also collapses to a single
	// faint hairline (the LOD fade) — a dimmed edge keeps its dim hue, a resting edge its neutral grey, both only
	// faded. A hovered/selected edge is exempt (the accent below restores it); arrowheads likewise appear only at `near`.
	const near = band === 'near'
	const recessive = !lit && !touched
	if (recessive) {
		if (near) {
			if (overlay !== undefined) {
				color = withAlpha(color, RECESSIVE_ALPHA)
			}
		} else {
			size = HAIRLINE_SIZE
			color = withAlpha(color === palette.dimmed ? palette.dimmed : palette.tallyResting, HAIRLINE_ALPHA)
		}
	}
	if (lit) {
		color = palette.highlight
		size = base.size + EDGE_SIZE_BOOST
		zIndex = drawRank('lit')
		hidden = false // a hovered edge is always shown, even if the overlay hid it.
	}
	return {
		head: near ? 'arrow' : undefined,
		path: 'straight',
		parallelPath: 'curved',
		parallelSpread: 0.35,
		color,
		size,
		zIndex,
		visibility: hidden ? 'hidden' : 'visible',
	}
}

/**
 * Full node style, composing the same three layers as {@link edgeStyle}: the recessive neutral fill at its
 * degree-sized resting radius (`base`, from {@link degreeSize}), then the replay overlay (keyed style or the
 * isolate dim colour), then the hover/search highlight on top. Every override above `base` (overlay size, the
 * picked/lit `NODE_SIZE_LIT`) still wins — `base` only replaces the old fixed resting radius.
 */
function nodeStyle(
	key: string,
	attrs: TallyNodeAttributes,
	state: ItemState,
	palette: Palette,
	overlay: ReplayOverlay | undefined,
	picked: PickedPair,
	base: number,
): Partial<NodeDisplayData> {
	const lit = state.isHovered || state.isHighlighted
	let color = palette.node
	let size = base
	let zIndex = drawRank('resting')
	let hidden = false
	if (overlay !== undefined) {
		const styled = overlay.nodes.get(key)
		if (styled !== undefined) {
			color = styled.color ?? color
			size = styled.size ?? size
			zIndex = styled.zIndex ?? zIndex
			hidden = styled.hidden ?? false
		} else if (overlay.dim !== undefined) {
			color = overlay.dim.node
			zIndex = drawRank('dimmed') // an isolate-dimmed node sinks below the resting crowd (lowest rank)
		}
	}
	// A recessive fill is a node the payment never coloured (resting `palette.node`) or one a Focus/isolate fold
	// merely dimmed (`palette.dimmed`). Captured here — after the overlay fold, before picked/lit overwrite `color`
	// to an active colour — so only the recessive layer goes translucent below.
	const recessiveFill = color === palette.node || color === palette.dimmed
	// Click-picked payer/payee, over the replay overlay but under the hover/selection accent below. A
	// self-payment (`from === to`) marks the node as the payer (the first branch wins).
	if (key === picked.from) {
		color = palette.highlight
		size = NODE_SIZE_LIT
		zIndex = drawRank('lit')
	} else if (key === picked.to) {
		color = palette.found
		size = NODE_SIZE_LIT
		zIndex = drawRank('lit')
	}
	if (lit) {
		color = palette.highlight
		size = NODE_SIZE_LIT
		zIndex = drawRank('lit')
		hidden = false // a hovered/searched node is always shown, even if the Focus overlay hid it (mirrors edgeStyle).
	}
	// Recede the recessive crowd whenever a payment overlay is active (a loaded trace), at any zoom, so the coloured
	// route's nodes — which draw on top via their higher rank — read above the resting/dimmed dots. A node's role
	// ring/badge is drawn opaque over this by `marks.ts`, so an important entity stays clearly marked even when its
	// dot recedes. Picked and hovered/selected nodes are exempt (they carry an active colour, not a recessive fill).
	if (overlay !== undefined && recessiveFill && !lit && key !== picked.from && key !== picked.to) {
		color = withAlpha(color, RECESSIVE_ALPHA)
	}
	// Level of detail (ux.md § Large networks item 4): an important node (payer / recipient / voter / on the path /
	// pinned — `core/lod.ts`) keeps its label at any zoom; the rest fall back to sigma's size/zoom gate (`'auto'`),
	// so all labels appear only once zoomed in enough. A hovered/searched node is covered by `lit`. A Focus/Filter-
	// hidden node is `visibility: 'hidden'` below, which culls it (and its label) regardless — hide wins.
	const importantSets = overlay?.important
	const important = importantSets !== undefined && isImportantNode(entityId(key), importantSets)
	return {
		label: attrs.label,
		labelColor: palette.nodeLabel,
		color,
		size,
		zIndex,
		highlighted: lit,
		labelVisibility: lit || important ? 'visible' : 'auto',
		// sigma 4's default node program honours `visibility` ('hidden' culls the node); `hidden` is not a
		// NodeDisplayData field, so we drive the same channel the edge program uses.
		visibility: hidden ? 'hidden' : 'visible',
	}
}

/** Render `Infinity` as `∞` for a tooltip; every finite number prints as-is. */
function formatCapacity(value: number): string {
	return Number.isFinite(value) ? String(value) : '∞'
}

/** Create the floating tooltip element (hidden until a hover positions it). Lives inside `container`. */
function createTooltip(): HTMLDivElement {
	const tooltip = document.createElement('div')
	tooltip.className = 'tsv-tooltip'
	tooltip.style.position = 'absolute'
	tooltip.style.pointerEvents = 'none'
	tooltip.style.display = 'none'
	tooltip.style.zIndex = '10'
	return tooltip
}

// NOTE: the tooltip is placed once, on hover-enter, and does not track the cursor while the pointer moves
// within the same node/edge. Fine for point-like nodes; if it ever feels "stuck" on large/long edges, listen
// to the container's mousemove (or sigma 'moveBody') and reposition the visible tooltip there.
/** Show `html` (already-escaped plain text with `<br>` separators) at viewport `(x, y)` within the container. */
function showTooltip(tooltip: HTMLDivElement, text: string, x: number, y: number): void {
	tooltip.textContent = ''
	for (const [i, line] of text.split('\n').entries()) {
		if (i > 0) {
			tooltip.append(document.createElement('br'))
		}
		tooltip.append(document.createTextNode(line))
	}
	tooltip.style.left = `${x + 12}px`
	tooltip.style.top = `${y + 12}px`
	tooltip.style.display = 'block'
}

/** Pan the camera by `PAN_STEP_FRACTION` of its current ratio, in graph-space `(dx, dy)` units. */
function panCamera(camera: Camera, dx: number, dy: number): void {
	const step = PAN_STEP_FRACTION * camera.ratio
	void camera.animate({ x: camera.x + dx * step, y: camera.y + dy * step }, { duration: CAMERA_ANIMATE_DURATION })
}

/** Render the WebGL-absent fallback into the container and return the element so `destroy` can remove it. */
function renderWebglMissing(container: HTMLElement): HTMLElement {
	const message = document.createElement('div')
	message.className = 'tsv-webgl-missing'
	message.textContent =
		'This graph view needs WebGL2, which this browser or session does not provide. The network cannot be drawn here.'
	container.append(message)
	return message
}

/** The inert view returned when WebGL2 is missing: a shown message and no-op methods (never throws). */
function stubView(message: HTMLElement): GraphView {
	return {
		webglAvailable: false,
		setPalette(): void {},
		setReplayOverlay(): void {},
		search(): boolean {
			return false
		},
		clearSelection(): void {},
		focusNode(): void {},
		fitToNodes(): void {},
		zoomIn(): void {},
		zoomOut(): void {},
		fit(): void {},
		reset(): void {},
		rotate(): void {},
		pan(): void {},
		onNodeClick(): void {},
		onEdgeClick(): void {},
		setPicked(): void {},
		setLens(): void {},
		resyncLensFraming(): void {},
		pickAt(): string | undefined {
			return undefined
		},
		destroy(): void {
			message.remove()
		},
	}
}

/**
 * Mount an interactive sigma view of `graph` into `container`, styled by `palette`. Returns a {@link GraphView}
 * handle. When WebGL2 is unavailable it renders a message and returns an inert stub (`webglAvailable: false`)
 * rather than throwing or leaving a blank canvas.
 *
 * The caller owns the layout: positions come from the graph's `x`/`y` attributes (seeded, then updated in place
 * by the layout worker), which sigma re-reads on each refresh — so a running layout animates here for free.
 */
export function createGraphView(container: HTMLElement, graph: TallyGraph, initialPalette: Palette): GraphView {
	if (!webgl2Supported()) {
		return stubView(renderWebglMissing(container))
	}

	let palette = initialPalette
	let overlay: ReplayOverlay | undefined
	let picked: PickedPair = { from: undefined, to: undefined }
	// The active magnifying lens (display-only), or `undefined` for no lens. `lensNodes` is the set of node keys the
	// lens currently displaces (its near-lens set) — kept so a param change or clear can reset exactly the nodes
	// that were moved (and the ones that just left the region) without re-running the reducer over the whole graph.
	// Both vanish with the closure on `destroy()`, like `overlay`/`picked` — no explicit teardown.
	let lens: LensParams | undefined
	let lensNodes = new Set<string>()
	const range = finiteCapacityRange(graph)
	const degreeRange = nodeDegreeRange(graph)
	// The current level-of-detail band (ux.md § Large networks item 4). Updated on camera zoom; the edge reducer
	// reads it to gate arrowheads/thickness. Seeded for the default-fit ratio (1 ⇒ `mid`); corrected right after mount.
	let currentBand: DetailBand = detailBand(1, DETAIL_THRESHOLDS)
	container.style.background = palette.surface

	const tooltip = createTooltip()
	container.append(tooltip)

	const sigma = new Sigma<TallyNodeAttributes, TallyEdgeAttributes>(graph, container, {
		settings: {
			enableEdgeEvents: true,
			allowInvalidContainer: true,
		},
		nodeReducer: (key, data, attrs, state) => {
			const style = nodeStyle(key, attrs, state, palette, overlay, picked, degreeSize(graph.degree(key), degreeRange))
			applyLens(data, style)
			return style
		},
		edgeReducer: (key, _data, attrs, state) => edgeStyle(key, attrs, state, palette, range, overlay, currentBand),
	})

	sigma.on('enterNode', ({ node, event }) => {
		showTooltip(tooltip, `Entity ${graph.getNodeAttribute(node, 'label')}\ndegree ${graph.degree(node)}`, event.x, event.y)
	})
	sigma.on('leaveNode', () => {
		tooltip.style.display = 'none'
	})
	sigma.on('enterEdge', ({ edge, event }) => {
		const attrs = graph.getEdgeAttributes(edge)
		const lines = [
			`tally ${attrs.tallyIndex}`,
			`stock ${attrs.stock} → foil ${attrs.foil}`,
			`cap →foil ${formatCapacity(attrs.capStockToFoil)}  cap →stock ${formatCapacity(attrs.capFoilToStock)}`,
		]
		// A replay overlay can attach a note (e.g. the prune reason) to this edge; show it under the capacities.
		const note = overlay?.edges.get(edge)?.note
		if (note !== undefined) {
			lines.push(note)
		}
		showTooltip(tooltip, lines.join('\n'), event.x, event.y)
	})
	sigma.on('leaveEdge', () => {
		tooltip.style.display = 'none'
	})

	const camera = sigma.getCamera()

	/**
	 * Resolve the level-of-detail band for `ratio` and, when it has changed, step the label-size gate and refresh so
	 * the edge reducer re-runs with the new band (sigma re-renders on a plain camera move but does **not** re-run the
	 * reducers, so arrowhead/thickness changes need this refresh). Within a band, zoom only pans/scales — no refresh,
	 * no thrash; the boundary is a single clear step (ux.md: add hysteresis only if flicker is actually observed).
	 */
	function applyBand(ratio: number): void {
		const band = detailBand(ratio, DETAIL_THRESHOLDS)
		if (band === currentBand) {
			return
		}
		currentBand = band
		sigma.setSetting('labelRenderedSizeThreshold', LABEL_THRESHOLD_BY_BAND[band])
		sigma.refresh()
	}
	// Seed the band + label gate from the camera's real post-mount ratio, then track every zoom. `camera.on('updated')`
	// fires before sigma's own scheduled render, so the reducer sees the fresh band. sigma.kill() drops this listener.
	currentBand = detailBand(camera.ratio, DETAIL_THRESHOLDS)
	sigma.setSetting('labelRenderedSizeThreshold', LABEL_THRESHOLD_BY_BAND[currentBand])
	camera.on('updated', () => applyBand(camera.ratio))

	// The role-ring / vote-badge marks sigma's node program cannot draw: a DOM layer over the canvas, fed the
	// overlay's plain ring/badge names and repositioned on each `afterRender` (see `marks.ts`).
	const marks = createMarkLayer(container, sigma, graph, palette)

	/**
	 * Displace one node's DISPLAY position under the active lens. At reducer time `data.x`/`data.y` are the node's
	 * raw GRAPH (layout) coords — sigma normalises whatever we return afterwards, so we must write graph coords
	 * back, never framed ones. The apply path: graph → viewport (`graphToViewport`) → `lensTransform` (the pure
	 * loupe maths, in viewport px) → viewport → graph (`viewportToGraph`) → the node's display `x`/`y`. A hidden node
	 * is not drawn, so it is not lensed (the display-only / visible-only invariant). `lensTransform` is identity
	 * at and beyond `radius`, so a node that has left the lensed region keeps its layout position for free.
	 */
	function applyLens(data: NodeDisplayData, style: Partial<NodeDisplayData>): void {
		if (lens === undefined || style.visibility === 'hidden') {
			return
		}
		const v = sigma.graphToViewport({ x: data.x, y: data.y })
		const lv = lensTransform(v.x, v.y, lens)
		if (lv.x === v.x && lv.y === v.y) {
			return // identity (outside the lens, or degenerate) → leave the node where the layout put it
		}
		const g = sigma.viewportToGraph(lv)
		style.x = g.x
		style.y = g.y
	}

	/** The near-lens set: node keys whose UNDISTORTED viewport position is within `radius` of the lens centre. */
	function nodesWithinLens(p: LensParams): Set<string> {
		const reach = p.radius
		const near = new Set<string>()
		graph.forEachNode((key, attrs) => {
			const v = sigma.graphToViewport({ x: attrs.x, y: attrs.y })
			if (Math.hypot(v.x - p.cx, v.y - p.cy) <= reach) {
				near.add(key)
			}
		})
		return near
	}

	/**
	 * Set or clear the lens. Clearing restores the moved nodes and unfreezes the auto-rescale that is pinned while
	 * the lens is active; setting freezes it (on first activation) and refreshes only the near-lens set.
	 *
	 * Why freeze: `computeNodeExtent` reads the post-reducer (lensed) coords, so with the default `autoRescale`
	 * a node-only reprocess would fold the lensed positions back into the auto-extent and shift the whole graph
	 * (worst at the graph's extreme corner). Pinning the current bbox makes `processNodes` use it directly (no
	 * refit), which both removes that feedback and keeps `graphToViewport`/`viewportToGraph` on a stable
	 * normalisation — so the round-trip in `applyLens` is exact and there is no activate-time jump.
	 *
	 * The freeze snapshot is {@link rawNodeExtent}, NOT `sigma.getBBox()`: sigma's own bbox reflects whatever it
	 * most recently cached, which can be positions still mid-relaxation (the layout worker is still running — see
	 * `layout.ts`) or, if a lens happened to be active on a previous render, positions the lens itself already
	 * displaced. `rawNodeExtent` reads the graph's own `x`/`y` node attributes, which neither of those touches, so
	 * the very first freeze is correct no matter when it happens (the first-activation bug this fixes). A lens
	 * engaged WHILE the layout is still settling can still go stale afterwards, since nothing re-freezes once
	 * relaxation keeps moving nodes past this snapshot — {@link GraphView.resyncLensFraming} is the shell's hook
	 * to correct that the moment the layout settles.
	 *
	 * NOTE: per `setLens` (i.e. per mousemove under piece 3) this scans ALL nodes once (`graphToViewport` + a
	 * distance test) to find the near-lens set, then re-runs the node reducer only over that set (∪ the
	 * previously-displaced set) via `partialGraph`. So the *reducer* work is bounded by the near-lens set, but
	 * per-frame cost is still O(N): this whole-graph scan, plus sigma's `processNodes` rebuilding the full
	 * node-position texture on every refresh. Edges follow for free (GPU node-texture indices) and marks follow
	 * for free (`afterRender` reads `getNodeDisplayData`). If it janks at ~2k entities, throttle `setLens` to
	 * requestAnimationFrame or add a spatial index over node viewport positions.
	 */
	function setLens(params: LensParams | undefined): void {
		const previouslyDisplaced = lensNodes
		if (params === undefined) {
			lens = undefined
			lensNodes = new Set<string>()
			// While frozen, a still-running layout worker cannot re-fit the view on its own; `resyncLensFraming`
			// (called from the shell's layout-settle callback) re-freezes from the current extent once it stops
			// moving, so a lens held across a relaxation self-corrects instead of staying stale. Restore
			// auto-rescale now that the lens is gone.
			sigma.setCustomBBox(null)
			if (previouslyDisplaced.size > 0) {
				sigma.refresh({ partialGraph: { nodes: [...previouslyDisplaced] } })
			}
			return
		}
		const clamped = clampLens(params)
		if (lens === undefined) {
			sigma.setCustomBBox(rawNodeExtent(graph)) // freeze normalisation on activation, from ground truth (see above)
		}
		lens = clamped
		const near = nodesWithinLens(clamped)
		lensNodes = near
		// Refresh the current near-lens set PLUS any node that just left the region, so a departed node resets to
		// its (identity) layout position instead of staying frozen at its last lensed spot.
		const toRefresh = new Set<string>(near)
		for (const key of previouslyDisplaced) {
			toRefresh.add(key)
		}
		// partialGraph (NOT skipIndexation): re-runs the reducer only for these nodes and reprocesses them on the
		// next render, which rebuilds the WebGL pick index from the lensed coords — so a click/hover lands on the
		// enlarged node under the cursor with no hand-inversion. We modify x/y, so the pick index must rebuild.
		sigma.refresh({ partialGraph: { nodes: [...toRefresh] } })
	}

	/**
	 * Re-freeze the lens's normalisation snapshot against the graph's CURRENT raw extent ({@link rawNodeExtent})
	 * and do a full (non-partial) refresh. No-op when no lens is active. Wired from the layout's settle callback
	 * in `shell.ts`, alongside the existing `showArranging(false)`, so a lens engaged WHILE the force-directed
	 * layout was still relaxing self-corrects the moment positions stop moving, instead of staying pinned to the
	 * (now stale) snapshot `setLens` froze at activation time. A full refresh — not `partialGraph` — because the
	 * normalisation just changed for every node, lensed or not.
	 */
	function resyncLensFraming(): void {
		if (lens === undefined) {
			return
		}
		sigma.setCustomBBox(rawNodeExtent(graph))
		sigma.refresh()
	}

	/**
	 * Resolve the entity under `viewport` through the active lens (the shell's fine-aiming click path). Gathers the
	 * near-lens nodes' UNDISTORTED viewport positions (`graphToViewport` over the layout coords — the same scan
	 * `nodesWithinLens` does, restricted to the near-lens set for cost) and delegates to the pure {@link entityUnderCursor}.
	 * The tolerance: the largest near node's on-screen radius (`sigma.scaleSize` of its display size) × {@link LENS_PICK_TOLERANCE},
	 * floored by {@link LENS_PICK_MIN_PX}, translated into the undistorted space `entityUnderCursor` measures in by
	 * inverse-mapping a point that far along +x from the centre. No active lens (or no near node) ⇒ `undefined`.
	 */
	function pickAt(viewport: { x: number; y: number }): string | undefined {
		if (lens === undefined) {
			return undefined
		}
		const nodes: LensPickNode[] = []
		let maxRenderRadiusPx = 0
		for (const key of lensNodes) {
			const attrs = graph.getNodeAttributes(key)
			const v = sigma.graphToViewport({ x: attrs.x, y: attrs.y })
			nodes.push({ id: key, x: v.x, y: v.y })
			const data = sigma.getNodeDisplayData(key)
			if (data !== undefined) {
				maxRenderRadiusPx = Math.max(maxRenderRadiusPx, sigma.scaleSize(data.size))
			}
		}
		if (nodes.length === 0) {
			return undefined
		}
		const screenTolerancePx = Math.max(maxRenderRadiusPx * LENS_PICK_TOLERANCE, LENS_PICK_MIN_PX)
		// Translate the on-screen tolerance into the undistorted-space gate: a point `screenTolerancePx` along +x from
		// the magnified centre sits `|edge − centre|` undistorted px from it (inverse of the radial map).
		const edge = lensInverse(lens.cx + screenTolerancePx, lens.cy, lens)
		const maxDist = Math.hypot(edge.x - lens.cx, edge.y - lens.cy)
		return entityUnderCursor(viewport, lens, nodes, maxDist)
	}

	let selected: string | undefined

	function focusNode(key: string): void {
		const data = sigma.getNodeDisplayData(key)
		if (data !== undefined) {
			void sigma.getCamera().animate({ x: data.x, y: data.y, ratio: 0.3 }, { duration: 400 })
		}
	}

	// NOTE: sigma's camera `ratio` is not a 1:1 map to the normalised node-display span, so this frames the touched
	// nodes approximately — the right behaviour for a dev-tool "fit to the payment", not a pixel-perfect bounding box.
	function fitToNodes(keys: readonly string[], legendBox?: PixelBox): void {
		let minX = Infinity
		let maxX = -Infinity
		let minY = Infinity
		let maxY = -Infinity
		const points = displayPoints(keys)
		for (const data of points) {
			minX = Math.min(minX, data.x)
			maxX = Math.max(maxX, data.x)
			minY = Math.min(minY, data.y)
			maxY = Math.max(maxY, data.y)
		}
		if (points.length === 0) {
			return // caller handles the empty case (the shell falls back to a whole-network fit).
		}
		const cx = (minX + maxX) / 2
		const cy = (minY + maxY) / 2
		const span = Math.max(maxX - minX, maxY - minY, FIT_MIN_SPAN) * FIT_PADDING
		const frame = legendClearFrame(points, { x: cx, y: cy, ratio: span }, { cx, cy, hx: span / 2, hy: span / 2 }, legendBox)
		void sigma.getCamera().animate(frame, { duration: FIT_ANIMATE_DURATION })
	}

	/** Framed-graph display positions of the given nodes (unknown/undrawn keys skipped). */
	function displayPoints(keys: Iterable<string>): Point[] {
		const points: Point[] = []
		for (const key of keys) {
			const data = sigma.getNodeDisplayData(key)
			if (data !== undefined) {
				points.push({ x: data.x, y: data.y })
			}
		}
		return points
	}

	/** Nudge a fit frame so `points` stay out from under the legend, checked through sigma's own projection (legend-fit.ts). */
	function legendClearFrame(points: readonly Point[], base: CameraFrame, content: FitContent, legendBox: PixelBox | undefined): CameraFrame {
		const angle = camera.getState().angle
		return frameClearOfLegend({
			points,
			base,
			content,
			container: sigma.getDimensions(),
			legend: legendBox ?? { width: 0, height: 0 },
			project: (point, frame) => sigma.framedGraphToViewport(point, { cameraState: { ...frame, angle } }),
		})
	}

	function clearSelection(): void {
		if (selected !== undefined) {
			sigma.setNodeState(selected, { isHighlighted: false })
			selected = undefined
		}
	}

	return {
		webglAvailable: true,
		setPalette(next: Palette): void {
			palette = next
			container.style.background = next.surface
			sigma.refresh()
			marks.setPalette(next)
		},
		setReplayOverlay(next: ReplayOverlay | undefined): void {
			overlay = next
			sigma.refresh()
			marks.setOverlay(next)
		},
		search(idText: string): boolean {
			if (!graph.hasNode(idText)) {
				return false
			}
			clearSelection()
			selected = idText
			sigma.setNodeState(idText, { isHighlighted: true })
			focusNode(idText)
			return true
		},
		clearSelection,
		focusNode,
		fitToNodes,
		zoomIn(): void {
			void camera.zoomIn({ duration: CAMERA_ANIMATE_DURATION })
		},
		zoomOut(): void {
			void camera.zoomOut({ duration: CAMERA_ANIMATE_DURATION })
		},
		fit(legendBox?: PixelBox): void {
			const frame = legendClearFrame(displayPoints(graph.nodes()), { x: 0.5, y: 0.5, ratio: 1 }, { cx: 0.5, cy: 0.5, hx: 0.5, hy: 0.5 }, legendBox)
			void camera.animate(frame, { duration: CAMERA_ANIMATE_DURATION })
		},
		// NOTE: unlike fit()/fitToNodes(), this does not take a legendBox and so does not pad for the legend
		// panel (legend-fit.ts) — left as plain camera.reset() since "fit AND clear rotation" was out of this
		// ticket's scope. If the legend ever overlaps the mount-time framing this resets to, thread a legendBox
		// through the same way fit() does.
		reset(): void {
			void camera.reset({ duration: CAMERA_ANIMATE_DURATION })
		},
		rotate(delta: number): void {
			void camera.animate({ angle: camera.angle + delta }, { duration: CAMERA_ANIMATE_DURATION })
		},
		pan(dx: number, dy: number): void {
			panCamera(camera, dx, dy)
		},
		onNodeClick(callback: (nodeKey: string) => void): void {
			sigma.on('clickNode', ({ node }) => {
				callback(node)
			})
		},
		onEdgeClick(callback: (edgeKey: string) => void): void {
			sigma.on('clickEdge', ({ edge }) => {
				callback(edge)
			})
		},
		setPicked(from: string | undefined, to: string | undefined): void {
			picked = { from, to }
			sigma.refresh()
		},
		setLens,
		resyncLensFraming,
		pickAt,
		destroy(): void {
			// Remove the mark layer before killing sigma — the flag it sets guards any stray `afterRender` in
			// between, and `sigma.kill()` then drops the `afterRender` listener for good. The camera keys now live
			// on a page-wide listener the shell owns (added once at mount), so there is no container-scoped
			// keydown listener to tear down here.
			marks.destroy()
			sigma.kill()
			tooltip.remove()
		},
	}
}
