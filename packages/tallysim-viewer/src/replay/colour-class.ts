/**
 * The **reverse** of the paint tier's colour choice: given a resolved overlay colour (what `paint.ts` put on a
 * node/edge this frame) and the live {@link Palette}, name the **semantic class** the paint tier chose. It is the
 * one source of truth both the composed-picture test (`paint-samples.test.ts`) and the `window.__tsv` read-out
 * builder (`tsv-readout.ts`) read, so there is never a second, parallel definition of "which colour means what".
 *
 * The map is palette-driven (no hard-coded hex), the exact inverse of the choices in `app/theme.ts` +
 * `replay/paint.ts`:
 *
 *   | overlay colour        | class          |
 *   |-----------------------|----------------|
 *   | `palette.hopScale[i]` | `hop-(i+1)`, clamped to `hop-6plus` at `i ≥ 5` |
 *   | `palette.pruned`      | `rejected`     |
 *   | `palette.found`       | `selected-path`|
 *   | `palette.promised`    | `promised`     |
 *   | `palette.committed`   | `committed`    |
 *   | `palette.voidFlash`   | `voided`       |
 *   | `palette.dimmed`      | `dimmed`       |
 *   | anything else / none  | `untouched`    |
 *
 * NOTE (tripwire): this reverse map assumes the palette's semantic colours (`hopScale[*]`, `pruned`, `found`,
 * `promised`, `committed`, `voidFlash`, `dimmed`) are pairwise-distinct hues — which they are by design in
 * `app/theme.ts` (each role was chosen to separate from the others). If a future palette ever makes two of them
 * equal, the class for that shared colour becomes ambiguous (the first branch below wins), and the fix is to
 * attach an explicit `colourClass?: string` to the overlay styles at each paint site in `paint.ts` and read that
 * instead of reverse-mapping. Do not pre-build that; this note is where a future reader meets the constraint.
 */

import type { Palette } from '../app/theme.js'

/** The semantic class a painted node/edge colour falls into — the inverse of the paint tier's palette choice. */
export type ColourClass =
	| 'hop-1'
	| 'hop-2'
	| 'hop-3'
	| 'hop-4'
	| 'hop-5'
	| 'hop-6plus'
	| 'rejected'
	| 'selected-path'
	| 'promised'
	| 'committed'
	| 'voided'
	| 'dimmed'
	| 'untouched'

/**
 * Classify one resolved overlay colour into its {@link ColourClass}, against the live palette. `undefined` (an
 * un-keyed, resting item) and any colour the palette does not use read as `untouched`. The hop ramp is matched
 * first (`hopScale[i]` → `hop-(i+1)`, clamping the last step to `hop-6plus`); then the single-role colours.
 */
export function colourClass(color: string | undefined, palette: Palette): ColourClass {
	if (color === undefined) {
		return 'untouched'
	}
	const hopStep = palette.hopScale.indexOf(color)
	if (hopStep !== -1) {
		return hopStep >= 5 ? 'hop-6plus' : (`hop-${hopStep + 1}` as ColourClass)
	}
	if (color === palette.pruned) {
		return 'rejected'
	}
	if (color === palette.found) {
		return 'selected-path'
	}
	if (color === palette.promised) {
		return 'promised'
	}
	if (color === palette.committed) {
		return 'committed'
	}
	if (color === palette.voidFlash) {
		return 'voided'
	}
	if (color === palette.dimmed) {
		return 'dimmed'
	}
	return 'untouched'
}
