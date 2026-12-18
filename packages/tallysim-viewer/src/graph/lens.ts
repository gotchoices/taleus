/**
 * A graphical magnifying loupe — the pure radial maths, DOM-free and jest-tested.
 *
 * The lens is a round magnifier the viewer holds over a dense patch of the drawn network to read a crowded
 * cluster: points inside a round region of radius `R` are pushed outward (magnified) so the cluster becomes
 * readable, and everything at or beyond `R` is left exactly where it was. The whole distortion lives INSIDE `R`
 * — there is no external compression band — so a tally (edge) that crosses the lens boundary stays an unbroken
 * line, because the profile reaches the boundary with both the SAME position (`R ↦ R`) and the SAME slope (1) as
 * the untouched outside.
 *
 * It changes **displayed positions only** — never the graph layout, never the model. The function operates in
 * whatever space the caller feeds it (the renderer uses viewport pixels, where "a round lens at the mouse" is
 * well-defined), but the maths here is space-agnostic: it just takes numbers.
 *
 * ── The radial profile (output keeps the input's angle; only distance `d` from the centre is remapped) ─────────
 * Work in normalised radius `r = d / R`. A fixed shape constant {@link CORE_FRACTION} = the fraction of the lens
 * OUTPUT radius the uniformly-magnified core fills; with `M` = {@link LensParams.magnification} and `a =
 * CORE_FRACTION / M` (the core's INPUT radius fraction, so `M·a = CORE_FRACTION` always), the profile `g(r)` is:
 *   - **Core** (`r ≤ a`): `g(r) = M·r`. A genuine, uniform magnification — every point in the core is scaled from
 *     the centre by exactly `M`. The core maps `[0, a] → [0, CORE_FRACTION]`.
 *   - **Transition ring** (`a < r ≤ 1`): a {@link https://doi.org/10.1016/0021-9045(85)90026-5 Gregory–Delbourgo}
 *     monotone rational cubic from `(a, CORE_FRACTION)` to `(1, 1)`, with slope `M` at `r = a` (C1 with the core)
 *     and slope `1` at `r = 1` (C1 with the untouched outside). See {@link transition}. The ring always maps
 *     `[a, 1] → [CORE_FRACTION, 1]`, so it repays the core's "borrowed" space as compression — the inherent cost
 *     of any bounded loupe that pins its edge.
 *   - **Outside** (`r ≥ 1`): identity, `g(r) = r`.
 *
 * ── Why this curve, and NOT the old one ────────────────────────────────────────────────────────────────────────
 * This replaced the classic **Sarkar–Brown fisheye** (`(M·r)/((M-1)·r + 1)`, boundary-pinned with an external rim
 * band). The root cause it fixes: Sarkar–Brown is a *redistribution*, not a zoom — it pins the boundary and spreads
 * the inside toward that fixed rim, so the net magnification across the disc is ~zero (the centre spreads but past a
 * small inner radius everything COMPRESSES), and cranking `M` makes it worse. The feedback was that it "does not
 * magnify in a meaningful way". The uniform core here IS a real local zoom. **Do not restore Sarkar–Brown.**
 *
 * A **cubic Hermite** transition (the shape originally proposed as the replacement) also does not work: forced to
 * slope `M` at the core edge and slope `1` at `R`, pinned, its secant sits far below both end-slopes, so it dips
 * below zero in the middle (fold-over) for `M > ~4` — provably, for any core fraction. **Do not use a polynomial
 * Hermite here either.** The Gregory–Delbourgo rational cubic avoids this: it has no forced polynomial oscillation,
 * and its shape parameter `s = 1 + (d0 + d1)/Δ` is exactly the Delbourgo–Gregory monotonicity condition (for
 * positive end-derivatives and positive secant). Verified numerically monotone with positive margin, pinned to the
 * boundary, and C1 at both joins across the whole `M ∈ [1.5, 200]` range the loupe allows (verified in `lens.test.ts`).
 *
 * ── `magnification` ────────────────────────────────────────────────────────────────────────────────────────────
 * The field is the (now literal, uniform) zoom factor of the core: `magnification = 4` ⇒ the core disc is a real
 * 4× local zoom. `magnification = 1` is cleanly "no lens" (identity).
 */

/**
 * The fraction of the lens OUTPUT radius the uniformly-magnified core fills (the core maps `[0, a]` to
 * `[0, CORE_FRACTION]` of the output, where `a = CORE_FRACTION / magnification`). The outer `1 - CORE_FRACTION` of
 * the radius is the transition ring, which compresses to pay for the core's magnification.
 *
 * NOTE: this is the one tuning knob for the ring's harshness. A bounded loupe that pins its edge MUST repay the
 * magnified core's "borrowed" space as compression somewhere inside `R`; a larger CORE_FRACTION means a bigger
 * magnified core but a narrower, harder-compressed ring (local scale dips to ~0.13 at M=4, ~0.06 at M=8 at 0.6).
 * Lower it for a gentler ring at the cost of a smaller magnified core. 0.6 was the author's starting choice.
 */
export const CORE_FRACTION = 0.6

/** Parameters of a magnifying lens, all in the SAME space the transform operates on (viewport px, in the renderer). */
export interface LensParams {
	/** Lens centre x. */
	cx: number
	/** Lens centre y. */
	cy: number
	/** Lens radius — the whole distortion lives inside this; at and beyond it, identity. */
	radius: number
	/** Core zoom factor; `> 1`. Exactly `1` means "no lens". The inner core is a literal, uniform `magnification`× zoom. */
	magnification: number
}

/** Bisection steps for inverting the (strictly monotone) profile — 60 halvings of `[0,1]` reach well below double precision. */
const BISECTION_STEPS = 60

/**
 * The transition ring's normalised profile on `r ∈ [a, 1] → [CORE_FRACTION, 1]`: a Gregory–Delbourgo monotone
 * rational cubic pinned to `(a, CORE_FRACTION)` and `(1, 1)` with slope `magnification` at `r = a` (C1 with the
 * core) and slope `1` at `r = 1` (C1 with the identity outside). Strictly increasing for `magnification > 1`.
 *
 * Derivation of the θ-space derivatives: with `θ = (r - a)/(1 - a)`, `dr = (1 - a)·dθ`, so a target slope `dg/dr`
 * becomes a θ-space derivative `dg/dr · (1 - a)`. Hence `dth0 = M·(1 - a)` (slope M at the core edge) and
 * `dth1 = 1·(1 - a)` (slope 1 at the boundary).
 */
function transition(r: number, a: number, magnification: number): number {
	const theta = (r - a) / (1 - a)
	const u = 1 - theta
	const f0 = magnification * a // === CORE_FRACTION
	const f1 = 1
	const dth0 = magnification * (1 - a)
	const dth1 = 1 - a
	const delta = f1 - f0 // secant over the unit θ interval; > 0 since f0 = CORE_FRACTION < 1
	const s = 1 + (dth0 + dth1) / delta // Delbourgo–Gregory monotonicity shape parameter
	const n = f0 * u ** 3 + (s * f0 + dth0) * u ** 2 * theta + (s * f1 - dth1) * u * theta ** 2 + f1 * theta ** 3
	const d = u ** 3 + s * u ** 2 * theta + s * u * theta ** 2 + theta ** 3
	return n / d
}

/**
 * The normalised radial profile `g(r) = d'/R` for `r = d/R ≥ 0`: a uniform `magnification`× core on `[0, a]`, the
 * Gregory–Delbourgo monotone {@link transition} on `[a, 1]`, and identity for `r ≥ 1`. Strictly increasing on
 * `[0, 1]` (verified monotone with margin for `magnification ∈ [1.5, 200]`), so it is invertible by bisection.
 */
function profile(r: number, a: number, magnification: number): number {
	if (r <= a) return magnification * r
	if (r >= 1) return r
	return transition(r, a, magnification)
}

/**
 * The inverse of the normalised {@link profile}: given `R' = d'/R`, the `r` with `profile(r) = R'`. Closed form for
 * the core and the identity outside; bisection over the strictly-monotone transition between them (the same pattern
 * the forward profile's monotonicity guarantees a unique root for).
 *
 * NOTE: bisection costs ~60 `transition` evaluations per call inside the ring. Negligible for hit-testing (one call
 * per pointer interaction). If this ever runs per frame, replace it with a Newton step from the forward profile.
 */
function profileInverse(rp: number, a: number, magnification: number): number {
	if (rp <= magnification * a) return rp / magnification // core: g(r) = M·r (also covers rp ≤ 0)
	if (rp >= 1) return rp // identity outside
	let lo = a
	let hi = 1
	for (let i = 0; i < BISECTION_STEPS; i++) {
		const mid = (lo + hi) / 2
		if (transition(mid, a, magnification) < rp) {
			lo = mid
		} else {
			hi = mid
		}
	}
	return (lo + hi) / 2
}

/** True when the parameters describe a real lens; degenerate params (see the guards) make the maths identity. */
function isActive(p: LensParams): boolean {
	return p.radius > 0 && p.magnification > 1
}

/**
 * Forward radial profile: input distance `d` from the centre → distorted distance `d'`. Assumes `isActive`. At and
 * beyond `radius` it returns `d` **exactly** (not `radius · (d/radius)`, which can drift by an ULP) — so an outside
 * node's display position is bit-for-bit its layout position, which is what `render.ts`'s `applyLens` identity
 * short-circuit relies on, and the boundary is pinned exactly.
 */
function forwardRadius(d: number, p: LensParams): number {
	if (d >= p.radius) return d
	const a = CORE_FRACTION / p.magnification
	return p.radius * profile(d / p.radius, a, p.magnification)
}

/** Inverse radial profile: distorted distance `d'` → the original distance `d`. Exact inverse of {@link forwardRadius}. */
function inverseRadius(dp: number, p: LensParams): number {
	if (dp >= p.radius) return dp
	const a = CORE_FRACTION / p.magnification
	return p.radius * profileInverse(dp / p.radius, a, p.magnification)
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
 * Remap a point radially around the lens centre: a uniform `magnification`× zoom inside the core, a monotone
 * compressing transition ring out to `radius`, identity at and beyond `radius`. Continuous (C1) across the core
 * edge and the boundary — no jump, no fold-over.
 */
export function lensTransform(x: number, y: number, p: LensParams): { x: number; y: number } {
	return remap(x, y, p, forwardRadius)
}

/** The exact inverse of {@link lensTransform}, for hit-testing a cursor/display point back to an undistorted position. */
export function lensInverse(x: number, y: number, p: LensParams): { x: number; y: number } {
	return remap(x, y, p, inverseRadius)
}

/** A node as {@link entityUnderCursor} needs it: its id and its UNDISTORTED viewport position (before the lens). */
export interface LensPickNode {
	/** The node's key/id (what the caller wants back). */
	id: string
	/** Undistorted viewport x (the layout position mapped to viewport px, NOT the lensed display position). */
	x: number
	/** Undistorted viewport y. */
	y: number
}

/**
 * The entity under a display/cursor point seen THROUGH the lens: inverse-map the point to its undistorted position
 * ({@link lensInverse}) and return the id of the nearest node to it by plain Euclidean viewport distance, or
 * `undefined` when the nearest is farther than `maxDist`. Pure, DOM-free.
 *
 * When `cursor` is the lens centre this reduces to "the nearest node to the centre" — exactly the entity drawn
 * under the ring, because the centre is the transform's fixed point and the radial map preserves the ordering of
 * distances, so the node nearest the centre on screen is the node nearest it undistorted. The distances are measured
 * in the SAME undistorted viewport space the `nodes` are given in, so `maxDist` is an undistorted-space gate (the
 * renderer translates an on-screen tolerance into it — see `render.ts` `pickAt`).
 */
export function entityUnderCursor(
	cursor: { x: number; y: number },
	params: LensParams,
	nodes: readonly LensPickNode[],
	maxDist: number,
): string | undefined {
	const u = lensInverse(cursor.x, cursor.y, params)
	let bestId: string | undefined
	let bestDist = Infinity
	for (const node of nodes) {
		const d = Math.hypot(node.x - u.x, node.y - u.y)
		if (d < bestDist) {
			bestDist = d
			bestId = node.id
		}
	}
	return bestDist <= maxDist ? bestId : undefined
}

/**
 * Fine-aiming mode: advance the lens centre by the pointer delta scaled by `1/magnification`, so the magnified
 * content drifts under the aiming point at roughly normal pointer speed and the user can settle on one entity at a
 * high zoom (a one-pixel mouse move would otherwise re-sample the content by a full layout pixel — drawn as
 * `magnification` screen pixels — and overshoot). Pure.
 */
export function fineLensCentre(
	prevCentre: { x: number; y: number },
	pointerDelta: { x: number; y: number },
	magnification: number,
): { x: number; y: number } {
	return {
		x: prevCentre.x + pointerDelta.x / magnification,
		y: prevCentre.y + pointerDelta.y / magnification,
	}
}
