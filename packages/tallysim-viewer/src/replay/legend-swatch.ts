/**
 * The **pure** colour-resolution half of the legend swatch — "what colour(s)/spec does this legend row paint",
 * with **no element creation** so it is unit-testable in the Node jest environment (`legend-swatch.test.ts`).
 * {@link controls.ts}'s `legendSwatch` is the thin DOM applier that turns a {@link SwatchStyle} into a `<span>`
 * (adding each class and glyph); this module decides the colours.
 *
 * The drift risk this split exists to pin: the legend resolves a colour from a {@link LegendRow} (plain data)
 * while the graph painter resolves from an overlay — two call paths that must agree on what each colour *means*.
 * So this module reads the **same** sources the painter reads, rather than re-encoding the conventions by hand:
 *   - the hop→ramp-index mapping is `core/hops.ts`'s {@link hopRampIndex} (exactly what `replay/paint.ts`'s
 *     `applyHopFill` uses) — this module only parses the `hop-N` / `hop-6plus` variant *string* into a hop number;
 *   - the ring draw-specs and badge colour fields are the shared {@link RING_SPECS} / {@link BADGE_FIELDS} in
 *     `graph/mark-style.ts` (the one constant the render tier's marks read too), so ring/badge drift is
 *     structurally impossible — not merely tested.
 * The payment-state and tally-colour fills mirror `paint.ts`'s `consensusNodeStyle` / `consensusEdgeStyle` and
 * the pruned loop; `legend-swatch.test.ts` pins those against the palette fields the painter emits.
 */

import type { LegendRow } from '../core/legend.js'
import type { Palette } from '../app/theme.js'
import { hopRampIndex } from '../core/hops.js'
import { BADGE_FIELDS, RING_SPECS } from '../graph/mark-style.js'
import type { NodeBadge, NodeRing } from './paint.js'

/** What one legend swatch resolves to — the colour(s)/spec, no DOM. The DOM builder in `controls.ts` applies it. */
export type SwatchStyle =
	| { kind: 'fill'; background: string } // entity-fill, tally-colour, tally-thickness
	| { kind: 'arrow'; color: string } // tally-arrow (glyph foreground)
	| { kind: 'size'; dotColor: string } // entity-size (two neutral dots)
	| { kind: 'ring'; style: 'solid' | 'double' | 'dashed'; widthPx: number; borderColor: string } // entity-ring
	| { kind: 'badge'; glyph: string; background: string; color: string } // entity-badge

/** Resolve a legend row's swatch colour(s)/spec from the palette — the pure half of `controls.ts`'s `legendSwatch`. */
export function swatchStyle(row: LegendRow, palette: Palette): SwatchStyle {
	switch (row.channel) {
		case 'entity-fill': {
			return { kind: 'fill', background: fillColour(row.variant, palette) }
		}
		case 'tally-colour': {
			return { kind: 'fill', background: tallyColour(row.variant, palette) }
		}
		case 'tally-thickness': {
			return { kind: 'fill', background: palette.tallyResting }
		}
		case 'tally-arrow': {
			return { kind: 'arrow', color: palette.tallyResting }
		}
		case 'entity-size': {
			return { kind: 'size', dotColor: palette.node }
		}
		case 'entity-ring': {
			return ringStyle(row.variant, palette)
		}
		case 'entity-badge': {
			return badgeStyle(row.variant, palette)
		}
	}
}

/**
 * entity-fill colour: a payment state, the neutral fallback, or the hop ramp. The hop case parses the
 * `hop-1`..`hop-5` / `hop-6plus` variant string into a hop *number*, then goes through {@link hopRampIndex} — the
 * SAME mapping `paint.ts`'s `applyHopFill` uses (`hop-N` → `hopScale[N-1]`, `hop-6plus` → the last step). A
 * `profile-*` / `balance-*` / other unknown variant resolves to `palette.node` (the neutral fallback).
 */
function fillColour(variant: string | undefined, palette: Palette): string {
	switch (variant) {
		case 'promised': {
			return palette.promised
		}
		case 'committed': {
			return palette.committed
		}
		case 'voided': {
			return palette.voidFlash
		}
		case 'unreached':
		case undefined: {
			return palette.node
		}
		default: {
			const hop = hopVariantNumber(variant)
			return hop === undefined ? palette.node : palette.hopScale[hopRampIndex(hop, palette.hopScale.length)]
		}
	}
}

/**
 * Parse a `hop-1`..`hop-5` / `hop-6plus` variant into its **hop number** (payer-distance; `hop-6plus` → 6), or
 * `undefined` for any other variant. The clamp/offset to a ramp index is {@link hopRampIndex}'s job, not this
 * parser's. The regex stays `^hop-([1-5])$` so a literal `hop-6`/`hop-7` (never a real legend variant — the ramp
 * only emits `hop-1`..`hop-5`, `hop-6plus`) falls through to the neutral fallback rather than being mis-parsed.
 */
function hopVariantNumber(variant: string): number | undefined {
	if (variant === 'hop-6plus') {
		return 6
	}
	const match = /^hop-([1-5])$/.exec(variant)
	return match === null ? undefined : Number(match[1])
}

/**
 * tally-colour: every state ux.md's "Tally colours during a payment" names, resolving to the SAME palette fields
 * `paint.ts` emits — `rejected` → the pruned fade (`paint.ts`'s pruned loop), `promised`/`committed`/`voided` →
 * the consensus triad. The live panel only ever emits `rejected`; the rest are rows only the Help overlay passes.
 */
function tallyColour(variant: string | undefined, palette: Palette): string {
	switch (variant) {
		case 'searched': {
			return palette.hopScale[0]
		}
		case 'selected': {
			return palette.found
		}
		case 'promised': {
			return palette.promised
		}
		case 'committed': {
			return palette.committed
		}
		case 'voided': {
			return palette.voidFlash
		}
		case 'rejected':
		default: {
			return palette.pruned
		}
	}
}

/**
 * entity-ring: the ring's border style/width/colour, looked up in the shared {@link RING_SPECS} (keyed by
 * {@link NodeRing}). An unknown or `undefined` variant falls back to the `payer` spec, exactly as the old
 * `buildRingSwatch` did. Because this reads the same constant the render tier's `applyRingBorder` reads, the
 * swatch and the drawn ring can never disagree.
 */
function ringStyle(variant: string | undefined, palette: Palette): Extract<SwatchStyle, { kind: 'ring' }> {
	const spec = (variant !== undefined ? RING_SPECS[variant as NodeRing] : undefined) ?? RING_SPECS.payer
	return { kind: 'ring', style: spec.style, widthPx: spec.widthPx, borderColor: palette[spec.field] }
}

/**
 * entity-badge: the glyph (the variant verbatim, or `''` when absent), its chip background (the palette field the
 * shared {@link BADGE_FIELDS} maps the glyph to, else `palette.node` for an unknown glyph), and the surface ink
 * the glyph text rides. Reads the same constant the render tier's `buildBadgeChips` reads.
 */
function badgeStyle(variant: string | undefined, palette: Palette): Extract<SwatchStyle, { kind: 'badge' }> {
	const field = variant !== undefined ? BADGE_FIELDS[variant as NodeBadge] : undefined
	return {
		kind: 'badge',
		glyph: variant ?? '',
		background: field !== undefined ? palette[field] : palette.node,
		color: palette.surface,
	}
}
