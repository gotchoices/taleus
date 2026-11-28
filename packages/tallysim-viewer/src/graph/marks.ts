/**
 * The **role-ring / vote-badge overlay**: a thin DOM layer, positioned over sigma's WebGL canvas, that draws a
 * ring around (and small glyph chips beside) each *marked* node. sigma 4's default node program draws a filled
 * dot — it has **no stroke, dash, or glyph** — so a role **ring** or a letter **badge cannot be produced by
 * recolouring a node in a reducer**. Of the three ways to add one (a DOM/HTML overlay, a custom WebGL node
 * program, or a `@sigma/node-border`-style dependency), this module takes the **DOM overlay**: no new
 * dependency, no shader work, and only the handful of nodes a payment actually marks (payer, recipient, voters,
 * faults) ever get an element, which bounds the cost.
 *
 * ── How a mark lands exactly on its node ───────────────────────────────────────────────────────────
 *   - `sigma.getNodeDisplayData(key)` returns the node's **post-reducer** display data (`x`/`y` in framed-graph
 *     coords, plus `size`) — so the mark reflects the node's *current* size, including any overlay / picked /
 *     hover / consensus boost, for free.
 *   - `sigma.framedGraphToViewport(displayData)` converts those framed-graph coords to viewport pixels relative
 *     to the container — the same call sigma's own label-placement loop uses, which is what makes a mark sit
 *     exactly where sigma drew the node.
 *   - `sigma.scaleSize(displayData.size)` is the node's on-screen pixel radius (tracks zoom); the ring diameter
 *     is `2 * (radius + {@link RING_GAP_PX})`, centred on the node by CSS `translate(-50%, -50%)`.
 *   - A mark reposition runs on every `afterRender` (camera move / zoom / `refresh()`), so the layer follows the
 *     graph. A mark is hidden when its node's `scaleSize(size)` falls below `labelRenderedSizeThreshold` — the
 *     *exact* per-node test sigma uses to decide whether a label renders — so marks appear/degrade in lock-step
 *     with labels; it is also culled when it sits off the viewport (± {@link OFFSCREEN_MARGIN_PX}).
 *
 * ── No replay meaning here ──────────────────────────────────────────────────────────────────────────
 * This module imports only the plain overlay types ({@link ReplayOverlay} / {@link NodeRing} / {@link NodeBadge})
 * and a {@link Palette}, and does nothing but map a ring/badge **name** → a palette colour → DOM. It does not
 * know what "payer" or "void" *mean* — `replay/paint.ts` decides the marks; this draws them. Because `paint.ts`
 * emits no `ring`/`badges` in isolate mode (its `isolateOverlay` sets only `color`/`size`), marks vanish for
 * free while a route is isolated.
 *
 * Browser-only (it touches `document`): its gate is `vite build` plus the manual interactivity check, not jest.
 */

import type Sigma from 'sigma'
import { entityId } from 'tallysim'
import type { TallyEdgeAttributes, TallyGraph, TallyNodeAttributes } from './model.js'
import type { Palette } from '../app/theme.js'
import { isImportantNode, type ImportantNodeSets } from '../core/lod.js'
import type { NodeBadge, NodeRing, ReplayOverlay } from '../replay/paint.js'

/** The handle {@link createMarkLayer} returns: push overlay data, re-theme, and tear down. */
export interface MarkLayer {
	/** Reconcile the DOM marks to this overlay's rings/badges (or clear them all with `undefined`), then reposition. */
	setOverlay(overlay: ReplayOverlay | undefined): void
	/** Re-resolve every live mark's ring/badge colours from the new palette (no reposition — geometry is unchanged). */
	setPalette(palette: Palette): void
	/** Set the destroyed flag and remove the layer div (the caller kills sigma, which drops the `afterRender` listener). */
	destroy(): void
}

/** The palette colour fields a ring can resolve to — a subset of {@link Palette}'s string fields (never the arrays). */
type RingColorField = 'roleRing' | 'voidFlash' | 'sleeping' | 'late'
/** The palette colour fields a badge chip's background can resolve to. */
type BadgeColorField = 'committed' | 'voidFlash' | 'equivocator' | 'pulled'

/** How one ring draws: which palette colour, its border width, and its border style. */
interface RingSpec {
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
const RING_SPECS: Record<NodeRing, RingSpec> = {
	payer: { field: 'roleRing', widthPx: 3, style: 'solid' },
	recipient: { field: 'roleRing', widthPx: 3, style: 'double' },
	voter: { field: 'roleRing', widthPx: 2, style: 'dashed' },
	fault: { field: 'voidFlash', widthPx: 2, style: 'solid' },
	offline: { field: 'sleeping', widthPx: 2, style: 'solid' },
	slow: { field: 'late', widthPx: 2, style: 'solid' },
}

/** Each badge glyph's chip-background palette field (the glyph text rides `palette.surface` so it reads on the chip). */
const BADGE_FIELDS: Record<NodeBadge, BadgeColorField> = {
	C: 'committed',
	V: 'voidFlash',
	'!': 'equivocator',
	'↓': 'pulled',
}

/** Gap (px) between the node's drawn radius and the ring's inner edge, so the ring frames the fill without touching it. */
const RING_GAP_PX = 3
/** How far (px) outside the viewport a mark may sit before it is hidden — a margin so a mark half on-screen still shows. */
const OFFSCREEN_MARGIN_PX = 40

/** One node's live DOM mark: its ring div, the optional badge row, and the overlay data it was last built from. */
interface LiveMark {
	el: HTMLDivElement
	badgesEl?: HTMLDivElement
	ring?: NodeRing
	badges: readonly NodeBadge[]
}

/** Resolve and apply a ring's inline border (width / style / colour by its spec), or clear it for a badges-only mark. */
function applyRingBorder(el: HTMLDivElement, ring: NodeRing | undefined, palette: Palette): void {
	if (ring === undefined) {
		el.style.border = 'none'
		return
	}
	const spec = RING_SPECS[ring]
	el.style.borderWidth = `${spec.widthPx}px`
	el.style.borderStyle = spec.style
	el.style.borderColor = palette[spec.field]
}

/** Rebuild a mark's badge chips from its badge list, each coloured by the palette (background = badge colour, text = surface). */
function buildBadgeChips(badgesEl: HTMLDivElement, badges: readonly NodeBadge[], palette: Palette): void {
	badgesEl.textContent = ''
	for (const badge of badges) {
		const chip = document.createElement('div')
		chip.className = 'tsv-mark-badge'
		chip.textContent = badge
		chip.style.background = palette[BADGE_FIELDS[badge]]
		chip.style.color = palette.surface
		badgesEl.append(chip)
	}
}

/**
 * Mount a {@link MarkLayer} over `container`, drawing the role-ring / vote-badge marks `sigma` cannot draw
 * itself. `graph` is used once — to skip a marked key with no node (a malformed overlay) — and `palette`
 * seeds the mark colours (swapped later via {@link MarkLayer.setPalette}).
 */
export function createMarkLayer(
	container: HTMLElement,
	sigma: Sigma<TallyNodeAttributes, TallyEdgeAttributes>,
	graph: TallyGraph,
	palette: Palette,
): MarkLayer {
	const layer = document.createElement('div')
	layer.className = 'tsv-mark-layer'
	container.append(layer)

	const marks = new Map<string, LiveMark>()
	let current = palette
	let destroyed = false
	// The level-of-detail "important nodes" set the overlay carries (ux.md § Large networks item 4): a payment-
	// relevant node (payer / recipient / voter / on the path / pinned) keeps its ring at any zoom, even when the
	// label-size gate would otherwise hide it. Refreshed on every `setOverlay`.
	let important: ImportantNodeSets | undefined

	/** Create (or restyle) the live mark for `key` from its ring + badges. Geometry is left to {@link reposition}. */
	function upsertMark(key: string, ring: NodeRing | undefined, badges: readonly NodeBadge[]): void {
		let mark = marks.get(key)
		if (mark === undefined) {
			const el = document.createElement('div')
			el.className = 'tsv-mark'
			layer.append(el)
			mark = { el, ring, badges }
			marks.set(key, mark)
		} else {
			mark.ring = ring
			mark.badges = badges
		}
		applyRingBorder(mark.el, ring, current)
		if (badges.length > 0) {
			if (mark.badgesEl === undefined) {
				const badgesEl = document.createElement('div')
				badgesEl.className = 'tsv-mark-badges'
				mark.el.append(badgesEl)
				mark.badgesEl = badgesEl
			}
			buildBadgeChips(mark.badgesEl, badges, current)
		} else if (mark.badgesEl !== undefined) {
			mark.badgesEl.remove()
			mark.badgesEl = undefined
		}
	}

	/** Position every live mark over its node, hiding any below the label threshold or off the viewport. */
	function reposition(): void {
		if (destroyed) {
			return
		}
		// NOTE: this runs per `afterRender` (every camera move) over every live mark. Marks are usually a handful
		// (payer/recipient/voters/faults), but `offline`/`slow` rings cover the *whole* sleeping/late conditioned
		// sets, which a heavily-conditioned scenario could make large. If that ever shows up as jank, gate the
		// per-mark work (e.g. skip marks whose node did not move, or cap off-viewport culling earlier).
		const threshold = sigma.getSetting('labelRenderedSizeThreshold')
		const { width, height } = sigma.getDimensions()
		for (const [key, mark] of marks) {
			const data = sigma.getNodeDisplayData(key)
			if (data === undefined) {
				mark.el.style.display = 'none'
				continue
			}
			const radius = sigma.scaleSize(data.size)
			// Lock-step with sigma's own label gating (hidden label ⇒ hidden mark) — EXCEPT for an important node,
			// whose ring persists at any zoom so a payer/recipient/voter is never lost in a zoomed-out crowd (its
			// label is force-shown in `render.ts` for the same reason). Off-viewport culling still applies to all.
			const exempt = important !== undefined && isImportantNode(entityId(key), important)
			if (radius < threshold && !exempt) {
				mark.el.style.display = 'none'
				continue
			}
			const viewport = sigma.framedGraphToViewport(data)
			if (
				viewport.x < -OFFSCREEN_MARGIN_PX ||
				viewport.y < -OFFSCREEN_MARGIN_PX ||
				viewport.x > width + OFFSCREEN_MARGIN_PX ||
				viewport.y > height + OFFSCREEN_MARGIN_PX
			) {
				mark.el.style.display = 'none'
				continue
			}
			const diameter = 2 * (radius + RING_GAP_PX)
			mark.el.style.display = 'block'
			mark.el.style.left = `${viewport.x}px`
			mark.el.style.top = `${viewport.y}px`
			mark.el.style.width = `${diameter}px`
			mark.el.style.height = `${diameter}px`
		}
	}

	/** Reconcile the live marks to `overlay` (create/update/remove, keyed by node key), then reposition once. */
	function setOverlay(overlay: ReplayOverlay | undefined): void {
		if (destroyed) {
			return
		}
		important = overlay?.important
		const wanted = new Map<string, { ring?: NodeRing; badges: readonly NodeBadge[] }>()
		if (overlay !== undefined) {
			for (const [key, style] of overlay.nodes) {
				const ring = style.ring
				const badges = style.badges ?? []
				// A node is "marked" iff it has a ring or at least one badge; skip a marked key with no node (a
				// malformed overlay) — the one genuine use of `graph` here.
				if ((ring !== undefined || badges.length > 0) && graph.hasNode(key)) {
					wanted.set(key, { ring, badges })
				}
			}
		}
		for (const [key, mark] of marks) {
			if (!wanted.has(key)) {
				mark.el.remove()
				marks.delete(key)
			}
		}
		for (const [key, want] of wanted) {
			upsertMark(key, want.ring, want.badges)
		}
		reposition()
	}

	/** Re-resolve every live mark's ring/badge colours from `next` and restyle (geometry unchanged — no reposition). */
	function setPalette(next: Palette): void {
		current = next
		for (const mark of marks.values()) {
			applyRingBorder(mark.el, mark.ring, next)
			if (mark.badgesEl !== undefined) {
				buildBadgeChips(mark.badgesEl, mark.badges, next)
			}
		}
	}

	/** Set the destroyed flag (guards any stray `afterRender`) and remove the layer div and all its marks with it. */
	function destroy(): void {
		destroyed = true
		layer.remove()
	}

	sigma.on('afterRender', reposition)

	return { setOverlay, setPalette, destroy }
}
