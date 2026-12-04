/**
 * The **read-only state read-out** behind `window.__tsv` — the always-present global an automated visual check
 * (or a jest test) reads to learn what colour each tally and entity is in **right now**, without inspecting the
 * WebGL canvas (canvas items are not DOM, so they cannot be located by selector). This module is the **pure**
 * half: {@link buildTsvReadoutBody} turns the exact {@link ReplayOverlay} the renderer drew this frame — plus the
 * live palette, the cursor, the payer/recipient, the pinned selection, the Focus mode and the legend rows — into
 * a plain, serialisable {@link TsvReadoutBody}. `replay/controls.ts` stashes the drawn overlay + legend rows and
 * calls this on demand (`ReplayControls.snapshot()`); `app/shell.ts` wraps the body with `version`/`mode` and
 * installs the `window.__tsv` getter once at mount. See `docs/design.md` § Test hooks.
 *
 * ── Read back, never re-paint (the load-bearing decision) ────────────────────────────────────────────
 * `colourClass` is the semantic class the paint tier chose, recovered from the SAME overlay the renderer drew —
 * NOT a second, parallel paint. The shared {@link colourClass} reverse-maps an overlay colour against the live
 * {@link Palette}, so there is one source of truth for "which colour means what". Two consequences follow from
 * reading the overlay rather than re-deriving:
 *   - the Focus/Filter dim fold already recolours hidden-but-dimmed items to `palette.dimmed`, so `dimmed` is
 *     recovered for free — no second pass is needed;
 *   - an item the renderer would recede in **isolate mode** carries no colour of its own (the overlay keys only
 *     the isolated route and sets {@link ReplayOverlay.dim}); its class is read off the dim colour
 *     (`colourClass(overlay.dim.edge/node, palette)` → `dimmed`). An absent key with no `overlay.dim` → `untouched`.
 *
 * `hop` on a tally is derivable from its class (`hop-1`→1 … `hop-5`→5, `hop-6plus`→6), omitted otherwise. `reason`
 * is the overlay edge's `note` with any leading `rejected: ` stripped (that note carries the prune reason — see
 * `paint.ts`'s pruned loop; a `faulted` edge note passes through as-is). `ring`/`badges` come straight off the
 * node style. `hidden` is set when the Focus/Filter hide fold dropped the item from the canvas (Focus=Path /
 * Neighbourhood, or an active Filter): `colourClass` is then the colour the item *would* carry, not one drawn —
 * a reader honours `hidden` to tell "off-screen" from the `dimmed` recede (which *is* drawn, just faded).
 */

import { entityName } from 'tallysim'
import { edgeKeyForTally } from '../graph/model.js'
import { colourClass, type ColourClass } from './colour-class.js'
import type { ReplayOverlay } from './paint.js'
import type { Palette } from '../app/theme.js'
import type { FocusMode } from '../core/focus.js'
import type { LegendRow } from '../core/legend.js'

export type { ColourClass } from './colour-class.js'

/** The `window.__tsv.version` — bump this if {@link TsvReadout}'s shape ever changes. */
export const TSV_VERSION = 1

/** Which tier is on screen: `'none'` before a trace is loaded, `'replay'` for a loaded trace, `'live'` for a build run. */
export type TsvMode = 'replay' | 'live' | 'none'

/** The Focus mode as a stable string (mirrors `shell.ts`'s `selectValueForMode`: `neighbourhood{hops}` → `nb-${hops}`). */
export type TsvFocus = 'off' | 'payment' | 'path' | 'nb-1' | 'nb-2' | 'nb-3'

/** The one pinned inspector selection, or `null` when nothing is pinned. */
export type TsvSelected = { kind: 'entity'; entity: number } | { kind: 'tally'; tally: number } | null

/** One legend row on screen now — a {@link LegendRow} with its DOM-only `key` dropped. */
export interface TsvLegendRow {
	channel: string
	variant?: string
	label: string
}

/** One tally's current read-out: its index, its semantic colour class, and (derived) its hop / prune reason. */
export interface TsvTally {
	index: number
	colourClass: ColourClass
	/** The hop a `hop-*` class names (`hop-1`→1 … `hop-6plus`→6); omitted for a non-hop class. */
	hop?: number
	/** The edge's hover note (a pruned tally's reason, `rejected: ` stripped; a `faulted` note as-is); omitted when none. */
	reason?: string
	/** `true` when the Focus/Filter hide fold dropped this tally from the canvas — `colourClass` is then the colour it
	 *  *would* carry, not one drawn on screen. Omitted (not `false`) when the tally is drawn. */
	hidden?: boolean
}

/** One entity's current read-out: its id, its semantic colour class, and its role ring / vote badges. */
export interface TsvEntity {
	id: number
	colourClass: ColourClass
	/** The node's single role ring (`payer`/`recipient`/`voter`/`fault`/`offline`/`slow`); omitted when none. */
	ring?: string
	/** The node's vote/status badges (`C`/`V`/`!`/`↓`); omitted when none. */
	badges?: string[]
	/** `true` when the Focus/Filter hide fold dropped this entity from the canvas — `colourClass` is then the colour it
	 *  *would* carry, not one drawn on screen. Omitted (not `false`) when the entity is drawn. */
	hidden?: boolean
}

/** The read-out **body**: everything except the `version`/`mode` the shell adds (what {@link buildTsvReadoutBody} returns). */
export interface TsvReadoutBody {
	/** The selected session's cursor: events at or before the head, total events, and the head time. */
	cursor: { index: number; total: number; time: number }
	/** `query.from` of the selected session, or `null`. */
	payer: number | null
	/** `query.to` of the selected session, or `null`. */
	recipient: number | null
	/** The one pinned inspector selection, or `null`. */
	selected: TsvSelected
	/** The large-network Focus mode on screen now. */
	focus: TsvFocus
	/** The live legend rows on screen now. */
	legendRows: TsvLegendRow[]
	/** Every tally in the network (index `0 .. tallyCount-1`). */
	tallies: TsvTally[]
	/** Every entity in the network (id `0 .. entityCount-1`). */
	entities: TsvEntity[]
}

/** The full `window.__tsv` object: the {@link TsvReadoutBody} plus the `version`/`mode` the shell supplies. */
export interface TsvReadout extends TsvReadoutBody {
	version: number
	mode: TsvMode
}

/** The `'none'` body (before any trace is loaded): empty arrays, nulls, the cursor zeroed. */
export const EMPTY_TSV_BODY: TsvReadoutBody = {
	cursor: { index: 0, total: 0, time: 0 },
	payer: null,
	recipient: null,
	selected: null,
	focus: 'off',
	legendRows: [],
	tallies: [],
	entities: [],
}

/** Everything {@link buildTsvReadoutBody} reads — the stashed overlay + legend rows and the live cursor/role reads. */
export interface TsvReadoutInput {
	/** The exact overlay the renderer drew this frame (read back, never re-painted). */
	overlay: ReplayOverlay
	/** The live palette the overlay colours resolve against. */
	palette: Palette
	entityCount: number
	tallyCount: number
	cursor: { index: number; total: number; time: number }
	payer: number | null
	recipient: number | null
	selected: TsvSelected
	focus: FocusMode
	legendRows: readonly LegendRow[]
}

/** Map a {@link FocusMode} to its read-out string (mirrors `shell.ts`'s `selectValueForMode`). */
function focusToString(focus: FocusMode): TsvFocus {
	switch (focus.kind) {
		case 'payment': {
			return 'payment'
		}
		case 'path': {
			return 'path'
		}
		case 'neighbourhood': {
			return `nb-${focus.hops}`
		}
		default: {
			return 'off'
		}
	}
}

/**
 * Classify one overlay colour, honouring isolate mode: a keyed colour maps directly; an un-keyed item reads the
 * dim colour's class when `overlay.dim` is set (isolate recede), else `untouched`.
 */
function classOf(color: string | undefined, dim: string | undefined, palette: Palette): ColourClass {
	if (color !== undefined) {
		return colourClass(color, palette)
	}
	if (dim !== undefined) {
		return colourClass(dim, palette)
	}
	return 'untouched'
}

/** The hop a `hop-*` class names (`hop-1`→1 … `hop-6plus`→6), or `undefined` for any other class. */
function hopOfClass(cls: ColourClass): number | undefined {
	switch (cls) {
		case 'hop-1': {
			return 1
		}
		case 'hop-2': {
			return 2
		}
		case 'hop-3': {
			return 3
		}
		case 'hop-4': {
			return 4
		}
		case 'hop-5': {
			return 5
		}
		case 'hop-6plus': {
			return 6
		}
		default: {
			return undefined
		}
	}
}

/** The prune reason an edge note carries: a `rejected: X` note yields `X`; any other note (e.g. `faulted`) passes through. */
function reasonOf(note: string | undefined): string | undefined {
	if (note === undefined) {
		return undefined
	}
	const prefix = 'rejected: '
	return note.startsWith(prefix) ? note.slice(prefix.length) : note
}

/** One tally's read-out entry, from its overlay edge style. */
function tallyReadout(index: number, overlay: ReplayOverlay, palette: Palette): TsvTally {
	const style = overlay.edges.get(edgeKeyForTally(index))
	const cls = classOf(style?.color, overlay.dim?.edge, palette)
	const entry: TsvTally = { index, colourClass: cls }
	const hop = hopOfClass(cls)
	if (hop !== undefined) {
		entry.hop = hop
	}
	const reason = reasonOf(style?.note)
	if (reason !== undefined) {
		entry.reason = reason
	}
	if (style?.hidden === true) {
		entry.hidden = true
	}
	return entry
}

/** One entity's read-out entry, from its overlay node style. */
function entityReadout(id: number, overlay: ReplayOverlay, palette: Palette): TsvEntity {
	const style = overlay.nodes.get(entityName(id))
	const entry: TsvEntity = { id, colourClass: classOf(style?.color, overlay.dim?.node, palette) }
	if (style?.ring !== undefined) {
		entry.ring = style.ring
	}
	if (style?.badges !== undefined && style.badges.length > 0) {
		entry.badges = [...style.badges]
	}
	if (style?.hidden === true) {
		entry.hidden = true
	}
	return entry
}

/**
 * Build the read-out **body** from the stashed overlay + live reads. Iterates every entity id `0..entityCount-1`
 * and every tally `0..tallyCount-1`, looks each up in `overlay.nodes`/`overlay.edges`, and classifies via the
 * shared {@link colourClass}. Cheap — O(entities + tallies) — so the controller builds it only on access.
 */
export function buildTsvReadoutBody(input: TsvReadoutInput): TsvReadoutBody {
	const tallies: TsvTally[] = []
	for (let index = 0; index < input.tallyCount; index++) {
		tallies.push(tallyReadout(index, input.overlay, input.palette))
	}
	const entities: TsvEntity[] = []
	for (let id = 0; id < input.entityCount; id++) {
		entities.push(entityReadout(id, input.overlay, input.palette))
	}
	const legendRows: TsvLegendRow[] = input.legendRows.map((row) => {
		const out: TsvLegendRow = { channel: row.channel, label: row.label }
		if (row.variant !== undefined) {
			out.variant = row.variant
		}
		return out
	})
	return {
		cursor: input.cursor,
		payer: input.payer,
		recipient: input.recipient,
		selected: input.selected,
		focus: focusToString(input.focus),
		legendRows,
		tallies,
		entities,
	}
}
