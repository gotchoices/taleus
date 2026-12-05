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
 * Sigma's camera lives in the "framed graph" space, normalised to roughly `[0, 1]` on both axes (see
 * `docs/design.md` § Camera controls): `ratio` is the span of that space shown across the container's
 * SMALLER pixel dimension, and `(x, y)` is the framed-graph point that lands exactly on the container's centre
 * pixel. So `pixelsPerUnit = min(container.width, container.height) / ratio`, and a pixel-sized legend box
 * converts to framed-graph units by dividing through that same factor.
 *
 * To leave the legend's corner clear we do two things at once: grow `ratio` (zoom out) just enough that the
 * content's half-extent PLUS half the legend's margin still fits across each axis, and shift the camera centre
 * by half that margin toward the bottom-left — which visually pushes the framed content toward the top-right,
 * vacating the bottom-left corner for the legend. Both moves use exactly the same margin, so the content's near
 * edge (the one closest to the legend) ends up exactly the legend's size away from the true container edge,
 * while the far edge gets whatever slack is left over. See `legend-fit.test.ts` for the geometry worked out.
 *
 * NOTE: this assumes an axis-aligned camera (no rotation). `fit()` preserves the current rotation and the viewer
 * can rotate (Rotate L/R, `[`/`]`), so a rotated Fit with a legend mounted shifts content toward the wrong screen
 * corner — harmless (worst case the legend overlaps as it did pre-fix), but if rotated-Fit padding ever needs to
 * be correct, rotate the (marginX, marginY) offset by the camera angle before applying it.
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
