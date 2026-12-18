/**
 * The drift guard for the legend swatch. The legend resolves a swatch colour from a {@link LegendRow} (plain
 * data); `replay/paint.ts` resolves the drawn mark's colour from an overlay — two separate call paths that must
 * agree on what each colour *means*. This file pins `swatchStyle` to the **same** palette fields / mapping the
 * painter uses for the same meaning, so a hue retuned in `paint.ts` / `theme.ts` / `graph/mark-style.ts` without
 * also touching the legend is caught here rather than slipping out as a silently-wrong swatch.
 *
 * Every assertion runs against **both** themes (a hue retuned in only one must still be caught). It imports the
 * shared sources the painter reads — `hopRampIndex` (re-exported by `paint.ts`, originally `core/hops.ts`) and
 * the `RING_SPECS` / `BADGE_FIELDS` in `graph/mark-style.ts` — so the pins document the contract (ring/badge
 * drift is already structurally impossible because both tiers read that one constant).
 *
 * Pure — Node env, no DOM: the element-building half (`controls.ts`'s `legendSwatch`) stays gated by `vite
 * build` + the manual check and is exercised indirectly by the jsdom `controls.test.ts`.
 */

import { swatchStyle } from './legend-swatch.js'
import { hopRampIndex } from './paint.js'
import type { NodeBadge, NodeRing } from './paint.js'
import { BADGE_FIELDS, RING_SPECS } from '../graph/mark-style.js'
import { darkPalette, lightPalette, type Palette } from '../app/theme.js'
import type { LegendChannel, LegendRow } from '../core/legend.js'

/** Both themes, so the pin holds in each (a hue retuned in only one surface is still caught). */
const PALETTES: readonly Palette[] = [lightPalette, darkPalette]

/** The six role-ring variants (payer/recipient/voter are live; fault/offline/slow are Help-only rows). */
const RINGS: readonly NodeRing[] = ['payer', 'recipient', 'voter', 'fault', 'offline', 'slow']
/** The four vote-badge glyphs. */
const BADGES: readonly NodeBadge[] = ['C', 'V', '!', '↓']

/** A legend row carrying only the channel + variant the resolver reads (label/key never affect the colour). */
function rowFor(channel: LegendChannel, variant?: string): LegendRow {
	return { key: variant ?? channel, label: '', channel, variant }
}

for (const palette of PALETTES) {
	describe(`swatchStyle (${palette.name} theme)`, () => {
		describe('entity-fill — hop ramp', () => {
			it('maps hop-1..hop-5 through the same hopRampIndex paint.ts uses', () => {
				for (const n of [1, 2, 3, 4, 5]) {
					expect(swatchStyle(rowFor('entity-fill', `hop-${n}`), palette)).toEqual({
						kind: 'fill',
						background: palette.hopScale[hopRampIndex(n, palette.hopScale.length)],
					})
				}
			})

			it('clamps hop-6plus to the last ramp step', () => {
				expect(swatchStyle(rowFor('entity-fill', 'hop-6plus'), palette)).toEqual({
					kind: 'fill',
					background: palette.hopScale[palette.hopScale.length - 1],
				})
			})

			it('resolves unreached and a variant-less fill to the neutral node colour', () => {
				expect(swatchStyle(rowFor('entity-fill', 'unreached'), palette)).toEqual({ kind: 'fill', background: palette.node })
				expect(swatchStyle(rowFor('entity-fill', undefined), palette)).toEqual({ kind: 'fill', background: palette.node })
			})

			it('falls back to neutral for a profile-*/balance-*/hop-6 (non-variant) fill', () => {
				// The ramp only ever emits hop-1..hop-5 and hop-6plus, so a literal `hop-6`/`hop-7` is NOT a variant and
				// must hit the neutral fallback (the regex stays `^hop-([1-5])$`), exactly like profile-*/balance-*.
				for (const variant of ['profile-merchant', 'balance-owes', 'hop-6', 'hop-7', 'nonsense']) {
					expect(swatchStyle(rowFor('entity-fill', variant), palette)).toEqual({ kind: 'fill', background: palette.node })
				}
			})
		})

		describe('entity-fill — payment state', () => {
			it('emits the exact consensus-triad fields paint.ts does', () => {
				expect(swatchStyle(rowFor('entity-fill', 'promised'), palette)).toEqual({ kind: 'fill', background: palette.promised })
				expect(swatchStyle(rowFor('entity-fill', 'committed'), palette)).toEqual({ kind: 'fill', background: palette.committed })
				expect(swatchStyle(rowFor('entity-fill', 'voided'), palette)).toEqual({ kind: 'fill', background: palette.voidFlash })
			})
		})

		describe('tally-colour', () => {
			it('resolves every state to the field paint.ts uses for the same meaning', () => {
				expect(swatchStyle(rowFor('tally-colour', 'searched'), palette)).toEqual({ kind: 'fill', background: palette.hopScale[0] })
				expect(swatchStyle(rowFor('tally-colour', 'selected'), palette)).toEqual({ kind: 'fill', background: palette.found })
				expect(swatchStyle(rowFor('tally-colour', 'promised'), palette)).toEqual({ kind: 'fill', background: palette.promised })
				expect(swatchStyle(rowFor('tally-colour', 'committed'), palette)).toEqual({ kind: 'fill', background: palette.committed })
				expect(swatchStyle(rowFor('tally-colour', 'voided'), palette)).toEqual({ kind: 'fill', background: palette.voidFlash })
				// rejected is the only state the live panel emits — the pruned fade paint.ts's pruned loop uses.
				expect(swatchStyle(rowFor('tally-colour', 'rejected'), palette)).toEqual({ kind: 'fill', background: palette.pruned })
			})

			it('defaults an unknown tally-colour variant to the pruned fade', () => {
				expect(swatchStyle(rowFor('tally-colour', 'bogus'), palette)).toEqual({ kind: 'fill', background: palette.pruned })
			})
		})

		describe('entity-ring — role rings', () => {
			it('resolves each variant to the shared RING_SPECS style/width/field', () => {
				for (const ring of RINGS) {
					const spec = RING_SPECS[ring]
					expect(swatchStyle(rowFor('entity-ring', ring), palette)).toEqual({
						kind: 'ring',
						style: spec.style,
						widthPx: spec.widthPx,
						borderColor: palette[spec.field],
					})
				}
			})

			it('falls back to the payer spec for an unknown or absent ring variant', () => {
				const payer = {
					kind: 'ring' as const,
					style: RING_SPECS.payer.style,
					widthPx: RING_SPECS.payer.widthPx,
					borderColor: palette[RING_SPECS.payer.field],
				}
				expect(swatchStyle(rowFor('entity-ring', 'bogus'), palette)).toEqual(payer)
				expect(swatchStyle(rowFor('entity-ring', undefined), palette)).toEqual(payer)
			})
		})

		describe('entity-badge', () => {
			it('resolves each glyph to the shared BADGE_FIELDS colour and keeps the glyph verbatim', () => {
				for (const badge of BADGES) {
					expect(swatchStyle(rowFor('entity-badge', badge), palette)).toEqual({
						kind: 'badge',
						glyph: badge,
						background: palette[BADGE_FIELDS[badge]],
						color: palette.surface,
					})
				}
			})

			it('resolves an unknown badge to the neutral node background, keeping the glyph; absent → empty glyph', () => {
				expect(swatchStyle(rowFor('entity-badge', 'Z'), palette)).toEqual({
					kind: 'badge',
					glyph: 'Z',
					background: palette.node,
					color: palette.surface,
				})
				expect(swatchStyle(rowFor('entity-badge', undefined), palette)).toEqual({
					kind: 'badge',
					glyph: '',
					background: palette.node,
					color: palette.surface,
				})
			})
		})

		describe('structural channels', () => {
			it('resolves thickness/arrow/size to their palette fields and kinds', () => {
				expect(swatchStyle(rowFor('tally-thickness'), palette)).toEqual({ kind: 'fill', background: palette.tallyResting })
				expect(swatchStyle(rowFor('tally-arrow'), palette)).toEqual({ kind: 'arrow', color: palette.tallyResting })
				expect(swatchStyle(rowFor('entity-size'), palette)).toEqual({ kind: 'size', dotColor: palette.node })
			})
		})
	})
}
