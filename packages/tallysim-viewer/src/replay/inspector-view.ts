/**
 * The inspector **DOM builder** — the browser-tier half of the pinned details panel. It renders the pure
 * {@link InspectorContent} that `core/inspector.ts`'s `deriveInspector` returns (ux.md § One payment §
 * Inspector) into the shell's right-region inspector body. It owns no clock, no palette-resolved colour and no
 * selection state: the replay controller (`replay/controls.ts`) holds the one pinned selection, re-derives the
 * content each frame at the head, and calls {@link renderInspectorContent} to repaint. Kept out of
 * `controls.ts` so that already-large module does not grow another panel's worth of DOM.
 *
 * ── The omission rule (mirrors the core) ───────────────────────────────────────────────────────────
 * The core omits every field the trace does not carry (profiles, live balances, pending holds, an unworded
 * prune reason); this module must never synthesise an empty row for one. So each section is built only from the
 * fields actually present — an entity panel in phase 1 is often just `id` + a role line + a short
 * what-happened list, and a tally panel is partners + the two credit limits + an "in this payment" line. That
 * spare result is correct, not broken.
 *
 * ── Colour ─────────────────────────────────────────────────────────────────────────────────────────
 * Every colour here comes from `--tsv-*` CSS variables (see `app/styles.ts`), so a theme switch re-themes this
 * panel for free — unlike the legend swatches, there is nothing palette-resolved in JS, so the controller's
 * `setPalette` needs no inspector repaint.
 */

import type { FaultKind, FaultTarget, SnapshotFault } from 'tallysim'
import type {
	EntityRole,
	EntityTallyRow,
	InspectorContent,
	InspectorEntityContent,
	InspectorEventLine,
	InspectorTallyContent,
} from '../core/inspector.js'

/** The two things a row/line click can ask of the controller: pin a tally, or jump the timeline to a time. */
export interface InspectorCallbacks {
	/** A Balances row was clicked: pin that exact tally (`EntityTallyRow.tally`). */
	onPickTally(tally: number): void
	/** A what-happened line was clicked: seek the timeline to that event's time (keeping any pinned entity). */
	onJumpToTime(time: number): void
}

/**
 * The live-run fault surface the inspector's "Make this entity" / "Cut or slow this link" group drives. Present
 * **only** in a live run (a running simulation service behind the panel); a loaded trace file / the disabled panel
 * passes none, so the fault group is omitted (never a row of dead buttons). `inject` injects a timed fault and
 * re-runs the attempt with it active; `remove` drops one by id and re-runs; `activeFaults` is the current set (for
 * the red fault ring / faulted-edge feed). Implemented in `live/controls.ts` over the service session.
 */
export interface InspectorFaultController {
	/** The faults active on the current attempt (for the fault ring + the build-panel list). */
	activeFaults(): readonly SnapshotFault[]
	/** Inject a fault on `target` of kind `kind` and re-run the attempt with it active. */
	inject(target: FaultTarget, kind: FaultKind): void
	/** Remove the fault with `faultId` and re-run the attempt without it. */
	remove(faultId: string): void
}

/** One entity/tally fault kind the viewer exposes, with its button label + hint (ux.md § Faults). */
interface FaultChoice {
	kind: FaultKind
	label: string
	title: string
}

/**
 * The entity fault kinds the viewer drives live — the model's "break it" set it can actually inject here (ux.md §
 * Faults). The phase-5 kinds (`non-relay`, entity-wide `slow`, equivocate/forged) are deliberately NOT offered.
 */
const ENTITY_FAULT_KINDS: readonly FaultChoice[] = [
	{ kind: 'offline', label: 'Go offline', title: 'Take this entity offline (both its links drop) and re-run the payment.' },
	{ kind: 'refuse', label: 'Refuse', title: 'Make this entity refuse to promise (the lift voids) and re-run the payment.' },
	{ kind: 'vote-void', label: 'Vote void', title: 'Make this entity vote no-commit and re-run the payment.' },
]

/** The tally (link) fault kinds (ux.md § Faults): cut or slow the one link. */
const TALLY_FAULT_KINDS: readonly FaultChoice[] = [
	{ kind: 'cut-link', label: 'Cut this link', title: 'Drop this tally’s link and re-run the payment.' },
	{ kind: 'slow-link', label: 'Slow this link', title: 'Make this tally’s link slow and re-run the payment.' },
]

/**
 * Render `content` into `host`, clearing whatever was there. `undefined` content is the neutral empty state
 * ("nothing pinned"), never a half-built panel. Pure DOM — repeated calls rebuild rather than append, so a
 * per-frame re-derive never stacks rows.
 */
export function renderInspectorContent(
	host: HTMLElement,
	content: InspectorContent | undefined,
	cb: InspectorCallbacks,
	faultController?: InspectorFaultController,
): void {
	host.textContent = ''
	if (content === undefined) {
		host.append(emptyState())
		return
	}
	if (content.kind === 'entity') {
		renderEntity(host, content, cb, faultController)
		return
	}
	renderTally(host, content, cb, faultController)
}

/** Format a credit limit / capacity: `Infinity` as `∞`, every finite number as-is (matches `render.ts`'s `formatCapacity`). */
function formatCap(value: number): string {
	return Number.isFinite(value) ? String(value) : '∞'
}

/** The neutral "nothing pinned" state. */
function emptyState(): HTMLElement {
	return textDiv('tsv-inspector-empty', 'Click an entity or tally to inspect it.')
}

// ── Entity ──────────────────────────────────────────────────────────────────────────────────────────

/** Render a pinned entity: what it is, its Balances rows, its role, and its timed what-happened list. */
function renderEntity(host: HTMLElement, content: InspectorEntityContent, cb: InspectorCallbacks, faultController?: InspectorFaultController): void {
	host.append(headerDiv(`Entity ${content.id}`))

	const whatItIs = section()
	if (content.profile !== undefined) {
		whatItIs.append(textDiv('tsv-inspector-row', `profile ${content.profile}`))
	}
	// profile-properties and net-balance groups are omitted in phase-1 (the trace carries neither); the core
	// leaves `properties`/`netBalance` unset, so nothing to render here until a later-phase trace carries them.
	if (whatItIs.childElementCount > 0) {
		host.append(whatItIs)
	}

	if (content.tallies.length > 0) {
		host.append(balancesSection(content, cb))
	}
	host.append(roleSection(content.role))
	if (content.events.length > 0) {
		host.append(whatHappenedSection(content.events, cb))
	}
	// The "Make this entity" fault group (ux.md § Faults). Rendered ONLY in a live run (a fault controller present);
	// a loaded trace / the disabled panel passes none and the group is omitted, so a reader never meets dead buttons.
	if (faultController !== undefined) {
		host.append(faultGroup('Make this entity', ENTITY_FAULT_KINDS, { entity: content.id }, faultController))
	}
}

/**
 * The "Make this entity" / "Cut or slow this link" fault group: one button per valid kind. A click injects the
 * fault and re-runs the attempt (the live panel owns the phase-branched re-drive). Rendered only when live.
 */
function faultGroup(title: string, kinds: readonly FaultChoice[], target: FaultTarget, fc: InspectorFaultController): HTMLElement {
	const box = section(title)
	const row = document.createElement('div')
	row.className = 'tsv-inspector-faults'
	for (const choice of kinds) {
		const button = document.createElement('button')
		button.className = 'tsv-inspector-fault'
		button.textContent = choice.label
		button.title = choice.title
		button.addEventListener('click', () => {
			fc.inject(target, choice.kind)
		})
		row.append(button)
	}
	box.append(row)
	return box
}

/** The Balances section: a net-balance line when carried, then one clickable row per tally the entity holds. */
function balancesSection(content: InspectorEntityContent, cb: InspectorCallbacks): HTMLElement {
	const box = section('Balances')
	if (content.netBalance !== undefined) {
		box.append(textDiv('tsv-inspector-row', `net balance ${content.netBalance}`))
	}
	for (const row of content.tallies) {
		box.append(balanceButton(row, cb))
	}
	return box
}

/** One clickable Balances row: the partner and the two credit limits; clicking pins that exact tally. */
function balanceButton(row: EntityTallyRow, cb: InspectorCallbacks): HTMLButtonElement {
	const button = document.createElement('button')
	button.className = 'tsv-inspector-balance'
	button.title = 'Inspect this tally.'
	// Order the limits from the inspected entity's side first, so "cap out/in" reads from its point of view.
	const outLimit = row.side === 'stock' ? row.stockCreditLimit : row.foilCreditLimit
	const inLimit = row.side === 'stock' ? row.foilCreditLimit : row.stockCreditLimit
	button.textContent = `with ${row.partner} · cap out ${formatCap(outLimit)} in ${formatCap(inLimit)}`
	button.addEventListener('click', () => {
		cb.onPickTally(row.tally)
	})
	return button
}

/** The role-in-this-payment section (one line; "not in this payment" when the payment never touched the entity). */
function roleSection(role: EntityRole): HTMLElement {
	const box = section('Role in this payment')
	box.append(textDiv('tsv-inspector-role', roleText(role)))
	return box
}

/** Compose the role line from the present role fields (ux.md § Entity § Role). */
function roleText(role: EntityRole): string {
	if (!role.inPayment) {
		return 'not in this payment'
	}
	const parts: string[] = []
	if (role.payer === true) {
		parts.push('payer')
	}
	if (role.recipient === true) {
		parts.push('recipient')
	}
	if (role.onPath === true) {
		parts.push('on path')
	}
	if (role.voter !== undefined) {
		parts.push(`voter (${role.voter})`)
	}
	if (role.hopFromPayer !== undefined) {
		parts.push(`${role.hopFromPayer} hop${role.hopFromPayer === 1 ? '' : 's'} from payer`)
	}
	// inPayment can be true on events alone (touched but with no named role) — a plain "in this payment" then.
	return parts.length > 0 ? parts.join(' · ') : 'in this payment'
}

/** The what-happened section: a clickable line per event that touched the entity; clicking seeks the timeline there. */
function whatHappenedSection(events: readonly InspectorEventLine[], cb: InspectorCallbacks): HTMLElement {
	const box = section('What happened')
	for (const line of events) {
		box.append(eventButton(line, cb))
	}
	return box
}

/** One clickable what-happened line: `t = N  <narration>`; clicking jumps the timeline to that event's time. */
function eventButton(line: InspectorEventLine, cb: InspectorCallbacks): HTMLButtonElement {
	const button = document.createElement('button')
	button.className = 'tsv-inspector-event'
	button.title = 'Jump the timeline to this event.'
	button.textContent = `t = ${Math.round(line.time)}  ${line.text}`
	button.addEventListener('click', () => {
		cb.onJumpToTime(line.time)
	})
	return button
}

// ── Tally ───────────────────────────────────────────────────────────────────────────────────────────

/** Render a pinned tally: its static facts (partners + limits), then its state in this payment. */
function renderTally(host: HTMLElement, content: InspectorTallyContent, _cb: InspectorCallbacks, faultController?: InspectorFaultController): void {
	const facts = content.facts
	host.append(headerDiv(`Tally ${facts.tally}`))

	const whatItIs = section('What it is')
	whatItIs.append(textDiv('tsv-inspector-row', `stock ${facts.stockHolder} → foil ${facts.foilHolder}`))
	whatItIs.append(textDiv('tsv-inspector-row', `cap →foil ${formatCap(facts.stockCreditLimit)} · cap →stock ${formatCap(facts.foilCreditLimit)}`))
	if (facts.balance !== undefined) {
		whatItIs.append(textDiv('tsv-inspector-row', `balance ${facts.balance}`))
	}
	if (facts.capacityStockToFoil !== undefined && facts.capacityFoilToStock !== undefined) {
		whatItIs.append(
			textDiv('tsv-inspector-row', `now →foil ${formatCap(facts.capacityStockToFoil)} · now →stock ${formatCap(facts.capacityFoilToStock)}`),
		)
	}
	host.append(whatItIs)

	const payment = tallyPaymentSection(content)
	if (payment !== undefined) {
		host.append(payment)
	}
	// The "Cut or slow this link" fault group — live-run only (see the entity group's note).
	if (faultController !== undefined) {
		host.append(faultGroup('Cut or slow this link', TALLY_FAULT_KINDS, { tally: facts.tally }, faultController))
	}
}

/** The "in this payment" section for a tally, or `undefined` when the payment never touched it (no fields present). */
function tallyPaymentSection(content: InspectorTallyContent): HTMLElement | undefined {
	const state = content.inPayment
	const box = section('In this payment')
	if (state.askedAtHop !== undefined) {
		box.append(textDiv('tsv-inspector-row', `asked at hop ${state.askedAtHop}`))
	}
	if (state.onPath === true) {
		box.append(textDiv('tsv-inspector-row', 'on path'))
	}
	if (state.rejected === true) {
		box.append(textDiv('tsv-inspector-row', state.rejectedReason !== undefined ? `rejected — ${state.rejectedReason}` : 'rejected'))
	}
	// A search-hop tally that dropped a (loop-back) candidate: a soft note, never the rejected row.
	if (state.droppedCandidateNote !== undefined) {
		box.append(textDiv('tsv-inspector-row', state.droppedCandidateNote))
	}
	if (state.settlement !== undefined) {
		box.append(textDiv('tsv-inspector-row', settlementWord(state.settlement)))
	}
	if (state.amountMoved !== undefined) {
		box.append(textDiv('tsv-inspector-row', `amount moved ${state.amountMoved}`))
	}
	return box.childElementCount > 1 ? box : undefined // 1 child = the subhead alone ⇒ nothing to show.
}

/** The human word for a tally's settlement phase: a committed tally reads "settled" (ux.md "promised… settled"). */
function settlementWord(settlement: 'promised' | 'committed' | 'released'): string {
	return settlement === 'committed' ? 'settled' : settlement
}

// ── Small DOM helpers ─────────────────────────────────────────────────────────────────────────────

/** The panel header line (the pinned thing's name). */
function headerDiv(text: string): HTMLElement {
	return textDiv('tsv-inspector-head', text)
}

/** A section block, optionally led by a subhead (reusing the `.tsv-section-title` look). */
function section(subhead?: string): HTMLElement {
	const box = document.createElement('div')
	box.className = 'tsv-inspector-section'
	if (subhead !== undefined) {
		box.append(textDiv('tsv-inspector-subhead tsv-section-title', subhead))
	}
	return box
}

/** A `<div>` with a class and text content. */
function textDiv(className: string, text: string): HTMLDivElement {
	const div = document.createElement('div')
	div.className = className
	div.textContent = text
	return div
}
