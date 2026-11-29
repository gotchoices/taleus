import { CORE_FRACTION, lensInverse, lensTransform, type LensParams } from './lens.js'

/** A representative active lens: an off-origin centre catches bugs that only vanish when `cx = cy = 0`. */
const LENS: LensParams = { cx: 200, cy: 150, radius: 100, magnification: 3 }

/** The core's INPUT radius (in the lens's units): points closer than this are in the uniform `magnification`× zoom. */
const coreInputRadius = (p: LensParams = LENS): number => (CORE_FRACTION / p.magnification) * p.radius

/** The output distance from the centre for a point `d` out along `+x`, under `fn` (default the forward transform). */
function mappedRadius(d: number, p: LensParams = LENS, fn = lensTransform): number {
	const out = fn(p.cx + d, p.cy, p)
	return Math.hypot(out.x - p.cx, out.y - p.cy)
}

describe('lensTransform — regions', () => {
	it('leaves a point beyond the radius exactly where it was', () => {
		const pt = { x: LENS.cx + 500, y: LENS.cy - 300 } // d well past the radius
		expect(lensTransform(pt.x, pt.y, LENS)).toEqual(pt)
	})

	it('leaves a point exactly on the radius just barely outside unchanged (identity at and beyond R)', () => {
		const pt = { x: LENS.cx + LENS.radius + 0.01, y: LENS.cy }
		const out = lensTransform(pt.x, pt.y, LENS)
		expect(out.x).toBeCloseTo(pt.x, 6)
		expect(out.y).toBeCloseTo(pt.y, 6)
	})

	it('pins the lens centre', () => {
		expect(lensTransform(LENS.cx, LENS.cy, LENS)).toEqual({ x: LENS.cx, y: LENS.cy })
	})

	it('pins the lens boundary circle (a point at d = radius does not move)', () => {
		expect(mappedRadius(LENS.radius)).toBeCloseTo(LENS.radius, 6)
	})

	it('scales a point INSIDE THE CORE by exactly magnification (a genuine, uniform local zoom)', () => {
		const core = coreInputRadius() // = 20 for this lens (CORE_FRACTION/M · radius = 0.6/3 · 100)
		for (const d of [0.001, core * 0.25, core * 0.5, core * 0.9]) {
			expect(d).toBeLessThan(core)
			expect(mappedRadius(d)).toBeCloseTo(d * LENS.magnification, 6)
		}
	})

	it('magnifies (pushes outward) throughout the inside of the disc', () => {
		// Every interior point (core AND ring) sits at or beyond its input distance — nothing inside moves inward.
		for (let d = 1; d < LENS.radius; d += 1) {
			expect(mappedRadius(d)).toBeGreaterThanOrEqual(d - 1e-9)
		}
	})

	// The "nothing moves inward" guarantee must hold across the whole magnification range, not just the default —
	// the ring's shape (and its worst-case compression) changes with M, so a weaker M could in principle dip g(r)
	// below r near the boundary. It must not.
	it.each([1.5, 4, 6, 8])('still pushes every interior point outward at magnification %p', (magnification) => {
		const p: LensParams = { ...LENS, magnification }
		for (let d = 1; d < LENS.radius; d += 1) {
			expect(mappedRadius(d, p)).toBeGreaterThanOrEqual(d - 1e-9)
		}
	})
})

describe('lensTransform — monotonic radial mapping (no fold-over)', () => {
	it('maps strictly increasing input distance to strictly increasing output distance along a ray', () => {
		// Sample densely across the core, the transition ring, and the identity outside — this is the fold-over guard
		// the Gregory–Delbourgo transition exists to pass (a Hermite would dip below zero here for M > ~4).
		let prevIn = -1
		let prevOut = -Infinity
		for (let d = 0; d <= LENS.radius * 1.3; d += 0.25) {
			const out = mappedRadius(d)
			if (prevIn >= 0) {
				expect(d).toBeGreaterThan(prevIn)
				expect(out).toBeGreaterThan(prevOut)
			}
			prevIn = d
			prevOut = out
		}
	})

	// A strong magnification is where a polynomial transition folds over; the rational transition must still be monotone.
	it.each([1.5, 4, 6, 8])('stays strictly monotone at magnification %p', (magnification) => {
		const p: LensParams = { ...LENS, magnification }
		let prevOut = -Infinity
		for (let d = 0; d <= LENS.radius * 1.3; d += 0.25) {
			const out = mappedRadius(d, p)
			expect(out).toBeGreaterThan(prevOut)
			prevOut = out
		}
	})
})

describe('lensTransform — continuity at the joins', () => {
	const eps = 1e-5

	it('has no position jump across the core edge (d = CORE_FRACTION/M · radius)', () => {
		const a = coreInputRadius()
		const below = mappedRadius(a - eps)
		const above = mappedRadius(a + eps)
		expect(Math.abs(above - below)).toBeLessThan(1e-3)
	})

	it('has no position jump across the boundary (d = radius)', () => {
		const below = mappedRadius(LENS.radius - eps)
		const above = mappedRadius(LENS.radius + eps)
		expect(Math.abs(above - below)).toBeLessThan(1e-3)
	})

	it('has no slope kink at the core edge (C1: one-sided slopes ≈ magnification)', () => {
		const a = coreInputRadius()
		const slopeBelow = (mappedRadius(a) - mappedRadius(a - eps)) / eps
		const slopeAbove = (mappedRadius(a + eps) - mappedRadius(a)) / eps
		expect(slopeBelow).toBeCloseTo(LENS.magnification, 2)
		expect(slopeAbove).toBeCloseTo(LENS.magnification, 2)
	})

	it('has no slope kink at the boundary (C1: one-sided slopes ≈ 1, matching the identity outside)', () => {
		const b = LENS.radius
		const slopeBelow = (mappedRadius(b) - mappedRadius(b - eps)) / eps
		const slopeAbove = (mappedRadius(b + eps) - mappedRadius(b)) / eps
		expect(slopeBelow).toBeCloseTo(1, 2)
		expect(slopeAbove).toBeCloseTo(1, 2)
	})
})

describe('lensInverse — round-trips the forward transform', () => {
	// Points chosen to land in each region (core, transition ring, outside) and off-axis to exercise the angle too.
	const samples = [
		{ x: LENS.cx + 8, y: LENS.cy + 5 }, // core (d ≈ 9.4 < 20)
		{ x: LENS.cx - 10, y: LENS.cy + 12 }, // core, other quadrant (d ≈ 15.6 < 20)
		{ x: LENS.cx + 60, y: LENS.cy - 20 }, // transition ring (d ≈ 63 in (20,100))
		{ x: LENS.cx + 55, y: LENS.cy + 55 }, // transition ring, diagonal (d ≈ 78)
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

	// Round-trips must hold across the full magnification range, since the transition shape changes with M.
	it.each([1.5, 4, 6, 8])('round-trips across the ring at magnification %p', (magnification) => {
		const p: LensParams = { ...LENS, magnification }
		for (let d = 0; d <= LENS.radius * 1.2; d += 3) {
			const fwd = lensTransform(p.cx + d, p.cy, p)
			const back = lensInverse(fwd.x, fwd.y, p)
			expect(back.x).toBeCloseTo(p.cx + d, 5)
			expect(back.y).toBeCloseTo(p.cy, 5)
		}
	})

	it('leaves a point beyond the radius unchanged (identity outside, inverse)', () => {
		const pt = { x: LENS.cx + 500, y: LENS.cy - 300 }
		expect(lensInverse(pt.x, pt.y, LENS)).toEqual(pt)
	})

	it('pins the centre under the inverse', () => {
		expect(lensInverse(LENS.cx, LENS.cy, LENS)).toEqual({ x: LENS.cx, y: LENS.cy })
	})
})

describe('angle preservation — the output stays on the same ray from the centre', () => {
	// A spread of directions and distances across the core, the ring and the outside.
	const dirs = [
		{ dx: 1, dy: 0 },
		{ dx: 0, dy: 1 },
		{ dx: 3, dy: 4 },
		{ dx: -2, dy: 5 },
		{ dx: -1, dy: -1 },
	]
	const dists = [8, 15, 50, 90, 100, 260]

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
	const pt = { x: LENS.cx + 10, y: LENS.cy + 10 } // a point that WOULD be distorted by an active lens (d ≈ 14 < core)

	const degenerate: Array<[string, LensParams]> = [
		['radius = 0', { ...LENS, radius: 0 }],
		['radius < 0', { ...LENS, radius: -10 }],
		['magnification = 1 (no lens)', { ...LENS, magnification: 1 }],
		['magnification < 1', { ...LENS, magnification: 0.5 }],
	]

	it.each(degenerate)('%s → transform is identity', (_label, p) => {
		expect(lensTransform(pt.x, pt.y, p)).toEqual(pt)
	})

	it.each(degenerate)('%s → inverse is identity', (_label, p) => {
		expect(lensInverse(pt.x, pt.y, p)).toEqual(pt)
	})
})
