/**
 * Adjacent-neighbour contrast gate for the hop ramp (finding 2: neighbouring hop colours looked too alike).
 *
 * The hop ramp (`Palette.hopScale`) colours a lit entity by its hop distance from the payer. On the graph, two
 * nodes at *different* hops can sit side by side, so a reader tells them apart by the gap between their fill
 * colours — "contrast measured between neighbours, not only against the background". The previous ramp was
 * validated only as an **ordinal** ramp (monotone lightness, adjacent ΔL ≥ 0.06); that check passes a ramp whose
 * neighbours share a hue and differ only slightly in lightness, which is exactly why the amber/yellow end looked
 * uniform. This test replaces that with a full adjacent-pair ΔE gate that counts lightness, chroma AND hue.
 *
 * ── Metric & thresholds (from the data-viz method; see the `dataviz` skill, `references/color-formula.md`) ──
 * ΔE here is Euclidean distance in OKLab ×100 — the same measure the data-viz palette validator uses for its
 * "CVD separation" check (check 4). We hold every *adjacent* pair of the ramp to two minima drawn from that check:
 *
 *   - **Normal (unsimulated) vision ≥ {@link NORMAL_MIN}** — the data-viz CVD *target* (8.0), used here as the
 *     full-colour-vision "comfortably tell-apart" floor for the ramp's neighbours.
 *   - **Colour-blind vision ≥ {@link CVD_MIN}** — min over protanopia & deuteranopia (Machado-Oliveira-Fernandes
 *     2009, severity 1.0), the data-viz CVD *floor* (6.0). The 6–8 band is legal because the hop ramp ships
 *     secondary encoding: its legend key (`core/legend.ts` `hop-1`..`hop-6plus`) and monotone-lightness ordering.
 *
 * Why not the categorical normal-vision floor (15) or the all-pairs CVD gate: those gate *identity* palettes
 * where any two of eight marks may be neighbours. This is an ordinal/sequential 6-step ramp read via gradient +
 * legend; a reader distinguishes a step from its immediate neighbours. A worst-adjacent normal-vision ΔE of 15 is
 * also physically unreachable for a 6-step ramp whose light end must still clear 2:1 on white (measured ceiling
 * ≈ 11–12). The re-picked ramps clear both minima with margin: worst adjacent pair is normal/min-CVD
 * **11.5 / 7.0** (light) and **14.6 / 7.5** (dark) — up from the old ramps' 9.9 / 7.0 and 9.9 / 8.3.
 *
 * The helper below is a self-contained port of the OKLab + Machado maths from the data-viz validator
 * (`scripts/validate_palette.js`); it has no production dependency, so core ships no dead palette-maths.
 */

import { lightPalette, darkPalette } from './theme.js'

/** Data-viz CVD *target* (OKLab ΔE ×100), applied here to unsimulated vision. */
const NORMAL_MIN = 8.0
/** Data-viz CVD *floor* (OKLab ΔE ×100), applied here to the protan/deutan minimum. */
const CVD_MIN = 6.0

// ── OKLab + Machado CVD maths (ported verbatim from the dataviz validator) ──────────────────────────────────
type RGB = [number, number, number]
type Lab = [number, number, number]

const s2lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

function hexToLinear(hex: string): RGB {
	const h = hex.replace(/^#/, '')
	return [0, 2, 4].map((i) => s2lin(parseInt(h.slice(i, i + 2), 16) / 255)) as RGB
}

function linearToOklab([r, g, b]: RGB): Lab {
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}

/** Machado, Oliveira & Fernandes (2009) CVD transforms at severity 1.0 (linear RGB). */
const MACHADO: Record<'protan' | 'deutan', number[][]> = {
	protan: [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998],
	],
	deutan: [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881],
	],
}

function simulate([r, g, b]: RGB, kind: 'protan' | 'deutan'): RGB {
	const m = MACHADO[kind]
	const clamp = (c: number): number => Math.max(0, Math.min(1, c))
	return [
		clamp(m[0][0] * r + m[0][1] * g + m[0][2] * b),
		clamp(m[1][0] * r + m[1][1] * g + m[1][2] * b),
		clamp(m[2][0] * r + m[2][1] * g + m[2][2] * b),
	]
}

/** Euclidean OKLab distance ×100 between two hexes. `kind` omitted → unsimulated (normal) vision. */
function deltaE(hexA: string, hexB: string, kind?: 'protan' | 'deutan'): number {
	const a = linearToOklab(kind ? simulate(hexToLinear(hexA), kind) : hexToLinear(hexA))
	const b = linearToOklab(kind ? simulate(hexToLinear(hexB), kind) : hexToLinear(hexB))
	return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** The OKLab lightness (L) of a hex — for the ordinality (monotone-lightness) check. */
const lightness = (hex: string): number => linearToOklab(hexToLinear(hex))[0]

/** Every adjacent pair of a ramp, as `[a, b]`. */
function adjacentPairs(ramp: readonly string[]): [string, string][] {
	return ramp.slice(1).map((b, i) => [ramp[i], b])
}

describe('hop ramp — adjacent-neighbour contrast (finding 2)', () => {
	for (const { palette } of [{ palette: lightPalette }, { palette: darkPalette }]) {
		describe(`${palette.name} theme`, () => {
			const ramp = palette.hopScale

			test('has exactly 6 steps (the legend and paint index by position)', () => {
				expect(ramp).toHaveLength(6)
			})

			test('every adjacent pair clears the normal-vision ΔE floor (data-viz CVD target)', () => {
				for (const [a, b] of adjacentPairs(ramp)) {
					expect(deltaE(a, b)).toBeGreaterThanOrEqual(NORMAL_MIN)
				}
			})

			test('every adjacent pair clears the colour-blind ΔE floor (min of protanopia & deuteranopia)', () => {
				for (const [a, b] of adjacentPairs(ramp)) {
					const worstCvd = Math.min(deltaE(a, b, 'protan'), deltaE(a, b, 'deutan'))
					expect(worstCvd).toBeGreaterThanOrEqual(CVD_MIN)
				}
			})

			test('lightness increases monotonically (ordinality: the reader still reads distance in the gradient)', () => {
				const ls = ramp.map(lightness)
				for (let i = 1; i < ls.length; i++) {
					expect(ls[i]).toBeGreaterThan(ls[i - 1])
				}
			})
		})
	}

	test('the helper reproduces a known data-viz validator figure (old light amber↔orange ≈ 9.9 normal)', () => {
		// Sanity-check the ported ΔE maths against a value the dataviz validator reported for the OLD ramp
		// (worst-adjacent normal pair #e3a51c↔#e37d2c = 9.9), so a maths regression in this file is caught.
		expect(deltaE('#e3a51c', '#e37d2c')).toBeCloseTo(9.9, 0)
	})
})
