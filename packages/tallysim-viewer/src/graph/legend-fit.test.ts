import { padFrameForLegend, type FitContent } from './legend-fit.js'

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
