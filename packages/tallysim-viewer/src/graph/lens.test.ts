import { lensInverse, lensTransform, type LensParams } from './lens.js'

/** A representative active lens: an off-origin centre catches bugs that only vanish when `cx = cy = 0`. */
const LENS: LensParams = { cx: 200, cy: 150, radius: 100, rim: 40, magnification: 3 }

/** The output distance from the centre for a point `d` out along `+x`, under `fn` (default the forward transform). */
function mappedRadius(d: number, p: LensParams = LENS, fn = lensTransform): number {
	const out = fn(p.cx + d, p.cy, p)
	return Math.hypot(out.x - p.cx, out.y - p.cy)
}

describe('lensTransform — regions', () => {
	it('leaves a point beyond radius + rim exactly where it was', () => {
		const pt = { x: LENS.cx + 500, y: LENS.cy - 300 } // d well past radius + rim
		expect(lensTransform(pt.x, pt.y, LENS)).toEqual(pt)
	})

	it('pins the lens centre', () => {
		expect(lensTransform(LENS.cx, LENS.cy, LENS)).toEqual({ x: LENS.cx, y: LENS.cy })
	})

	it('pins the lens boundary circle (a point at d = radius does not move)', () => {
		expect(mappedRadius(LENS.radius)).toBeCloseTo(LENS.radius, 9)
	})

	it('pins the outer rim circle (a point at d = radius + rim does not move)', () => {
		expect(mappedRadius(LENS.radius + LENS.rim)).toBeCloseTo(LENS.radius + LENS.rim, 9)
	})

	it('magnifies inside the disc — an interior point moves outward toward the rim', () => {
		const d = LENS.radius / 2 // d = 50, well inside
		expect(mappedRadius(d)).toBeGreaterThan(d)
	})

	it('compresses in the rim band — a point just outside the disc moves inward', () => {
		const d = LENS.radius + LENS.rim / 2 // d = 120, mid-band
		const out = mappedRadius(d)
		expect(out).toBeLessThan(d) // squeezed back toward the disc
		expect(out).toBeGreaterThan(LENS.radius) // but not past the boundary
	})
})

describe('lensTransform — monotonic radial mapping (no fold-over)', () => {
	it('maps strictly increasing input distance to strictly increasing output distance along a ray', () => {
		// Sample densely across all three regions (inside, rim, outside).
		let prevIn = -1
		let prevOut = -Infinity
		for (let d = 0; d <= LENS.radius + LENS.rim + 60; d += 0.5) {
			const out = mappedRadius(d)
			if (prevIn >= 0) {
				expect(d).toBeGreaterThan(prevIn)
				expect(out).toBeGreaterThan(prevOut)
			}
			prevIn = d
			prevOut = out
		}
	})
})

describe('lensTransform — continuity at the region boundaries', () => {
	const eps = 1e-5

	it('has no position jump across the inner boundary (d = radius)', () => {
		const below = mappedRadius(LENS.radius - eps)
		const above = mappedRadius(LENS.radius + eps)
		expect(Math.abs(above - below)).toBeLessThan(1e-3)
	})

	it('has no position jump across the outer boundary (d = radius + rim)', () => {
		const below = mappedRadius(LENS.radius + LENS.rim - eps)
		const above = mappedRadius(LENS.radius + LENS.rim + eps)
		expect(Math.abs(above - below)).toBeLessThan(1e-3)
	})

	it('has no slope kink at the inner boundary (C1: one-sided slopes agree)', () => {
		const slopeBelow = (mappedRadius(LENS.radius) - mappedRadius(LENS.radius - eps)) / eps
		const slopeAbove = (mappedRadius(LENS.radius + eps) - mappedRadius(LENS.radius)) / eps
		expect(Math.abs(slopeAbove - slopeBelow)).toBeLessThan(1e-2)
	})

	it('has no slope kink at the outer boundary (C1: one-sided slopes agree)', () => {
		const b = LENS.radius + LENS.rim
		const slopeBelow = (mappedRadius(b) - mappedRadius(b - eps)) / eps
		const slopeAbove = (mappedRadius(b + eps) - mappedRadius(b)) / eps
		expect(Math.abs(slopeAbove - slopeBelow)).toBeLessThan(1e-2)
	})
})

describe('lensInverse — round-trips the forward transform', () => {
	// Points chosen to land in each region (inside, rim, outside) and off-axis to exercise the angle too.
	const samples = [
		{ x: LENS.cx + 30, y: LENS.cy + 20 }, // inside
		{ x: LENS.cx - 40, y: LENS.cy + 55 }, // inside, other quadrant
		{ x: LENS.cx + 110, y: LENS.cy - 20 }, // rim band
		{ x: LENS.cx + 90, y: LENS.cy + 90 }, // rim band, diagonal
		{ x: LENS.cx + 400, y: LENS.cy + 10 }, // outside
		{ x: LENS.cx, y: LENS.cy }, // the centre itself
	]

	it.each(samples)('inverse(transform(pt)) ≈ pt for %o', (pt) => {
		const fwd = lensTransform(pt.x, pt.y, LENS)
		const back = lensInverse(fwd.x, fwd.y, LENS)
		expect(back.x).toBeCloseTo(pt.x, 6)
		expect(back.y).toBeCloseTo(pt.y, 6)
	})

	it('also round-trips the other direction: transform(inverse(pt)) ≈ pt', () => {
		for (const pt of samples) {
			const inv = lensInverse(pt.x, pt.y, LENS)
			const fwd = lensTransform(inv.x, inv.y, LENS)
			expect(fwd.x).toBeCloseTo(pt.x, 6)
			expect(fwd.y).toBeCloseTo(pt.y, 6)
		}
	})

	it('leaves a point beyond radius + rim unchanged (identity outside, inverse)', () => {
		const pt = { x: LENS.cx + 500, y: LENS.cy - 300 }
		expect(lensInverse(pt.x, pt.y, LENS)).toEqual(pt)
	})

	it('pins the centre under the inverse', () => {
		expect(lensInverse(LENS.cx, LENS.cy, LENS)).toEqual({ x: LENS.cx, y: LENS.cy })
	})
})

describe('angle preservation — the output stays on the same ray from the centre', () => {
	// A spread of directions and distances across all three regions.
	const dirs = [
		{ dx: 1, dy: 0 },
		{ dx: 0, dy: 1 },
		{ dx: 3, dy: 4 },
		{ dx: -2, dy: 5 },
		{ dx: -1, dy: -1 },
	]
	const dists = [15, 70, 100, 118, 140, 260]

	for (const dir of dirs) {
		const len = Math.hypot(dir.dx, dir.dy)
		const ux = dir.dx / len
		const uy = dir.dy / len
		for (const d of dists) {
			for (const [label, fn] of [['transform', lensTransform], ['inverse', lensInverse]] as const) {
				it(`${label} keeps direction (${dir.dx},${dir.dy}) at d=${d}`, () => {
					const inX = LENS.cx + ux * d
					const inY = LENS.cy + uy * d
					const out = fn(inX, inY, LENS)
					const ox = out.x - LENS.cx
					const oy = out.y - LENS.cy
					// Collinear with the input ray: cross product ≈ 0, and same (not opposite) direction.
					expect(Math.abs(ux * oy - uy * ox)).toBeLessThan(1e-6)
					expect(ux * ox + uy * oy).toBeGreaterThan(0)
				})
			}
		}
	}
})

describe('degenerate parameters fall back to identity', () => {
	const pt = { x: LENS.cx + 25, y: LENS.cy + 25 } // a point that WOULD be distorted by an active lens

	const degenerate: Array<[string, LensParams]> = [
		['radius = 0', { ...LENS, radius: 0 }],
		['radius < 0', { ...LENS, radius: -10 }],
		['rim < 0', { ...LENS, rim: -5 }],
		['magnification = 1 (no lens)', { ...LENS, magnification: 1 }],
		['magnification < 1', { ...LENS, magnification: 0.5 }],
	]

	it.each(degenerate)('%s → transform is identity', (_label, p) => {
		expect(lensTransform(pt.x, pt.y, p)).toEqual(pt)
	})

	it.each(degenerate)('%s → inverse is identity', (_label, p) => {
		expect(lensInverse(pt.x, pt.y, p)).toEqual(pt)
	})

	it('rim = 0 is a valid lens (no band): inside still magnifies, outside is identity', () => {
		const p: LensParams = { ...LENS, rim: 0 }
		// Inside still magnifies.
		const inside = LENS.radius / 2
		expect(mappedRadius(inside, p)).toBeGreaterThan(inside)
		// The boundary is still fixed, and just past it is identity (no band to compress).
		expect(mappedRadius(LENS.radius, p)).toBeCloseTo(LENS.radius, 9)
		expect(mappedRadius(LENS.radius + 20, p)).toBeCloseTo(LENS.radius + 20, 9)
	})
})
