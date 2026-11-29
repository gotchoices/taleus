/**
 * A graphical fisheye lens — the pure radial maths, DOM-free and jest-tested.
 *
 * A fisheye lens is a magnifying glass the viewer holds over a dense patch of the drawn network: points inside
 * a round region are spread apart (magnified) so a crowded cluster becomes readable, points in a thin band just
 * OUTSIDE that region are squeezed back toward it to make room, and everything further out is left exactly where
 * it was. Because the squeeze band joins the magnified disc on one side and the untouched outside on the other
 * with no position jump (and no slope kink), a tally (edge) that crosses the lens boundary stays an unbroken
 * line. This is the classic Sarkar–Brown graphical fisheye distortion.
 *
 * It changes **displayed positions only** — never the graph layout, never the model. The function operates in
 * whatever space the caller feeds it (the renderer uses viewport pixels, where "a round lens at the mouse" is
 * well-defined), but the maths here is space-agnostic: it just takes numbers.
 *
 * ── Three radial regions (the output keeps the input's angle; only distance `d` from the centre is remapped) ──
 *   - **Inside** (`d ≤ radius`): magnified. The normalised radius `r = d / radius ∈ [0,1]` runs through the
 *     Sarkar–Brown curve {@link fisheye}, then scales back by `radius`. The curve fixes `r = 0` (centre stays
 *     put) and `r = 1` (lens boundary circle stays put) and pushes everything between them outward toward the
 *     rim — that outward spread is the magnification.
 *   - **Rim band** (`radius < d ≤ radius + rim`): compressed. A cubic blend {@link rimBlend} maps
 *     `[radius, radius+rim]` onto itself, meeting the inside at `d = radius` with the SAME value and the SAME
 *     slope, and reaching identity (`d' = d`, slope 1) at `d = radius + rim`. The band exists to absorb the
 *     slope difference between the compressed inner edge of the magnified disc and the untouched outside, so the
 *     join has neither a position jump nor a slope kink.
 *   - **Outside** (`d > radius + rim`): identity. `d' = d`.
 *
 * Because every region boundary is a fixed point (`0 ↦ 0`, `radius ↦ radius`, `radius+rim ↦ radius+rim`), the
 * three output intervals coincide with the three input intervals — so {@link lensInverse} classifies a display
 * point by distance exactly as the forward pass does, with no extra bookkeeping.
 *
 * **Continuity achieved: C1 at both boundaries** (no position jump AND no slope kink). The inside's slope at the
 * boundary is `1/magnification`, which is exactly {@link rimBlend}'s start slope; the rim's end slope is 1,
 * matching the outside.
 *
 * ── `magnification` ────────────────────────────────────────────────────────────────────────────────────────
 * The field is the peak enlargement factor at the very centre (`magnification = 2` ⇒ the centre appears twice as
 * large). The Sarkar–Brown "distortion factor" `d` used in some write-ups equals `magnification - 1`, so the
 * cited form `((d+1)·r)/(d·r+1)` becomes `(magnification·r)/((magnification-1)·r + 1)` here — identical curve,
 * stated so that `magnification = 1` is cleanly "no lens" (identity).
 */

/** Parameters of a fisheye lens, all in the SAME space the transform operates on (viewport px, in the renderer). */
export interface LensParams {
	/** Lens centre x. */
	cx: number
	/** Lens centre y. */
	cy: number
	/** Lens radius — the magnified region. */
	radius: number
	/** Width of the compression band OUTSIDE `radius`. May be 0 (no band; the join is then only C0). */
	rim: number
	/** Peak enlargement at the centre; `> 1`. Exactly `1` means "no lens". */
	magnification: number
}

/** Bisection steps for inverting the rim cubic — 60 halvings of `[0,1]` reach well below double precision. */
const BISECTION_STEPS = 60

/**
 * The Sarkar–Brown normalised fisheye curve: `r ∈ [0,1] → [0,1]`, fixing `0 ↦ 0` and `1 ↦ 1`, with slope
 * `magnification` at `r = 0` (the peak enlargement) tapering to `1/magnification` at `r = 1`. Monotone for
 * `magnification > 1`, and `g(r) ≥ r` throughout (every interior point moves outward — the magnification).
 */
function fisheye(r: number, magnification: number): number {
	return (magnification * r) / ((magnification - 1) * r + 1)
}

/** The exact inverse of {@link fisheye}: given `R ∈ [0,1]`, the `r` with `fisheye(r) = R`. */
function fisheyeInverse(R: number, magnification: number): number {
	return R / (magnification - (magnification - 1) * R)
}

/**
 * The rim band's normalised blend `u(t)`, `t ∈ [0,1] → [0,1]`: a cubic Hermite fixing `u(0) = 0`, `u(1) = 1`,
 * with `u'(0) = s0` (to meet the magnified disc's boundary slope) and `u'(1) = 1` (to meet the identity
 * outside). Strictly increasing for `s0 ∈ (0,1)` — `u'(t) = s0 + (1-s0)·t·(4-3t) ≥ s0 > 0` on `[0,1]` — so the
 * band never folds over.
 */
function rimBlend(t: number, s0: number): number {
	return s0 * (t ** 3 - 2 * t ** 2 + t) + (-(t ** 3) + 2 * t ** 2)
}

/**
 * The inverse of {@link rimBlend} by bisection (the cubic is monotone, so the root in `[0,1]` is unique).
 *
 * NOTE: bisection costs ~60 `rimBlend` evaluations per call. That is negligible for hit-testing (one call per
 * pointer interaction). If this ever runs per frame, replace it with a Newton step or the closed-form cubic root.
 */
function rimBlendInverse(U: number, s0: number): number {
	if (U <= 0) return 0
	if (U >= 1) return 1
	let lo = 0
	let hi = 1
	for (let i = 0; i < BISECTION_STEPS; i++) {
		const mid = (lo + hi) / 2
		if (rimBlend(mid, s0) < U) {
			lo = mid
		} else {
			hi = mid
		}
	}
	return (lo + hi) / 2
}

/** True when the parameters describe a real lens; degenerate params (see the guards) make the maths identity. */
function isActive(p: LensParams): boolean {
	return p.radius > 0 && p.rim >= 0 && p.magnification > 1
}

/** Forward radial profile: input distance `d` from the centre → distorted distance `d'`. Assumes `isActive`. */
function forwardRadius(d: number, p: LensParams): number {
	if (d <= p.radius) return p.radius * fisheye(d / p.radius, p.magnification)
	if (d <= p.radius + p.rim) {
		const s0 = 1 / p.magnification // the inside curve's slope at the boundary (fisheye'(1))
		return p.radius + p.rim * rimBlend((d - p.radius) / p.rim, s0)
	}
	return d
}

/** Inverse radial profile: distorted distance `d'` → the original distance `d`. Exact inverse of {@link forwardRadius}. */
function inverseRadius(dp: number, p: LensParams): number {
	if (dp <= p.radius) return p.radius * fisheyeInverse(dp / p.radius, p.magnification)
	if (dp <= p.radius + p.rim) {
		const s0 = 1 / p.magnification
		return p.radius + p.rim * rimBlendInverse((dp - p.radius) / p.rim, s0)
	}
	return dp
}

/**
 * Remap a point by replacing its distance from the lens centre with `radial(distance)` while keeping its angle.
 * Degenerate params or the exact centre return the point unchanged (the two guards named in the module doc).
 */
function remap(x: number, y: number, p: LensParams, radial: (d: number, p: LensParams) => number): { x: number; y: number } {
	if (!isActive(p)) return { x, y }
	const dx = x - p.cx
	const dy = y - p.cy
	const d = Math.hypot(dx, dy)
	if (d === 0) return { x: p.cx, y: p.cy } // avoid 0/0 on the angle; the centre is a fixed point
	const scale = radial(d, p) / d
	return { x: p.cx + dx * scale, y: p.cy + dy * scale }
}

/**
 * Remap a point radially around the lens centre: magnified inside `radius`, compressed in the rim band, identity
 * beyond `radius + rim`. Continuous (C1) across both boundaries — no jump, no fold-over.
 */
export function lensTransform(x: number, y: number, p: LensParams): { x: number; y: number } {
	return remap(x, y, p, forwardRadius)
}

/** The exact inverse of {@link lensTransform}, for hit-testing a cursor/display point back to an undistorted position. */
export function lensInverse(x: number, y: number, p: LensParams): { x: number; y: number } {
	return remap(x, y, p, inverseRadius)
}
