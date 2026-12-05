/**
 * Pure maths for keeping a camera "fit" clear of the bottom-left legend panel (`replay/controls.ts`'s
 * `.tsv-legend-panel`, mounted over the graph once a payment search is active). DOM-free and jest-tested —
 * `render.ts` (sigma, `document`, browser-only) is the one caller.
 *
 * ── The bug this fixes ──────────────────────────────────────────────────────────────────────────────────────
 * `fit()`/`fitToNodes()` always centred their framed content on the exact middle of the graph container. The
 * legend panel is a fixed-size overlay pinned to the container's bottom-left corner (ux.md), so on a small
 * network — or whenever the framed content's bounding box happens to reach that corner — the legend sits
 * ON TOP of real content (observed: the payer node, and a found route's first hop). Collapsing the legend
 * works around it by hand; this makes Fit/Fit-to-payment do it automatically.
 *
 * ── The approach ────────────────────────────────────────────────────────────────────────────────────────────
 * {@link frameClearOfLegend} (what `render.ts` calls) searches for the smallest move away from the plain fit that
 * keeps every content node out from under the legend box: the unmoved fit, then the content slid right and/or up
 * into the pane's free space, then gentle zoom-outs. Each candidate is checked against the nodes' real positions
 * projected through sigma's own `framedGraphToViewport` (affine per frame, so three projections per candidate
 * suffice even at 50k nodes), which also makes it correct under camera rotation. A layout that leaves the corner
 * empty is not shrunk at all; a full disc loses about as little as geometry allows.
 *
 * {@link padFrameForLegend} is the guaranteed fallback when that search fails: it keeps the content's bounding box
 * clear of BOTH full legend strips (zoom out and shift toward the top-right by the legend's width and height).
 * That always clears the legend, but used alone it squeezed a whole network into roughly the pane's top-right
 * quarter — the reason the search exists. Its maths: sigma's camera lives in "framed graph" space, normalised to
 * roughly `[0, 1]`; `ratio` is the span shown across the container's smaller pixel side, so
 * `pixelsPerUnit = min(width, height) / ratio`. It assumes an unrotated camera.
 */

/** A pixel-space box: a container's rendered size, or a legend panel's `getBoundingClientRect()` footprint. */
export interface PixelBox {
	readonly width: number
	readonly height: number
}

/** The framed-graph content a camera fit wants to show: its centre and half-extent on each axis. */
export interface FitContent {
	readonly cx: number
	readonly cy: number
	readonly hx: number
	readonly hy: number
}

/** A sigma camera target: `{ x, y, ratio }`, ready to hand to `camera.animate(...)`. */
export interface CameraFrame {
	readonly x: number
	readonly y: number
	readonly ratio: number
}

/**
 * Nudge a candidate camera frame (centred on `content`, at `baseRatio`) so the framed content stays clear of a
 * legend box pixel-anchored to the container's bottom-left corner. Falls back to the untouched `(cx, cy,
 * baseRatio)` — no padding — whenever the legend is absent (`width`/`height` `<= 0`, e.g. no payment loaded, the
 * legend host cleared) or too large relative to the container to pad for sensibly (degenerate; padding further
 * would only make the frame worse, not better).
 */
export function padFrameForLegend(content: FitContent, baseRatio: number, container: PixelBox, legend: PixelBox): CameraFrame {
	const minDim = Math.min(container.width, container.height)
	const noLegend = legend.width <= 0 || legend.height <= 0
	const tooBig = legend.width >= container.width || legend.height >= container.height
	if (minDim <= 0 || noLegend || tooBig) {
		return { x: content.cx, y: content.cy, ratio: baseRatio }
	}
	// The ratio each axis needs so the content's half-extent plus half the (ratio-dependent) legend margin still
	// fits across that axis: `ratio*(dim - legendDim)/(2*minDim) >= half` ⇒ `ratio >= half*2*minDim/(dim - legendDim)`.
	const ratioForWidth = (content.hx * 2 * minDim) / (container.width - legend.width)
	const ratioForHeight = (content.hy * 2 * minDim) / (container.height - legend.height)
	const ratio = Math.max(baseRatio, ratioForWidth, ratioForHeight)
	const marginX = (legend.width * ratio) / minDim
	const marginY = (legend.height * ratio) / minDim
	return { x: content.cx - marginX / 2, y: content.cy - marginY / 2, ratio }
}

/** A framed-graph point (a node's display position) or a viewport pixel position. */
export interface Point {
	readonly x: number
	readonly y: number
}

/** Projects a framed-graph point to viewport pixels under a candidate camera frame (sigma's `framedGraphToViewport`). */
export type FrameProjector = (point: Point, frame: CameraFrame) => Point

/** Inputs for {@link frameClearOfLegend}. */
export interface LegendClearInput {
	/** Framed-graph positions of the nodes that must stay out from under the legend (the fitted content). */
	readonly points: readonly Point[]
	/** The unpadded fit: content centred at the base ratio. */
	readonly base: CameraFrame
	readonly container: PixelBox
	readonly legend: PixelBox
	/** Fallback content extent, used only if no searched frame clears the legend (see {@link padFrameForLegend}). */
	readonly content: FitContent
	readonly project: FrameProjector
}

/** Clearance (px) kept between a node centre and the legend box or pane edge — roughly a drawn node's radius. */
const NODE_CLEARANCE_PX = 8
/** Zoom-out steps tried, as multiples of the base ratio (stops at ~2×; the both-strips fallback covers the rest). */
const RATIO_STEPS = Array.from({ length: 26 }, (_unused, k) => 1 + 0.04 * k)
/** Fractions of the available right/up slack tried as content shifts, smallest moves first. */
const SHIFT_FRACTIONS: readonly (readonly [number, number])[] = [
	[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5], [1, 0], [0, 1], [1, 0.5], [0.5, 1], [1, 1],
]

/** An affine framed→viewport map: `screen = origin + fx * ux + fy * uy` (sigma's projection is affine per frame). */
interface Affine {
	origin: Point
	ux: Point
	uy: Point
}

function affineOf(project: FrameProjector, frame: CameraFrame): Affine {
	const origin = project({ x: 0, y: 0 }, frame)
	const px = project({ x: 1, y: 0 }, frame)
	const py = project({ x: 0, y: 1 }, frame)
	return { origin, ux: { x: px.x - origin.x, y: px.y - origin.y }, uy: { x: py.x - origin.x, y: py.y - origin.y } }
}

function applyAffine(a: Affine, p: Point): Point {
	return { x: a.origin.x + p.x * a.ux.x + p.y * a.uy.x, y: a.origin.y + p.x * a.ux.y + p.y * a.uy.y }
}

/**
 * The camera move (framed units) that slides content on screen by `(dx, dy)` px. Moving the camera by `d` moves
 * every projected point by `-A·d`, so `d = -A⁻¹·(dx, dy)`.
 */
function cameraDeltaFor(a: Affine, dx: number, dy: number): Point | undefined {
	const det = a.ux.x * a.uy.y - a.uy.x * a.ux.y
	if (det === 0) {
		return undefined
	}
	return { x: -(a.uy.y * dx - a.uy.x * dy) / det, y: -(a.ux.x * dy - a.ux.y * dx) / det }
}

function screenBounds(screen: readonly Point[]): { minX: number; maxX: number; minY: number; maxY: number } {
	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity
	for (const p of screen) {
		minX = Math.min(minX, p.x)
		maxX = Math.max(maxX, p.x)
		minY = Math.min(minY, p.y)
		maxY = Math.max(maxY, p.y)
	}
	return { minX, maxX, minY, maxY }
}

/** True iff no projected point (shifted by `(dx, dy)`) falls inside the bottom-left legend box plus clearance. */
function clearsLegend(screen: readonly Point[], dx: number, dy: number, container: PixelBox, legend: PixelBox): boolean {
	const right = legend.width + NODE_CLEARANCE_PX
	const top = container.height - legend.height - NODE_CLEARANCE_PX
	return screen.every((p) => !(p.x + dx < right && p.y + dy > top))
}

/** Try the shift options at one frame; the first that clears the legend wins (smallest moves first). */
function placeAt(input: LegendClearInput, frame: CameraFrame): CameraFrame | undefined {
	const affine = affineOf(input.project, frame)
	const screen = input.points.map((p) => applyAffine(affine, p))
	const bounds = screenBounds(screen)
	const slackRight = Math.max(0, input.container.width - NODE_CLEARANCE_PX - bounds.maxX)
	const slackUp = Math.max(0, bounds.minY - NODE_CLEARANCE_PX)
	for (const [fx, fy] of SHIFT_FRACTIONS) {
		const dx = fx * slackRight
		const dy = -fy * slackUp
		if (!clearsLegend(screen, dx, dy, input.container, input.legend)) {
			continue
		}
		const delta = cameraDeltaFor(affine, dx, dy)
		return delta === undefined ? undefined : { x: frame.x + delta.x, y: frame.y + delta.y, ratio: frame.ratio }
	}
	return undefined
}

/**
 * The smallest move away from the plain fit that keeps every content node out from under the bottom-left legend:
 * the unmoved fit first, then the content slid right and/or up into the pane's free space, then gentle zoom-outs
 * (up to ~2×). Each candidate is checked against the nodes' real projected positions, so a network whose layout
 * leaves the legend's corner empty is not shrunk at all. Only if nothing in that search clears the legend does it
 * fall back to {@link padFrameForLegend} (content kept clear of both full legend strips). Rotation is handled,
 * since candidate shifts are solved through the projection itself.
 */
export function frameClearOfLegend(input: LegendClearInput): CameraFrame {
	const { container, legend, base } = input
	const noLegend = legend.width <= 0 || legend.height <= 0
	const tooBig = legend.width >= container.width || legend.height >= container.height
	if (noLegend || tooBig || input.points.length === 0 || Math.min(container.width, container.height) <= 0) {
		return base
	}
	for (const step of RATIO_STEPS) {
		const placed = placeAt(input, { x: base.x, y: base.y, ratio: base.ratio * step })
		if (placed !== undefined) {
			return placed
		}
	}
	return padFrameForLegend(input.content, base.ratio, container, legend)
}
