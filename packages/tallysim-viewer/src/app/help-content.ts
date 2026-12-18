/**
 * Static content for the Help overlay (`shell.ts`'s `helpBody`): the full keyboard/mouse control table, and the
 * **complete** legend — every channel and variant the viewer can draw, always listed. This is the opposite of
 * the live legend panel (`replay/controls.ts` + `core/legend.ts`'s {@link deriveLegend}), which lists only the
 * rows live for the session currently being studied and changes as playback moves. Help has no session to read,
 * so its row set is hand-built here rather than derived, and every swatch is drawn with the shared
 * {@link legendSwatch} helper (`replay/controls.ts`) so a Help row and the matching live-panel row (when one
 * exists) look identical.
 *
 * Pure DOM builder, no playback state: {@link buildHelpContent} is called fresh each time the shell wants the
 * overlay's content current for a palette (`shell.ts`'s `applyTheme` rebuilds it on every theme switch, including
 * at mount, so it is always ready before Help is first opened and stays correct if the theme changes while open).
 */

import { legendSwatch } from '../replay/controls.js'
import type { LegendRow } from '../core/legend.js'
import type { Palette } from './theme.js'

/**
 * ux.md § View controls — the full `[action, mouse, key]` table Help reproduces. Mouse pan/zoom come from sigma;
 * the keys are bound page-wide in the shell (`app/shell.ts`'s window `keydown` listener, guarded by text-field
 * focus) — Help only documents them. An empty string means that column has no binding for the row.
 */
const CONTROL_ROWS: readonly (readonly [action: string, mouse: string, key: string])[] = [
	['move', 'drag background', 'arrow keys'],
	['zoom', 'wheel or pinch', '+ / -'],
	['fit whole network', '', 'F'],
	['fit to the current payment', '', 'P'],
	['rotate', '', '[ / ]'],
	['reset (fit, unrotated)', '', '0'],
	['find an entity', '', '/'],
	['magnifying lens', 'hold Shift or click Lens', ''],
	['— wheel magnifies, Alt + wheel resizes', '', ''],
	['— hold Ctrl to aim finely and click one entity', '', ''],
	['clear selection or focus', 'click background', 'Esc'],
	['play or pause', '', 'Space'],
	['step forward, back', '', '. / ,'],
	['help', '', '?'],
]

/** Build one legend row (the `key` defaults to the variant, or the channel for a variant-less row). */
function row(label: string, channel: LegendRow['channel'], variant?: string): LegendRow {
	return { key: variant ?? channel, label, channel, variant }
}

/** The hop-ramp + "not reached" entity-fill rows (same labels/variants as the live panel's `hopFillRows`). */
function hopFillRows(): LegendRow[] {
	return [
		row('1 hop from payer', 'entity-fill', 'hop-1'),
		row('2 hops from payer', 'entity-fill', 'hop-2'),
		row('3 hops from payer', 'entity-fill', 'hop-3'),
		row('4 hops from payer', 'entity-fill', 'hop-4'),
		row('5 hops from payer', 'entity-fill', 'hop-5'),
		row('6+ hops from payer', 'entity-fill', 'hop-6plus'),
		row('not reached', 'entity-fill', 'unreached'),
	]
}

/** The payment-state entity-fill rows (same labels/variants as the live panel's `paymentStateFillRows`). */
function paymentStateFillRows(): LegendRow[] {
	return [
		row('promised', 'entity-fill', 'promised'),
		row('committed', 'entity-fill', 'committed'),
		row('voided', 'entity-fill', 'voided'),
	]
}

/** The six role-ring rows: the three the live path draws (payer/recipient/voter) plus fault/offline/slow (`graph/mark-style.ts`'s `RING_SPECS`). */
function ringRows(): LegendRow[] {
	return [
		row('payer', 'entity-ring', 'payer'),
		row('recipient', 'entity-ring', 'recipient'),
		row('voter', 'entity-ring', 'voter'),
		row('bad actor / injected fault', 'entity-ring', 'fault'),
		row('offline (never answers)', 'entity-ring', 'offline'),
		row('slow (answers late)', 'entity-ring', 'slow'),
	]
}

/** The four vote-badge rows (`graph/mark-style.ts`'s `BADGE_FIELDS`), same labels as the live panel's badge rows. */
function badgeRows(): LegendRow[] {
	return [
		row('voted commit', 'entity-badge', 'C'),
		row('voted void', 'entity-badge', 'V'),
		row('signed both ways', 'entity-badge', '!'),
		row('recovered by pull', 'entity-badge', '↓'),
	]
}

/** The tally-colour rows for every state a payment's tally passes through (ux.md § Legend, "Tally colours during a payment"). */
function tallyColourRows(): LegendRow[] {
	return [
		row('searched (hop ramp)', 'tally-colour', 'searched'),
		row('rejected', 'tally-colour', 'rejected'),
		row('selected path', 'tally-colour', 'selected'),
		row('promised', 'tally-colour', 'promised'),
		row('committed', 'tally-colour', 'committed'),
		row('voided', 'tally-colour', 'voided'),
	]
}

/** A muted one-line aside under a legend group (a deferred channel, or a clarifying note). */
function note(text: string): HTMLParagraphElement {
	const p = document.createElement('p')
	p.className = 'tsv-help-note'
	p.textContent = text
	return p
}

/** A sub-heading inside a legend group ("Colour by — hops from payer", "Ring (role)", …). */
function subhead(text: string): HTMLParagraphElement {
	const p = document.createElement('p')
	p.className = 'tsv-help-legend-subhead'
	p.textContent = text
	return p
}

/** One legend row, drawn with the shared {@link legendSwatch} so it matches the live panel's rows exactly. */
function legendRowEl(entry: LegendRow, palette: Palette): HTMLElement {
	const item = document.createElement('div')
	item.className = 'tsv-help-legend-row'
	const label = document.createElement('span')
	label.className = 'tsv-help-legend-label'
	label.textContent = entry.label
	item.append(legendSwatch(entry, palette), label)
	return item
}

/** A list of legend rows, each rendered with {@link legendRowEl}. */
function legendRowList(rows: readonly LegendRow[], palette: Palette): HTMLElement {
	const list = document.createElement('div')
	list.className = 'tsv-help-legend-rows'
	for (const entry of rows) {
		list.append(legendRowEl(entry, palette))
	}
	return list
}

/** The "Dimmed" reference row — not a drawn channel with variants, just `palette.dimmed` on a plain swatch. */
function dimmedRow(palette: Palette): HTMLElement {
	const item = document.createElement('div')
	item.className = 'tsv-help-legend-row'
	const swatch = document.createElement('span')
	swatch.className = 'tsv-legend-swatch'
	swatch.style.background = palette.dimmed
	const label = document.createElement('span')
	label.className = 'tsv-help-legend-label'
	label.textContent = 'dimmed — not part of what is being studied (outside the focus, filter, or selected path)'
	item.append(swatch, label)
	return item
}

/** A top-level legend group ("Entity", "Tally") — a section heading plus its sub-headed row lists and notes. */
function legendGroup(title: string, children: readonly HTMLElement[]): HTMLElement {
	const group = document.createElement('div')
	group.className = 'tsv-help-legend-group'
	const heading = document.createElement('p')
	heading.className = 'tsv-section-title'
	heading.textContent = title
	group.append(heading, ...children)
	return group
}

/** The Entity legend group: size, fill (hops / payment-state, with a deferred-channel note), ring, badges. */
function entityGroup(palette: Palette): HTMLElement {
	return legendGroup('Entity', [
		legendRowList([row('number of tallies', 'entity-size')], palette),
		subhead('Colour by — hops from payer'),
		legendRowList(hopFillRows(), palette),
		subhead('Colour by — payment state'),
		legendRowList(paymentStateFillRows(), palette),
		note('Colour by — profile / balance join in a later phase; a phase-1 trace carries neither, so no swatches are shown for them.'),
		subhead('Ring (role)'),
		legendRowList(ringRows(), palette),
		subhead('Badge'),
		legendRowList(badgeRows(), palette),
	])
}

/** The Tally legend group: thickness (+ the unlimited-capacity note), arrow, and every colour state. */
function tallyGroup(palette: Palette): HTMLElement {
	return legendGroup('Tally', [
		legendRowList([row('credit capacity', 'tally-thickness')], palette),
		note('Unlimited capacity is a fixed medium width, in violet.'),
		legendRowList([row('stock holder → foil holder', 'tally-arrow')], palette),
		subhead('Colour during a payment'),
		legendRowList(tallyColourRows(), palette),
	])
}

/** Build the static control table (ux.md § View controls). */
function buildControlsTable(): HTMLElement {
	const section = document.createElement('div')
	section.className = 'tsv-help-section'
	const heading = document.createElement('p')
	heading.className = 'tsv-section-title'
	heading.textContent = 'Controls'
	const table = document.createElement('table')
	table.className = 'tsv-help-table'
	const tbody = document.createElement('tbody')
	for (const [action, mouse, key] of CONTROL_ROWS) {
		const tr = document.createElement('tr')
		const actionCell = document.createElement('td')
		actionCell.textContent = action
		const mouseCell = document.createElement('td')
		mouseCell.className = 'tsv-help-mouse'
		mouseCell.textContent = mouse
		const keyCell = document.createElement('td')
		keyCell.className = 'tsv-help-key'
		keyCell.textContent = key
		tr.append(actionCell, mouseCell, keyCell)
		tbody.append(tr)
	}
	table.append(tbody)
	section.append(heading, table)
	return section
}

/** Build the static Help-overlay content (controls table + full legend) for `palette`. Pure — no playback state. */
export function buildHelpContent(palette: Palette): HTMLElement {
	const root = document.createElement('div')
	root.className = 'tsv-help-content'
	root.append(buildControlsTable())

	const legendSection = document.createElement('div')
	legendSection.className = 'tsv-help-section'
	const legendHeading = document.createElement('p')
	legendHeading.className = 'tsv-section-title'
	legendHeading.textContent = 'Legend — every mark'
	legendSection.append(legendHeading, entityGroup(palette), tallyGroup(palette), dimmedRow(palette))
	root.append(legendSection)

	return root
}
