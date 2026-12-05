import { frameClearOfLegend, padFrameForLegend, type CameraFrame, type FitContent, type FrameProjector, type PixelBox, type Point } from './legend-fit.js'

const WHOLE_GRAPH: FitContent = { cx: 0.5, cy: 0.5, hx: 0.5, hy: 0.5 }

describe('padFrameForLegend', () => {
	it('passes the frame through untouched when there is no legend (zero-size box)', () => {
		const frame = padFrameForLegend(WHOLE_GRAPH, 1, { width: 800, height: 600 }, { width: 0, height: 0 })
		expect(frame).toEqual({ x: 0.5, y: 0.5, ratio: 1 })
	})

	it('passes the frame through untouched when the legend is as large (or larger) than the container', () => {
		const frame = padFrameForLegend(WHOLE_GRAPH, 1, { width: 800, height: 600 }, { width: 800, height: 80 })
		expect(frame).toEqual({ x: 0.5, y: 0.5, ratio: 1 })
	})

	it('passes the frame through untouched when the container has no measurable size', () => {
		const frame = padFrameForLegend(WHOLE_GRAPH, 1, { width: 0, height: 0 }, { width: 100, height: 80 })
		expect(frame).toEqual({ x: 0.5, y: 0.5, ratio: 1 })
	})

	it('zooms out and shifts the centre toward the top-right so the legend corner stays clear', () => {
		const container = { width: 800, height: 600 }
		const legend = { width: 100, height: 80 }
		const frame = padFrameForLegend(WHOLE_GRAPH, 1, container, legend)

		// The height axis is the binding constraint here (worked out in the module doc comment); the ratio grows
		// past the base 1. The camera's framed-graph centre moves DOWN toward the legend's corner (both coordinates
		// decrease) — which is what pushes the DISPLAYED content away from it, up and to the right on screen (the
		// camera always sits at the exact pixel centre of the viewport, so moving the camera one way moves the
		// picture the other way).
		expect(frame.ratio).toBeCloseTo(1.15384615, 6)
		expect(frame.x).toBeLessThan(0.5)
		expect(frame.y).toBeLessThan(0.5)

		// The binding axis (height, here) ends up with EXACTLY the legend's own clearance between the content's
		// near edge and the container's edge — the tight case the padding is built around.
		const minDim = Math.min(container.width, container.height)
		const pixelsPerUnit = minDim / frame.ratio
		const visibleHalfHeight = container.height / 2 / pixelsPerUnit
		const contentNearBottomEdge = WHOLE_GRAPH.cy - WHOLE_GRAPH.hy
		const viewportBottomEdge = frame.y - visibleHalfHeight
		const legendHeightInUnits = legend.height / pixelsPerUnit
		expect(contentNearBottomEdge - viewportBottomEdge).toBeCloseTo(legendHeightInUnits, 6)

		// The non-binding axis (width) gets at least as much clearance as the legend needs — never less.
		const visibleHalfWidth = (container.width / 2) * (frame.ratio / minDim)
		const contentNearLeftEdge = WHOLE_GRAPH.cx - WHOLE_GRAPH.hx
		const viewportLeftEdge = frame.x - visibleHalfWidth
		const legendWidthInUnits = legend.width / pixelsPerUnit
		expect(contentNearLeftEdge - viewportLeftEdge).toBeGreaterThanOrEqual(legendWidthInUnits - 1e-9)
	})

	it('never shrinks the ratio below the caller-supplied baseline (a tiny legend never zooms IN)', () => {
		const frame = padFrameForLegend(WHOLE_GRAPH, 2, { width: 2000, height: 2000 }, { width: 10, height: 10 })
		expect(frame.ratio).toBeGreaterThanOrEqual(2)
	})

	it('is a no-op shortcut, not a NaN trap, when the content has zero extent', () => {
		const point: FitContent = { cx: 0.2, cy: 0.3, hx: 0, hy: 0 }
		const frame = padFrameForLegend(point, 0.1, { width: 400, height: 400 }, { width: 50, height: 50 })
		expect(Number.isFinite(frame.x)).toBe(true)
		expect(Number.isFinite(frame.y)).toBe(true)
		expect(Number.isFinite(frame.ratio)).toBe(true)
	})
})

/** A sigma-like affine projector: y-up framed space, `ratio` = framed span across the smaller pane side, rotated by `angle`. */
function projectorFor(container: PixelBox, angle = 0): FrameProjector {
	const minDim = Math.min(container.width, container.height)
	return (p: Point, f: CameraFrame): Point => {
		const dx = ((p.x - f.x) * minDim) / f.ratio
		const dy = ((p.y - f.y) * minDim) / f.ratio
		const rx = dx * Math.cos(angle) - dy * Math.sin(angle)
		const ry = dx * Math.sin(angle) + dy * Math.cos(angle)
		return { x: container.width / 2 + rx, y: container.height / 2 - ry }
	}
}

/** Points filling a disc (rings), like a force layout of a whole network. */
function disc(cx: number, cy: number, r: number): Point[] {
	const points: Point[] = []
	for (let ring = 1; ring <= 6; ring++) {
		const rr = (r * ring) / 6
		for (let k = 0; k < ring * 12; k++) {
			const a = (2 * Math.PI * k) / (ring * 12)
			points.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) })
		}
	}
	return points
}

function underLegend(points: readonly Point[], frame: CameraFrame, project: FrameProjector, container: PixelBox, legend: PixelBox): Point[] {
	return points.map((p) => project(p, frame)).filter((s) => s.x < legend.width && s.y > container.height - legend.height)
}

describe('frameClearOfLegend', () => {
	const container: PixelBox = { width: 600, height: 550 }
	const legend: PixelBox = { width: 230, height: 240 }
	const content: FitContent = { cx: 0.5, cy: 0.5, hx: 0.5, hy: 0.5 }
	const base: CameraFrame = { x: 0.5, y: 0.5, ratio: 1 }

	it('keeps the plain fit when the layout leaves the legend corner empty', () => {
		const points: Point[] = [{ x: 0.5, y: 0.5 }, { x: 1, y: 1 }, { x: 0.9, y: 0.2 }, { x: 0.3, y: 0.95 }]
		const frame = frameClearOfLegend({ points, base, content, container, legend, project: projectorFor(container) })
		expect(frame).toEqual(base)
	})

	it('clears a whole-network disc with far less shrink than the both-strips padding', () => {
		const points = disc(0.5, 0.5, 0.5)
		const project = projectorFor(container)
		const frame = frameClearOfLegend({ points, base, content, container, legend, project })
		expect(underLegend(points, frame, project, container, legend)).toEqual([])
		const strips = padFrameForLegend(content, 1, container, legend)
		expect(frame.ratio).toBeLessThan(strips.ratio)
		// A full disc that clears a 238×248 px corner box (legend + clearance) can span at most ~71% of the 550 px side
		// (tangent to the box corner, tucked top-right); the both-strips padding gives ~56%. The search gets close.
		expect(1 / frame.ratio).toBeGreaterThanOrEqual(0.68)
	})

	it('solves shifts through the projection, so a rotated camera still clears the legend', () => {
		const points = disc(0.5, 0.5, 0.5)
		const project = projectorFor(container, Math.PI / 5)
		const frame = frameClearOfLegend({ points, base, content, container, legend, project })
		expect(underLegend(points, frame, project, container, legend)).toEqual([])
	})

	it('passes the base frame through when there is no legend or no content', () => {
		const project = projectorFor(container)
		expect(frameClearOfLegend({ points: disc(0.5, 0.5, 0.5), base, content, container, legend: { width: 0, height: 0 }, project })).toEqual(base)
		expect(frameClearOfLegend({ points: [], base, content, container, legend, project })).toEqual(base)
	})
})
