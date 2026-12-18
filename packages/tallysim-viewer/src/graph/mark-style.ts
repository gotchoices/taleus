/**
 * The **single source of truth** for how a role **ring** and a vote **badge** draw: which palette colour field
 * each resolves to, and (for a ring) its border style and width. A **pure** module — no `sigma`, no `document`;
 * it imports only the {@link NodeRing} / {@link NodeBadge} name types from `replay/paint.ts` (the same type-only
 * edge `graph/marks.ts` already has).
 *
 * Two readers share these constants, so they can never disagree on a ring's style/width/field or a badge's field:
 *   - the render tier (`graph/marks.ts`'s `applyRingBorder` / `buildBadgeChips`) draws the mark over a node;
 *   - the legend tier (`replay/legend-swatch.ts`'s `swatchStyle`) resolves the matching swatch for the legend
 *     panel and the Help overlay.
 * Before this module existed, the legend re-declared its own copies of both maps, and nothing checked the two
 * copies still agreed — a retuned ring/badge colour could silently leave the legend swatch wrong. Reading one
 * constant makes that drift structurally impossible.
 *
 * This module must stay out of `core/` — `core` must not import `replay`, and these specs are keyed by
 * `NodeRing` / `NodeBadge`, which live in `replay/paint.ts`.
 */

import type { NodeBadge, NodeRing } from '../replay/paint.js'

/** The palette colour fields a ring can resolve to — a subset of the {@link import('../app/theme.js').Palette} string fields (never the arrays). */
export type RingColorField = 'roleRing' | 'voidFlash' | 'sleeping' | 'late'
/** The palette colour fields a badge chip's background can resolve to. */
export type BadgeColorField = 'committed' | 'voidFlash' | 'equivocator' | 'pulled'

/** How one ring draws: which palette colour, its border width, and its border style. */
export interface RingSpec {
	field: RingColorField
	widthPx: number
	style: 'solid' | 'double' | 'dashed'
}

/**
 * The per-ring draw spec. The three `roleRing` rings (payer / recipient / voter) share one ink and are told
 * apart by **shape** (solid / double / dashed), per `theme.ts`'s note — `double` needs ≥3px to render its two
 * lines, which the thick (3px) width satisfies. Every ring is outline-only (transparent centre), so the node
 * fill shows through — which is also what gives `offline` its "hollow centre".
 */
export const RING_SPECS: Record<NodeRing, RingSpec> = {
	payer: { field: 'roleRing', widthPx: 3, style: 'solid' },
	recipient: { field: 'roleRing', widthPx: 3, style: 'double' },
	voter: { field: 'roleRing', widthPx: 2, style: 'dashed' },
	fault: { field: 'voidFlash', widthPx: 2, style: 'solid' },
	offline: { field: 'sleeping', widthPx: 2, style: 'solid' },
	slow: { field: 'late', widthPx: 2, style: 'solid' },
}

/** Each badge glyph's chip-background palette field (the glyph text rides `palette.surface` so it reads on the chip). */
export const BADGE_FIELDS: Record<NodeBadge, BadgeColorField> = {
	C: 'committed',
	V: 'voidFlash',
	'!': 'equivocator',
	'↓': 'pulled',
}
