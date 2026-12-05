/**
 * The replay **controller + bottom bar** — the one browser-only module of the replay tier. It owns the single
 * clock, the single selected session and the per-session {@link Timeline} map, and drives the pure
 * `clock.ts` → `timeline.ts` → `paint.ts` → {@link GraphView} pipeline off a `requestAnimationFrame` loop. One
 * controller renders to **two** regions each frame/seek: the graph overlay, and the full-width **bottom bar**
 * (the plain-English narration line, the `[|<] [<] [Play] [>] [>|]` transport with a phase-segmented timeline
 * and speed, and the collapsible event log). The task-panel `host` holds the **five-step payment walkthrough**.
 * It touches `document` and `rAF`, so — like the renderer — its gate is `vite build` + a manual check, not jest;
 * every piece of *logic* it calls (the clock math, the active-set reducer, the overlay builder, the step model,
 * the narration/phase helpers) is pure and tested elsewhere. The **one exception** is `controls.test.ts`, which
 * opts into a jsdom environment to mount this controller and guard the Find → `pinEntity` → Focus ▸ Neighbourhood
 * regression (`8.52-...-hops`) — a bug that lives entirely in this DOM-wiring glue, so no pure function captures it.
 *
 * ── The payment task panel: a heading + four numbered steps (ux.md § One payment; model: `core/steps.ts`) ──
 * The panel is a thin DOM over {@link deriveSteps} (called with `mode: 'recorded'`): each frame it re-derives the
 * {@link PaymentStepModel} at the current head (cheap, pure, direction-independent) and, when the model or the
 * open step changes, rebuilds an **unnumbered payment heading** followed by the **four numbered steps** (Search,
 * Paths, Settle, Outcome). A recorded run's payment is already chosen, so it is not an actionable step — it is the
 * heading. The furthest step reached (`model.current`) is expanded and holds the one primary button; earlier
 * (`done`) steps collapse to a one-line summary and reopen on click (only one *reopened* step at a time —
 * reopening one collapses the rest, and clears the heading); `unreached` steps are inert.
 *
 *   - **The payment heading** is the selected payment ("29 pays 6, 10: committed"), reopenable to a
 *     recorded-payment picker over `index.sessions()` (it replaces the old session `<select>`). It carries no
 *     numeral and no step phase — the picker is always available, not gated on where the head is. Picking one
 *     drives the shared `selected`-change (rebinds that session's {@link Timeline}, resets the isolate/open state
 *     cleanly). The **colour-by-session toggle is gone** (ux.md change-list 7 — one payment is studied at a time).
 *   - **Step 1 Search** reads the live reach ("reached N of M entities, K paths so far"); at the terminal no-path
 *     state it reads "No path found." + the searched depth + the whole-network oracle comparison (`core/oracle-check.ts`,
 *     run once per selection in `onSelectionChanged`, never per frame — see the `NOTE` there).
 *   - **Step 2 Paths** lists every route the search found — one clickable row per route reconstructed from its
 *     `plan-found` path (letter + hop count), isolate-on-select. The settled (chosen) route is matched to its row
 *     by node sequence and marked "· chosen", driving the lift isolate (the same `liftIsolate` + overlay `dim`);
 *     every other row drives the discovery per-plan isolate. The voter breakdown renders below the list.
 *   - **Step 3 Settle** is the four sub-phase checklist (record out / promises / votes / outcome spreads),
 *     mirrored by the bottom bar's phase-segmented timeline (search | promise | vote | settle).
 *   - **Step 4 Outcome** reads the plain result line (Committed / Voided: … / Unsettled: …) and the
 *     trace-carried cost, with **Save output** (the shell's Save ▸ Output closure) and **New payment** (reopen
 *     the payment heading's picker).
 *
 * The numerals above are the rendered `displayNumber` (1–4); each step keeps its stable logical `id` (2–5) so
 * `model.current` and every `id`-keyed branch is unchanged. See `core/steps.ts` § Recorded vs live.
 *
 * ── One seek path ──────────────────────────────────────────────────────────────────────────────────
 * Playing and scrubbing share exactly one definition of "where the head is": each frame the clock advances the
 * head; a scrub (or a step / phase-jump / event-log click / a step-panel primary) sets it directly; either way
 * the new time flows through {@link renderFrame}, which re-derives the active set, repaints the graph, re-derives
 * the step model, and re-renders the bottom bar. Because every reducer (active set, step model, narration head
 * event, phase boundaries) recomputes from scratch, scrubbing backward is as correct as playing forward — there
 * is no incremental cursor to rewind.
 *
 * ── The trace-format found-route gap (now closed) ──────────────────────────────────────────────────
 * The format carries found-plan paths on the `plan-found` event (v3), and this loaded-trace panel now reads them:
 * step 3 reconstructs and lists every found route from those paths (via `createTraceRouteSource` → `routeSource`
 * → `reconstructedFoundRoutes()` → `routes.ts`'s `reconstructRoute`), each isolate-on-select — so a loaded trace
 * draws its exact found routes, not a markers-only count. The settled lift's chosen route is still read straight
 * from the header (`route` + `tallyPath`, no inference) and matched to its reconstructed row. See `routes.ts`,
 * `trace-route-source.ts`, and `docs/design.md` § Replay tier.
 *
 * ── Consensus phase (consensus run) ────────────────────────────────────────────────────────────────
 * When the loaded trace is a consensus run, each session that settled carries a lift in the header
 * (`index.liftFor`). Its {@link Timeline} is bound to that lift, so the active set gains a settlement state and
 * the overlay animates the sign-and-settle phase (promises light the route, the vote previews, commit turns it
 * solid or void flashes then clears). The step model reads that same state: step 3 draws the chosen route (with
 * the voter-model breakdown — participant voters, stacked off-path count, pull-recovered / equivocating /
 * contradiction-detecting members), step 4 the settle checklist, step 5 the outcome. See `docs/design.md` §
 * Consensus phase.
 */

import type { TraceQueryEntry } from 'tallysim'
import type { CompiledConditions } from 'tallysim'
import { entityId, entityName } from 'tallysim'
import { createLiftResolver, type LiftResolver, type TraceIndex } from '../core/trace-index.js'
import type { Deanonymiser } from '../core/deanonymise.js'
import {
	createTimeline,
	initialPlaybackState,
	pause,
	play,
	seek,
	setSpeed,
	type ActiveSet,
	type ConsensusBinding,
	type PlaybackState,
	type Timeline,
} from '../core/timeline.js'
import { computeFocus, isPathIsolated, type FocusMode, type FocusTally } from '../core/focus.js'
import type { PhaseName, SeekTarget } from '../core/view-params.js'
import { applyFilter, type FilterCriteria, type FilterEntity, type FilterResult, type FilterTally } from '../core/filter.js'
import { deriveSteps, findRefuser, type PaymentStepModel, type SettleChecklist, type StepId, type StepLine } from '../core/steps.js'
import { checkNoRoute } from '../core/oracle-check.js'
import { deriveHops, presentHopSteps, type HopModel } from '../core/hops.js'
import { deriveLegend, type ColourBy, type LegendChannels, type LegendRow } from '../core/legend.js'
import { deriveInspector, type InspectorSelection } from '../core/inspector.js'
import { renderInspectorContent, type InspectorCallbacks, type InspectorFaultController } from './inspector-view.js'
import { edgeKeyForTally, tallyOfEdgeKey } from '../graph/model.js'
import { advanceClock, clampToBounds, progressFraction, timeAtFraction, type TimeBounds } from './clock.js'
import { narrate, headEvent, type NarrationContext } from '../core/narration.js'
import { derivePhaseBoundaries, nextPhaseBoundary, prevPhaseBoundary, type PhaseBoundaries } from '../core/phases.js'
import { nextEventTimeAfter, phaseSegmentsOf, prevEventTimeBefore } from './transport-nav.js'
import { buildOverlay, type IsolatedRoute, type ReplayOverlay } from './paint.js'
import { buildTsvReadoutBody, type TsvReadoutBody } from './tsv-readout.js'
import {
	liftIsolate,
	liftOutcome,
	liftVoterSummary,
	reconstructRoute,
	routeEdgeTallies,
	routeLetter,
	type LiftOutcome,
	type LiftRoute,
	type LiftVoterSummary,
	type ReconstructedRoute,
	type RouteInput,
} from './routes.js'
import type { TraceEvent } from 'tallynet'
import type { GraphView } from '../graph/render.js'
import type { Palette } from '../app/theme.js'

/** A reconstructed found route the step-3 list can actually draw — the `path`/`loop` variants (both carry `nodes`
 *  + `hops`); the `empty`/`decode-failed` kinds are filtered out before a row is built. */
type DrawableRoute = Extract<ReconstructedRoute, { kind: 'path' | 'loop' }>

/** The replay panel handle: re-theme it, or tear it down (stops the rAF loop and clears the overlay). */
export interface ReplayControls {
	/** Re-theme the overlay + panel to a new palette (the shell calls this on a theme toggle). */
	setPalette(palette: Palette): void
	/**
	 * Clear the pinned inspector selection (back to the neutral empty state). The hook the camera ticket
	 * (`tallysim-viewer-camera-toolbar`) wires its page-wide `Esc` key to, so it clears selection without
	 * re-plumbing the selection bus.
	 */
	clearPinned(): void
	/**
	 * Pin an entity from outside the canvas (the toolbar Find box uses this once it has matched) — same effect as a
	 * node click: joins the selection bus just like a graph node/edge click, an event-log line, or a Balances row.
	 */
	pinEntity(entity: number): void
	/**
	 * Pin a tally from outside the canvas (the `select=tally:<idx>` URL hook) — same effect as an edge click: joins
	 * the selection bus just like a graph node/edge click or a Balances row. No-op on the disabled panel.
	 */
	pinTally(index: number): void
	/**
	 * Seek the replay head to a URL-driven {@link SeekTarget} (the `at=` hook): `start`/`end` to the bounds, an
	 * event index into the selected session's event times (clamped, never thrown), or a named phase boundary
	 * (a no-op when that stage is absent in this trace). Pauses first, like every other seek. No-op on the
	 * disabled panel / with no events.
	 */
	seekTo(target: SeekTarget): void
	/** Toggle play/pause — the hook the shell's page-wide `Space` key routes to. No-op on the disabled panel. */
	togglePlay(): void
	/** Step one message forward — the shell's page-wide `.` key. No-op on the disabled panel. */
	stepForward(): void
	/** Step one message back — the shell's page-wide `,` key. No-op on the disabled panel. */
	stepBack(): void
	/**
	 * Frame the entities the current payment has reached ("fit to payment"): the isolated route if one is isolated,
	 * else the active search-reached set plus the route members and payer/recipient. Returns `false` when there is
	 * nothing to frame (the disabled panel, or an empty active set) so the shell can fall back to the whole-network
	 * fit. The toolbar button and the page-wide `P` key both route here (via the shell's `fitToPayment`).
	 */
	fitToPayment(): boolean
	/**
	 * Set the large-network **Focus** mode (ux.md § Large networks): dim or hide the part of the payment the user
	 * is not studying. The pure rule lives in `core/focus.ts`; this folds its result into the overlay each frame.
	 * Whether the step-3 lift route is isolated is `isPathIsolated(focusMode, manualIsolate)` — Focus=Path forces
	 * it on; leaving Path drops that force but a manual "Isolate this path" selection survives (`core/focus.ts`).
	 * No-op on the disabled panel. A mode with no data to act on (Payment with no payment, …) falls back to Off
	 * (`inert`).
	 */
	setFocus(mode: FocusMode): void
	/**
	 * Set the large-network **Filter** criteria (ux.md § Large networks item 3): hide every entity/tally that fails a
	 * criterion (phase 3: a tally-count floor and a total-capacity floor). Filter is **network-level** — it applies with
	 * no payment, at `t = 0`, with nothing selected — and its hidden set **unions** with Focus's before painting (hide
	 * wins over dim). The pure rule is `core/filter.ts`; this stores the criteria, repaints, and **returns** the
	 * {@link FilterResult} so the toolbar count chip updates without re-deriving. Empty criteria clear the filter. No-op
	 * (returns an empty, inactive result) on the disabled panel.
	 */
	setFilter(criteria: FilterCriteria): FilterResult
	/**
	 * Isolate one found-plan route on the graph by its index, or clear the isolate with `undefined`. `routeIndex`
	 * indexes `routeSource.routesForSession(selected)` — the discovery found plans, best-first — which
	 * `currentIsolate()` reconstructs + de-anonymises. Both a live run (the originator's `QueryOutcome.plans`) and
	 * a loaded trace (its `plan-found` paths, via `createTraceRouteSource`) now supply a route source, so a found
	 * route at **any** index draws precisely for either; an out-of-range index finds no route and is a no-op.
	 *
	 * **Distinct from the settled lift's route** (step-3's "Path A" row). On a consensus trace `isolateRoute(0)`
	 * isolates *discovery plan 0* — the originator's ranked winner (fewer-voters-first) — which need **not** equal
	 * the *settled* route: the world's default `proceed` settles the **shortest** plan (`selectPlan(…, 'shortest')`)
	 * and the chosen plan index is not recorded in the trace header. The settled route is a separate isolate owned
	 * by step-3 via `manualIsolate` / Focus ▸ Path; do not conflate the two.
	 * `undefined` clears **both** drivers (the discovery index and the step-3 lift-isolate flag). Selecting a route
	 * (`routeIndex !== undefined`) fits the camera to it, mirroring `toggleLiftIsolate`; clearing it leaves the
	 * camera where it is. No-op on the disabled panel.
	 *
	 * No separate non-committal hover preview (`previewRoute`) is offered — click-to-select via this one method is
	 * enough for the live consumer; add `previewRoute(index | undefined)` (same effect, no fit) here and on the
	 * disabled panel if a later ticket wants hover highlighting.
	 */
	isolateRoute(routeIndex: number | undefined): void
	/**
	 * The read-only `window.__tsv` **body** at the current frame (the overlay the renderer last drew, read back —
	 * never a re-paint; see `replay/tsv-readout.ts`), or `undefined` on the disabled panel / before the first frame
	 * is drawn. `shell.ts` wraps it with `version`/`mode` behind the `window.__tsv` getter.
	 */
	snapshot(): TsvReadoutBody | undefined
	/** Stop the rAF loop, clear the graph overlay, and remove the panel + bottom-bar DOM. Idempotent. */
	destroy(): void
}

/**
 * Supplies the link-nonce paths of a session's found plans, best-first. The live-run source implements this from
 * the originator's `QueryOutcome.plans[i].path` (`live/service-session.ts`); the loaded-trace source implements
 * it from the recorded `plan-found` events (`replay/trace-route-source.ts`'s `createTraceRouteSource`); a test
 * can hand one in. When absent, step 3 falls back to the collapsed found-count line (no drawable routes, no
 * isolate) — both the live run and a loaded trace always carry one in practice.
 */
export interface ReplayRouteSource {
	routesForSession(sessionCode: string): readonly RouteInput[] | undefined
}

/** The speed multipliers the picker offers (event-time advances this many units per real millisecond). */
const SPEED_STEPS = [0.25, 0.5, 1, 2, 4, 8, 16] as const

/** The scrub bar's integer resolution (fraction `0..1` mapped onto `0..SCRUB_TICKS`). */
const SCRUB_TICKS = 1000

/** The `localStorage` key remembering whether the legend panel is collapsed (same best-effort pattern as `theme.ts`). */
const LEGEND_COLLAPSED_KEY = 'tallysim-viewer:legend-collapsed'

/** Read the stored legend-collapsed flag (default open; a disabled/throwing `localStorage` must not break the app). */
function readLegendCollapsed(): boolean {
	try {
		return localStorage.getItem(LEGEND_COLLAPSED_KEY) === '1'
	} catch {
		return false
	}
}

/** Persist the legend-collapsed flag (best-effort — swallow a disabled/full `localStorage`; the state is non-essential). */
function storeLegendCollapsed(collapsed: boolean): void {
	try {
		localStorage.setItem(LEGEND_COLLAPSED_KEY, collapsed ? '1' : '0')
	} catch {
		// localStorage can be disabled/full; the collapse state is non-essential, so ignore.
	}
}

/**
 * The phase-1 "Colour by" options the legend header offers. Profile/Balance are **omitted** (not shown-and-broken):
 * a phase-1 trace carries neither (`hasProfile`/`hasBalance` are always false), so offering them would colour by
 * absent data. They join when a later-phase trace carries that channel.
 */
const COLOUR_BY_OPTIONS: readonly (readonly [value: ColourBy, label: string])[] = [
	['hops', 'Hops from payer'],
	['payment-state', 'Payment state'],
]

/**
 * Build the small palette-resolved colour **swatch** for one legend row. Pure (no controller state) and exported so
 * the Help overlay (`app/help-content.ts`) draws the identical swatch — including the ring/tally-colour variants
 * (`fault`/`offline`/`slow`, `searched`/`selected`/`promised`/`committed`/`voided`) that only Help's hand-built,
 * always-complete row set ever passes, since the live panel (`core/legend.ts`'s `deriveLegend`) never emits them.
 * The colour conventions are authoritative in `graph/marks.ts` (`RING_SPECS` / `BADGE_FIELDS`), `replay/paint.ts`,
 * and `app/theme.ts`.
 */
export function legendSwatch(row: LegendRow, palette: Palette): HTMLElement {
	const swatch = document.createElement('span')
	swatch.className = 'tsv-legend-swatch'
	switch (row.channel) {
		case 'entity-fill': {
			swatch.style.background = fillSwatchColour(row.variant, palette)
			break
		}
		case 'tally-colour': {
			swatch.style.background = tallyColourSwatchColour(row.variant, palette)
			break
		}
		case 'entity-size': {
			buildSizeSwatch(swatch, palette)
			break
		}
		case 'tally-thickness': {
			swatch.classList.add('tsv-legend-swatch-thickness')
			swatch.style.background = palette.tallyResting
			break
		}
		case 'tally-arrow': {
			swatch.classList.add('tsv-legend-swatch-arrow')
			swatch.textContent = '→'
			swatch.style.color = palette.tallyResting
			break
		}
		case 'entity-ring': {
			buildRingSwatch(swatch, row.variant, palette)
			break
		}
		case 'entity-badge': {
			buildBadgeSwatch(swatch, row.variant, palette)
			break
		}
	}
	return swatch
}

/** entity-fill colour: the hop ramp (`hop-N` → `hopScale[N-1]`, `hop-6plus` → last), a payment state, or neutral. */
function fillSwatchColour(variant: string | undefined, palette: Palette): string {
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
			// `profile-*` / `balance-*` never emit in phase-1 → `hopVariantIndex` returns undefined → neutral fallback.
			const hop = hopVariantIndex(variant)
			return hop === undefined ? palette.node : palette.hopScale[Math.min(hop, palette.hopScale.length - 1)]
		}
	}
}

/** `hop-1`..`hop-5` → the 0-based `hopScale` index; `hop-6plus` → 5; anything else → `undefined` (neutral fallback). */
function hopVariantIndex(variant: string): number | undefined {
	if (variant === 'hop-6plus') {
		return 5
	}
	const match = /^hop-([1-5])$/.exec(variant)
	return match === null ? undefined : Number(match[1]) - 1
}

/**
 * tally-colour: every state ux.md's "Tally colours during a payment" names. The live panel only ever emits
 * `rejected` (the pruned fade); the rest (`searched`/`selected`/`promised`/`committed`/`voided`) are rows only
 * the Help overlay's hand-built, always-complete set passes.
 */
function tallyColourSwatchColour(variant: string | undefined, palette: Palette): string {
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

/** The palette field a ring variant's border colour resolves to (a subset of `graph/marks.ts`'s `RingColorField`). */
type RingSwatchField = 'roleRing' | 'voidFlash' | 'sleeping' | 'late'

/**
 * The per-ring-variant border spec, mirroring `graph/marks.ts`'s `RING_SPECS` (the render tier's source of
 * truth) so the legend swatch and the drawn ring always agree. `fault`/`offline`/`slow` are rows only the Help
 * overlay's hand-built set passes — `core/legend.ts`'s live `entity-ring` rows are always `payer`/`recipient`/`voter`.
 */
const RING_VARIANT_SPECS: Record<string, { style: 'solid' | 'double' | 'dashed'; widthPx: number; field: RingSwatchField }> = {
	payer: { style: 'solid', widthPx: 3, field: 'roleRing' },
	recipient: { style: 'double', widthPx: 3, field: 'roleRing' },
	voter: { style: 'dashed', widthPx: 2, field: 'roleRing' },
	fault: { style: 'solid', widthPx: 2, field: 'voidFlash' },
	offline: { style: 'solid', widthPx: 2, field: 'sleeping' },
	slow: { style: 'solid', widthPx: 2, field: 'late' },
}

/** entity-ring: a ringed circle told apart by border style/width/colour per role variant (see {@link RING_VARIANT_SPECS}). */
function buildRingSwatch(swatch: HTMLElement, variant: string | undefined, palette: Palette): void {
	swatch.classList.add('tsv-legend-swatch-ring')
	const spec = (variant !== undefined ? RING_VARIANT_SPECS[variant] : undefined) ?? RING_VARIANT_SPECS.payer
	swatch.style.borderStyle = spec.style
	swatch.style.borderWidth = `${spec.widthPx}px`
	swatch.style.borderColor = palette[spec.field]
}

/** entity-badge: a glyph chip (background = badge colour, glyph text = surface) — the `marks.ts` `buildBadgeChips` idiom. */
function buildBadgeSwatch(swatch: HTMLElement, variant: string | undefined, palette: Palette): void {
	swatch.classList.add('tsv-legend-swatch-badge')
	swatch.textContent = variant ?? ''
	swatch.style.background =
		variant === 'C'
			? palette.committed
			: variant === 'V'
				? palette.voidFlash
				: variant === '!'
					? palette.equivocator
					: variant === '↓'
						? palette.pulled
						: palette.node
	swatch.style.color = palette.surface
}

/** entity-size: two neutral dots of different radius (size encodes tally count — there is no single hue). */
function buildSizeSwatch(swatch: HTMLElement, palette: Palette): void {
	swatch.classList.add('tsv-legend-swatch-size')
	for (const cls of ['tsv-legend-dot-small', 'tsv-legend-dot-large']) {
		const dot = document.createElement('span')
		dot.className = `tsv-legend-dot ${cls}`
		dot.style.background = palette.node
		swatch.append(dot)
	}
}

/** The resting narration line (before any event has happened at the current head). */
const RESTING_NARRATION = 'Press Play, step, or drag the timeline to watch the payment.'

/**
 * A numbered step's collapsed summary, looked up by its **stable logical id** — never by array position, which
 * shifts between modes (recorded slices step 1 out, so `model.steps` starts at Search). Returns `''` if the id
 * is not in the list (a live-only step the recorded model omitted, or vice versa).
 */
function stepSummary(model: PaymentStepModel, id: StepId): string {
	return model.steps.find((step) => step.id === id)?.summary ?? ''
}

/** The labels for the four settle sub-phase checklist rows (ux.md § Step 4). */
const SETTLE_ROWS: readonly [label: string, key: keyof SettleChecklist][] = [
	['Record goes out', 'recordGoesOut'],
	['Promises', 'promises'],
	['Votes', 'votes'],
	['Outcome spreads', 'outcomeSpreads'],
]

/** One rendered event-log line, paired with its event so the per-frame head highlight can find it by identity. */
interface EventLogEntry {
	el: HTMLButtonElement
	event: TraceEvent
}

/** The transport row DOM: the step/play cluster, the speed select, the phase-segmented scrub, the time readout. */
interface TransportRow {
	container: HTMLDivElement
	stepPhaseBack: HTMLButtonElement
	stepBack: HTMLButtonElement
	play: HTMLButtonElement
	stepForward: HTMLButtonElement
	stepPhaseForward: HTMLButtonElement
	speed: HTMLSelectElement
	scrub: HTMLInputElement
	/** The segmented-background host behind the scrub (filled by {@link renderPhaseSegments}). */
	segments: HTMLDivElement
	time: HTMLSpanElement
}

/**
 * A built-but-inert replay panel for the no-trace / sample-without-sessions path: a hint in the task-panel
 * `host`, and a visibly-disabled transport in the `bottomBar` region.
 */
export function mountDisabledReplayControls(
	host: HTMLElement,
	bottomBar: HTMLElement,
	legendHost: HTMLElement,
	inspectorBody: HTMLElement,
): ReplayControls {
	host.textContent = ''
	legendHost.textContent = '' // no payment loaded ⇒ no legend panel
	// Nothing to inspect without a loaded payment: show the neutral empty state (never stale content from a prior load).
	renderInspectorContent(inspectorBody, undefined, NOOP_INSPECTOR_CALLBACKS)
	const hint = document.createElement('div')
	hint.className = 'tsv-replay tsv-replay-disabled'
	const hintText = document.createElement('div')
	hintText.className = 'tsv-replay-hint'
	hintText.textContent = 'Load a trace file to replay a payment search.'
	hint.append(hintText)
	host.append(hint)

	bottomBar.textContent = ''
	const bottomWrap = document.createElement('div')
	bottomWrap.className = 'tsv-bottombar-inner tsv-replay-disabled'
	const narration = document.createElement('div')
	narration.className = 'tsv-narration tsv-narration-resting'
	narration.textContent = 'Load a trace to replay a payment.'
	const transport = transportRow()
	for (const control of [transport.stepPhaseBack, transport.stepBack, transport.play, transport.stepForward, transport.stepPhaseForward]) {
		control.disabled = true
	}
	transport.speed.disabled = true
	transport.scrub.disabled = true
	bottomWrap.append(narration, transport.container)
	bottomBar.append(bottomWrap)

	return {
		setPalette(): void {},
		clearPinned(): void {},
		pinEntity(): void {},
		pinTally(): void {},
		seekTo(): void {},
		togglePlay(): void {},
		stepForward(): void {},
		stepBack(): void {},
		fitToPayment(): boolean {
			return false
		},
		setFocus(): void {},
		setFilter(): FilterResult {
			return { hiddenNodes: new Set(), hiddenEdges: new Set(), shownNodeCount: 0, totalNodeCount: 0, active: false }
		},
		isolateRoute(): void {},
		snapshot(): undefined {
			return undefined // nothing drawn on the disabled panel — `window.__tsv` reports mode `'none'`.
		},
		destroy(): void {
			hint.remove()
			bottomWrap.remove()
		},
	}
}

/** The inspector callbacks for the disabled panel: nothing is pinnable, so both are no-ops. */
const NOOP_INSPECTOR_CALLBACKS: InspectorCallbacks = {
	onPickTally(): void {},
	onJumpToTime(): void {},
}

/** A small icon-glyph transport button (step / phase-jump), with its title hint. */
function iconButton(glyph: string, title: string): HTMLButtonElement {
	const button = document.createElement('button')
	button.className = 'tsv-transport-step'
	button.textContent = glyph
	button.title = title
	return button
}

/** The transport row DOM: `[|<] [<] [Play] [>] [>|]` + a speed select + the phase-segmented scrub + the readout. */
function transportRow(): TransportRow {
	const container = document.createElement('div')
	container.className = 'tsv-transport'

	const buttons = document.createElement('div')
	buttons.className = 'tsv-transport-buttons'
	const stepPhaseBack = iconButton('⏮', 'Jump back to the previous phase.')
	const stepBack = iconButton('◀', 'Step back one message.')
	const play = document.createElement('button')
	play.className = 'tsv-replay-play'
	play.textContent = 'Play'
	play.title = 'Play or pause the replay.'
	const stepForward = iconButton('▶', 'Step forward one message.')
	const stepPhaseForward = iconButton('⏭', 'Jump to the next phase.')
	buttons.append(stepPhaseBack, stepBack, play, stepForward, stepPhaseForward)

	const speedGroup = document.createElement('label')
	speedGroup.className = 'tsv-replay-speed-group'
	const speedLabel = document.createElement('span')
	speedLabel.textContent = 'Speed'
	const speed = document.createElement('select')
	speed.className = 'tsv-replay-speed'
	speed.title = 'Playback speed.'
	for (const stepValue of SPEED_STEPS) {
		const option = document.createElement('option')
		option.value = String(stepValue)
		option.textContent = `${stepValue}×`
		if (stepValue === 1) {
			option.selected = true
		}
		speed.append(option)
	}
	speedGroup.append(speedLabel, speed)

	const timeline = document.createElement('div')
	timeline.className = 'tsv-phase-timeline'
	const segments = document.createElement('div')
	segments.className = 'tsv-phase-segments'
	const scrub = document.createElement('input')
	scrub.type = 'range'
	scrub.className = 'tsv-replay-scrub'
	scrub.min = '0'
	scrub.max = String(SCRUB_TICKS)
	scrub.step = '1'
	scrub.value = '0'
	scrub.title = 'Drag to move through the recorded payment.'
	timeline.append(segments, scrub)

	const time = document.createElement('span')
	time.className = 'tsv-replay-time'
	time.textContent = 't = 0'

	container.append(buttons, speedGroup, timeline, time)
	return { container, stepPhaseBack, stepBack, play, stepForward, stepPhaseForward, speed, scrub, segments, time }
}

/**
 * Mount the live replay controller for a loaded trace. The five-step payment walkthrough renders into the
 * task-panel `host`; the narration line, transport and event log render into the full-width `bottomBar`. Builds
 * one {@link Timeline} per session (decoding nonces via `deanon`), derives the sleeping/late marks from the
 * compiled `conditions`, and runs the single transport that drives both regions. Pass a {@link ReplayRouteSource}
 * to light up the discovery per-plan isolate — a live run and a loaded trace both supply one; omit it only when
 * there are no found-route paths to draw.
 */
export function mountReplayControls(params: {
	host: HTMLElement
	bottomBar: HTMLElement
	/** The bottom-left legend-panel host (a sibling of the graph cell — see `shell.ts`); the panel mounts into it. */
	legendHost: HTMLElement
	/** The right-region inspector body (`shell.ts`'s `tsv-inspector-body`); the pinned-selection panel renders into it. */
	inspectorBody: HTMLElement
	view: GraphView
	index: TraceIndex
	deanon: Deanonymiser
	conditions: CompiledConditions
	palette: Palette
	routeSource?: ReplayRouteSource
	/** Called by the step-5 "Save output" button; the shell wires it to Save ▸ Output (re-emit the trace). */
	saveOutput?: () => void
	/** When set, auto-play from `t = min` after the initial paint (the live-run source sets it on `done`). */
	autoplay?: boolean
	/**
	 * When autoplaying, the speed multiplier to play at (otherwise the default 1×). The start card passes a slow
	 * value for the commit sample. If it is one of the picker's {@link SPEED_STEPS} the `<select>` reflects it;
	 * an off-list value leaves the select at its default while playback runs at this speed.
	 */
	autoplaySpeed?: number
	/**
	 * The large-network Focus mode to start in (the shell preselects Payment for a big network, else Off). Applied
	 * to the first paint so there is no Off→Payment flash; the toolbar `<select>` reflects it. Omit ⇒ Off.
	 */
	initialFocus?: FocusMode
	/**
	 * The live-run fault surface (ux.md § Faults). Present only for a live run; a loaded trace omits it, so the
	 * inspector fault group is not rendered and no fault ring/edge is painted. Read live (`activeFaults()`) each frame.
	 */
	faultController?: InspectorFaultController
}): ReplayControls {
	const { host, bottomBar, legendHost, inspectorBody, view, index, deanon, conditions, routeSource } = params
	const faultController = params.faultController
	let palette = params.palette

	const sessions = index.sessions()
	const rawBounds = index.timeBounds()
	// No events (or no sessions) ⇒ nothing to replay; fall back to the disabled panel so the UI is consistent.
	if (sessions.length === 0 || rawBounds === undefined) {
		return mountDisabledReplayControls(host, bottomBar, legendHost, inspectorBody)
	}
	// A non-optional alias so the nested rAF/seek closures see a narrowed `TimeBounds`, not `… | undefined`.
	const bounds: TimeBounds = rawBounds

	// ── Focus (ux.md § Large networks): the network-fixed inputs the pure `computeFocus` needs, built ONCE here.
	// The whole controller is torn down + remounted on every trace load, so the node universe, the tally endpoints
	// and the undirected adjacency never change under a mount — no per-frame or per-selection rebuild.
	let focusMode: FocusMode = params.initialFocus ?? { kind: 'off' }
	const focusNodeCount = index.network.entityCount
	const focusTallies: FocusTally[] = index.network.tallies.map((tally, i) => ({ index: i, a: tally.stock, b: tally.foil }))
	const focusNeighbours = buildFocusNeighbours(focusTallies)

	// ── Filter (ux.md § Large networks item 3): the network-fixed tally universe the pure `applyFilter` reads, built
	// ONCE here (the network is fixed under a mount, exactly like Focus's inputs above). The chosen criteria are
	// mount-level, start empty, and survive a theme toggle (the overlay is rebuilt each frame); a new trace load mounts
	// a fresh controller, so the criteria reset to empty with it. `filterEntities` is built below (it needs `degreeMap`).
	let filterCriteria: FilterCriteria = {}
	const filterTallies: FilterTally[] = index.network.tallies.map((tally, i) => ({
		index: i,
		a: tally.stock,
		b: tally.foil,
		// Total swing = stockCreditLimit + foilCreditLimit; an `Infinity` (unlimited) limit ⇒ `Infinity` total ⇒ passes
		// any finite capacity floor (the pure rule never NaN-compares — see `core/filter.ts`).
		totalCapacity: tally.stockCreditLimit + tally.foilCreditLimit,
	}))

	const timelines = new Map<string, Timeline>()
	for (const session of sessions) {
		// A consensus trace carries one lift per settled session; bind it so the timeline animates settlement.
		// A discovery-only trace has no lift here, so the binding is omitted and the timeline is unchanged.
		const lift = index.liftFor(session.sessionCode)
		const consensus: ConsensusBinding | undefined = lift !== undefined ? { lift, resolver: createLiftResolver(lift) } : undefined
		timelines.set(
			session.sessionCode,
			createTimeline({
				sessionCode: session.sessionCode,
				events: index.eventsForSession(session.sessionCode),
				resolveTally: (nonce) => deanon.tallyOfNonce(session.sessionCode, nonce),
				consensus,
			}),
		)
	}

	// A degree map for the narration's "asks its N partners" clause — each tally adds one partner to both ends.
	// Built once (cheap, O(tallies)); read by every narration context below.
	const degreeMap = buildDegreeMap(index.network.tallies)
	const degreeOf = (entity: number): number => degreeMap.get(entity) ?? 0

	// The Filter's per-entity degree list: iterate the FULL id range (0..entityCount-1), not the degree map, so an
	// entity with no tally still appears (counted 0) — it exists in the network and the tally-count floor must hide it.
	const filterEntities: FilterEntity[] = []
	for (let id = 0; id < focusNodeCount; id++) {
		filterEntities.push({ id, tallyCount: degreeMap.get(id) ?? 0 })
	}

	let playback: PlaybackState = initialPlaybackState(bounds.min)
	let selected = sessions[0].sessionCode
	let isolatedRoute: number | undefined
	// Set only by the step-3 "Isolate this path" button; Focus's own want is `focusMode.kind === 'path'`, with no
	// separate flag needed. Whether the route is isolated right now is the OR of the two — see `isPathIsolated`.
	let manualIsolate = false
	// Sessions already warned (once each) that a found-route plan failed to decode — so the step-3 list drops the
	// row without a silent swallow (AGENTS.md) and without spamming the console every frame the step stays open.
	const decodeWarnedSessions = new Set<string>()
	// The one pinned inspector selection (the heart of the selection bus): a graph node/edge click, an event-log
	// line and a Balances row all set it, and the inspector body is its one consumer. `undefined` ⇒ nothing pinned.
	let pinned: InspectorSelection | undefined
	// The step the user has manually reopened (a `done` step); `undefined` ⇒ the current step is the open one.
	let expandedStep: StepId | undefined
	// Whether the unnumbered payment heading (the recorded-payment picker) is open. Mutually exclusive with a
	// reopened `expandedStep`: opening the heading clears `expandedStep`, and reopening a step clears this.
	let headingOpen = false
	let rafId: number | undefined
	let lastTs: number | undefined
	let lastStepSignature = ''
	// Auto-fit latch: fit-to-payment runs once when the head first reaches search-end (the first plan found),
	// reset on every selection change (so a new payment auto-fits again). See `maybeAutoFitSearchEnd`.
	let autoFitSearchEndDone = false
	// Legend-panel state: the user's "Colour by" override (undefined ⇒ follow the step default), the collapse state
	// (remembered across reloads; default open), and a cheap signature to skip a per-frame rebuild when nothing changed.
	let colourByOverride: ColourBy | undefined
	let legendCollapsed = readLegendCollapsed()
	let lastLegendSignature = ''
	// The exact overlay + legend rows the last `renderFrame` drew, stashed so `snapshot()` (the `window.__tsv`
	// read-out) reads back the SAME paint the renderer applied, not a re-derivation. `undefined` / `[]` until the
	// first frame is drawn (then `snapshot()` returns `undefined`, i.e. mode `'none'`).
	let lastSnapshotOverlay: ReplayOverlay | undefined
	let lastSnapshotLegendRows: readonly LegendRow[] = []

	// Per-selection caches, rebuilt by onSelectionChanged on every session change. The initial values satisfy
	// strict `let` typing before the first onSelectionChanged() call (which runs before any render).
	let selectedResolver: LiftResolver | undefined
	let selectedCtx: NarrationContext = narrationContextFor(selected, undefined)
	let selectedRefuser: number | undefined
	// The selected session's static hop model (payer-distance + searched-tally hops). Built once per selection in
	// onSelectionChanged (it does not change with the playback head), `undefined` for a no-payer session.
	let selectedHops: HopModel | undefined
	let selectedBoundaries: PhaseBoundaries | undefined
	let selectedEventTimes: readonly number[] = []
	// The whole-network oracle comparison for a no-lift selection (`undefined` for a selection that settled, which
	// never reaches the no-path state). Built once per selection in onSelectionChanged; see the `NOTE` there.
	let selectedNoRouteComparison: string | undefined
	let logEntries: EventLogEntry[] = []
	let lastLogHighlight: HTMLButtonElement | undefined
	let logCollapsed = true

	// ── Task-panel DOM (the five-step walkthrough; the transport lives in the bottom bar) ──
	host.textContent = ''
	const wrap = document.createElement('div')
	wrap.className = 'tsv-replay'
	const stepsHost = document.createElement('div')
	stepsHost.className = 'tsv-steps'
	wrap.append(stepsHost)
	host.append(wrap)

	// ── Bottom-bar DOM (narration line, transport, collapsible event log) ──
	bottomBar.textContent = ''
	const bottomWrap = document.createElement('div')
	bottomWrap.className = 'tsv-bottombar-inner'
	const narrationLine = document.createElement('div')
	narrationLine.className = 'tsv-narration'
	const transport = transportRow()
	const eventLog = document.createElement('div')
	eventLog.className = 'tsv-eventlog'
	const eventLogToggle = document.createElement('button')
	eventLogToggle.className = 'tsv-eventlog-toggle'
	eventLogToggle.title = 'Show or hide the message log.'
	const eventLogList = document.createElement('ul')
	eventLogList.className = 'tsv-eventlog-list'
	eventLog.append(eventLogToggle, eventLogList)
	bottomWrap.append(narrationLine, transport.container, eventLog)
	bottomBar.append(bottomWrap)

	// ── Legend panel DOM (bottom-left over the graph; its own collapse + a "Colour by" chooser in the header) ──
	// NOTE: the legend owns the bottom-left corner outright. The one-time camera gesture strip (ux.md's "strip
	// above the graph") now lives at the TOP of the graph in the shell's `#tsv-toolbar-host`, so there is no
	// bottom-left collision to coordinate — the legend opens on first visit regardless.
	legendHost.textContent = ''
	const legendPanel = document.createElement('div')
	legendPanel.className = 'tsv-legend-panel'
	const legendHeader = document.createElement('div')
	legendHeader.className = 'tsv-legend-header'
	const legendTitle = document.createElement('span')
	legendTitle.className = 'tsv-legend-title'
	legendTitle.textContent = 'Legend'
	const legendSelect = document.createElement('select')
	legendSelect.className = 'tsv-legend-colourby'
	legendSelect.title = 'Choose what the entity fill colour means.'
	for (const [value, label] of COLOUR_BY_OPTIONS) {
		const option = document.createElement('option')
		option.value = value
		option.textContent = label
		legendSelect.append(option)
	}
	const legendCollapse = document.createElement('button')
	legendCollapse.className = 'tsv-legend-collapse'
	legendHeader.append(legendTitle, legendSelect, legendCollapse)
	const legendRows = document.createElement('div')
	legendRows.className = 'tsv-legend-rows'
	legendPanel.append(legendHeader, legendRows)
	legendHost.append(legendPanel)

	/** The legend panel's current pixel footprint (smaller once collapsed), for `view.fitToNodes`'s legend padding. */
	function legendBox(): { width: number; height: number } {
		const rect = legendPanel.getBoundingClientRect()
		return { width: rect.width, height: rect.height }
	}

	function timelineFor(code: string): Timeline {
		// Every session code in `sessions` was put in the map above, so this is always defined.
		return timelines.get(code) as Timeline
	}

	/** Build the {@link NarrationContext} for one session: its payer/recipient ends and its member resolver. */
	function narrationContextFor(code: string, resolver: LiftResolver | undefined): NarrationContext {
		const query = index.queryFor(code)
		return {
			payer: query?.from ?? -1,
			recipient: query?.to ?? -1,
			resolveMember: (key) => resolver?.entityOfMember(key),
			degreeOf,
		}
	}

	/**
	 * Build a session's {@link HopModel} (payer-distance + searched-tally hops) once per selection — it is static
	 * per session, so this runs on a selection change, never per frame. A session with no payer (defensive — the
	 * header always carries one) yields `undefined`, so the overlay degrades to neutral resting without throwing.
	 */
	function buildHopsFor(code: string): HopModel | undefined {
		const query = index.queryFor(code)
		const payer = query?.from
		if (payer === undefined) {
			return undefined
		}
		return deriveHops({
			payer,
			// The recipient (`query.to`) drives `recipientFinalTallies` — the final-hop tallies the paint tier lights
			// the moment a plan is found (the recipient is reached by a peer-match, so no discovery event touches it).
			recipient: query?.to,
			network: index.network,
			events: index.eventsForSession(code),
			resolveTally: (nonce) => deanon.tallyOfNonce(code, nonce),
		})
	}

	/** The end of the selected session's own events (its search is complete once the head passes this). */
	function sessionEnd(code: string): number {
		const times = timelineFor(code).eventTimes()
		return times.length === 0 ? bounds.min : times[times.length - 1]
	}

	/** Reconstruct one route-source input for the selected session — the per-plan node/tally decode that both the
	 *  step-3 found-routes list ({@link reconstructedFoundRoutes}) and the isolate ({@link currentIsolate}) share,
	 *  so the two never drift. Pure projection over the de-anonymiser; no DOM. */
	function reconstructInput(input: RouteInput): ReconstructedRoute {
		return reconstructRoute(deanon, selected, input)
	}

	/**
	 * The selected session's found routes, reconstructed from the route source — one `{ index, route }` per found
	 * plan in ranked arrival order, keeping only the drawable `path`/`loop` kinds. A `decode-failed` plan is
	 * dropped (and warned once per session — never a silent swallow, AGENTS.md); an `empty` (zero-hop) plan is
	 * dropped silently. `index` is the route-source position, so it is both the index to hand {@link isolateRoute}
	 * and the offset {@link routeLetter} turns into the row's letter (a dropped plan leaves a gap in the letters —
	 * the honest signal that one could not be drawn).
	 */
	function reconstructedFoundRoutes(): Array<{ index: number; route: DrawableRoute }> {
		const inputs = routeSource?.routesForSession(selected)
		if (inputs === undefined) {
			return []
		}
		const rows: Array<{ index: number; route: DrawableRoute }> = []
		let decodeFailed = false
		inputs.forEach((input, index) => {
			const route = reconstructInput(input)
			if (route.kind === 'path' || route.kind === 'loop') {
				rows.push({ index, route })
			} else if (route.kind === 'decode-failed') {
				decodeFailed = true
			}
		})
		if (decodeFailed && !decodeWarnedSessions.has(selected)) {
			decodeWarnedSessions.add(selected)
			console.warn(`[tsv] session ${selected}: a found-route plan failed to decode and was left out of the routes list.`)
		}
		return rows
	}

	/** The isolated route for the selected session, resolved to node ids + tally indices, or `undefined`. */
	function currentIsolate(): IsolatedRoute | undefined {
		// A settled lift's route isolates straight from the header — exact nodes + tallies, no de-anonymisation.
		// This is the isolate step-3's **chosen** found-route row drives (via `manualIsolate` / Focus ▸ Path).
		if (isPathIsolated(focusMode, manualIsolate)) {
			const lift = index.liftFor(selected)
			return lift !== undefined ? liftIsolate(lift) : undefined
		}
		// A discovery found-plan isolate (needs a route source + de-anonymisation): set via the public `isolateRoute`
		// method — the live run drives it on click, step-3's **non-chosen** found-route rows drive it on a loaded
		// trace, and the `select=route:N` URL hook drives it too. Both a live run and a loaded trace now carry a
		// route source (the loaded trace's from its `plan-found` paths, via `createTraceRouteSource`), so this branch
		// reconstructs a found route at any index for either.
		if (isolatedRoute === undefined) {
			return undefined
		}
		const inputs = routeSource?.routesForSession(selected)
		if (inputs === undefined || isolatedRoute >= inputs.length) {
			return undefined
		}
		const input = inputs[isolatedRoute]
		const route = reconstructInput(input)
		if (route.kind !== 'path' && route.kind !== 'loop') {
			return undefined
		}
		const tallies = routeEdgeTallies(deanon, selected, input)
		return tallies === undefined ? undefined : { nodes: route.nodes, tallies }
	}

	/**
	 * The chosen route to light **in place** (not isolated) once a plan has been found — the found-route green
	 * mark the recipient joins before the promise colours walk (ux.md § Large networks item 10). `undefined`
	 * until the head reaches the first `plan-found` (`active.foundPlans` is non-empty), and `undefined` when no
	 * lift is bound for the selected session (a discovery-only run keeps the markers-only story); otherwise the
	 * settled lift's exact route from the header — the same nodes + tallies {@link liftIsolate} returns for the
	 * isolate view, but shown over the whole graph rather than isolating it. The caller gates isolate mode out
	 * (there the isolate overlay already owns the route), so this never double-lights with `currentIsolate()`.
	 */
	function foundRouteToShow(active: ActiveSet): IsolatedRoute | undefined {
		if (active.foundPlans.length === 0) {
			return undefined
		}
		const lift = index.liftFor(selected)
		return lift !== undefined ? liftIsolate(lift) : undefined
	}

	/**
	 * The node keys the current payment has reached — for "fit to payment". If a route is isolated, just that
	 * route; otherwise the union of the active search-reached entities, the settlement route members, and the
	 * payer/recipient (the recipient often emits no query event of its own, so include it explicitly). Entity ids
	 * are mapped to node keys via `entityName`. An empty result ⇒ nothing to frame (the shell falls back to Fit).
	 *
	 * NOTE: deliberately NOT `selectedHops.nodeHops` — that is the static whole-connected-component reachable set,
	 * which on a well-connected graph is the entire network; the active set is "what the payment reached by now".
	 */
	function touchedNodeKeys(): string[] {
		const isolate = currentIsolate()
		if (isolate !== undefined) {
			return isolate.nodes.map(entityName)
		}
		const active = timelineFor(selected).deriveActiveSet(playback.currentTime)
		const query = index.queryFor(selected)
		// Fold the chosen found route in so *Fit to payment* (and the auto-fit on search-end) frame the recipient
		// and final tally too — they are never in a search frame, so the active set alone would omit them.
		return [...activeTouchedIds(active, query, foundRouteToShow(active))].map(entityName)
	}

	/**
	 * The entities / tallies carrying an injected fault right now, for the red fault ring + faulted-edge paint (live
	 * runs only). Discriminate `SnapshotFault.target` by `'entity' in` (it is `{entity}` | `{tally}`). Empty for a
	 * loaded trace (no fault controller).
	 */
	function faultedSets(): { entities: Set<number>; tallies: Set<number> } {
		const entities = new Set<number>()
		const tallies = new Set<number>()
		for (const fault of faultController?.activeFaults() ?? []) {
			if ('entity' in fault.target) {
				entities.add(fault.target.entity)
			} else {
				tallies.add(fault.target.tally)
			}
		}
		return { entities, tallies }
	}

	/** Build the overlay for the current time (the selected session's spread + settlement, honouring any isolate). */
	function computeOverlay(currentStep: StepId): ReplayOverlay {
		const time = playback.currentTime
		const active = timelineFor(selected).deriveActiveSet(time)
		const query = index.queryFor(selected)
		const faulted = faultedSets()
		const isolate = currentIsolate()
		// Light the chosen route in place once a plan is found — but NOT while isolating (the isolate overlay
		// already owns the route). The same `foundRoute` is threaded into Focus below so Focus=Payment does not
		// dim the newly-lit recipient (ux.md § Large networks item 10).
		const foundRoute = isolate === undefined ? foundRouteToShow(active) : undefined
		const overlay = buildOverlay({
			active,
			sleeping: conditions.sleeping,
			late: conditions.late,
			palette,
			// The entity fill follows the legend's "Colour by" setting (an explicit override, else the step default).
			colourBy: effectiveColourBy(currentStep),
			hops: selectedHops,
			payer: query?.from,
			recipient: query?.to,
			faultedEntities: faulted.entities,
			faultedTallies: faulted.tallies,
			// The pinned entity counts as "important" for level-of-detail (keeps its label at any zoom, ux.md §
			// Large networks item 4); paint.ts folds it into the overlay's `important` set.
			selected: pinned?.kind === 'entity' ? pinned.entity : undefined,
			isolate,
			foundRoute,
			// `active.consensus` is present only when the selected session has a bound lift; buildOverlay
			// suppresses it (and the hop fill / rings / badges) in isolate mode anyway.
			consensus: active.consensus,
			currentTime: time,
		})
		applyFocus(overlay, active, query, foundRoute)
		applyFilterFold(overlay)
		return overlay
	}

	/**
	 * Fold the pure {@link computeFocus} result into the built overlay, in place — the browser-wiring half of Focus
	 * (ux.md § Large networks item 1). Rejected alternative: threading a `focus` input into `buildOverlay` — this
	 * post-process keeps `paint.ts`'s signature untouched and is the same shape the consensus layer composes with.
	 *
	 * **One isolate state (the step-3 reconcile).** Focus=Path reads its path nodes/edges from `currentIsolate()`,
	 * which isolates whenever `isPathIsolated(focusMode, manualIsolate)` is true — the OR of Focus wanting Path and
	 * the step-3 "Isolate this path" button's own `manualIsolate` flag (`core/focus.ts`) — so there is never a
	 * second isolate. When that is on, `buildOverlay` has already keyed the route green + set `overlay.dim`; this
	 * fold then additionally *hides* the off-path nodes, leaving the green route plus the path entities' direct
	 * (kept) tallies shown and everything else gone — a coherent compose.
	 *
	 * NOTE: the per-frame fold is O(nodes + tallies), run alongside the ×4 active-set derivations (see the NOTE in
	 * `renderFrame`). Fine for planned trace sizes; if the 2,000-entity sample ever stutters, memoise the
	 * `FocusResult` on (focus mode, active-set signature) rather than recomputing it each frame.
	 * NOTE: Focus and Filter both live in the replay controller for now; phase-6 Long run will call the same pure
	 * `core/focus.ts` / `core/filter.ts` from its own controller — only this wiring is replay-tier (see `docs/design.md`).
	 */
	function applyFocus(overlay: ReplayOverlay, active: ActiveSet, query: TraceQueryEntry | undefined, foundRoute: IsolatedRoute | undefined): void {
		if (focusMode.kind === 'off') {
			return
		}
		const isolate = currentIsolate()
		const result = computeFocus({
			mode: focusMode,
			nodeCount: focusNodeCount,
			tallies: focusTallies,
			neighbours: focusNeighbours,
			// Fold the chosen found route into the touched sets so Focus=Payment treats the recipient / final tally /
			// interior route hops as reached — otherwise the dim fold would overwrite the green fill `foundRoute` just
			// set (they are in neither the active set nor consensus yet at `plan-found`). See ux.md item 10.
			touchedNodes: activeTouchedIds(active, query, foundRoute),
			// Fold the recipient's final-hop tallies into the touched edges once a plan is found, so Focus=Payment does
			// not dim them in a DISCOVERY-ONLY run (no bound lift ⇒ no `foundRoute`): the hop fill lit them from the
			// graph (Defect 1), and the recipient NODE is already touched via `query.to` in `activeTouchedIds`.
			touchedEdges: activeTouchedEdges(active, foundRoute, active.foundPlans.length > 0 ? selectedHops?.recipientFinalTallies : undefined),
			pathNodes: isolate !== undefined ? new Set(isolate.nodes) : undefined,
			pathEdges: isolate !== undefined ? new Set(isolate.tallies) : undefined,
			selected: pinned?.kind === 'entity' ? pinned.entity : undefined,
		})
		if (result.inert) {
			return // the mode has no data to act on → behave as Off (never blank the canvas).
		}
		for (const id of result.hiddenNodes) {
			const key = entityName(id)
			// Strip the role ring/badges too: `marks.ts` drops a mark whose node style has neither, so a hidden but
			// roled node (a payer, say) leaves no floating ring over empty space.
			overlay.nodes.set(key, { ...overlay.nodes.get(key), ring: undefined, badges: undefined, hidden: true })
		}
		for (const tally of result.hiddenEdges) {
			const key = edgeKeyForTally(tally)
			overlay.edges.set(key, { ...overlay.edges.get(key), hidden: true })
		}
		for (const id of result.dimmedNodes) {
			const key = entityName(id)
			overlay.nodes.set(key, { ...overlay.nodes.get(key), color: palette.dimmed })
		}
		for (const tally of result.dimmedEdges) {
			const key = edgeKeyForTally(tally)
			overlay.edges.set(key, { ...overlay.edges.get(key), color: palette.dimmed })
		}
	}

	/**
	 * Fold the pure {@link applyFilter} result into the built overlay, in place — the browser-wiring half of the
	 * large-network **Filter** (ux.md § Large networks item 3). Called from {@link computeOverlay} right after
	 * {@link applyFocus}, so the two hide channels **union** onto the one `hidden: true` flag — a node Focus merely
	 * *dimmed* that Filter hides ends up hidden (hide wins over dim), and the order of the two folds is irrelevant.
	 * Unlike Focus, Filter is network-level: it runs with Focus Off, at `t = 0`, with nothing selected and no payment,
	 * so it is **not** inside Focus's `off` guard. An inactive filter (empty criteria) yields empty hidden sets, so the
	 * loops are no-ops and the overlay is untouched.
	 */
	function applyFilterFold(overlay: ReplayOverlay): void {
		const result = applyFilter({ entities: filterEntities, tallies: filterTallies, criteria: filterCriteria })
		for (const id of result.hiddenNodes) {
			const key = entityName(id)
			// Strip the role ring/badges too (same as the Focus hide branch) so `marks.ts` leaves no floating ring/badge.
			overlay.nodes.set(key, { ...overlay.nodes.get(key), ring: undefined, badges: undefined, hidden: true })
		}
		for (const tally of result.hiddenEdges) {
			const key = edgeKeyForTally(tally)
			overlay.edges.set(key, { ...overlay.edges.get(key), hidden: true })
		}
	}

	/** Repaint the graph overlay and refresh the transport readout, step panel, legend, and bottom bar for the time. */
	function renderFrame(): void {
		// Derive the step model ONCE here and thread its step into both paint (colour-by default) and the legend, so
		// the three parts agree on the current step from one derivation.
		// NOTE: the selected session's active set is now derived FOUR times per frame — in computeOverlay, in
		// buildStepModel (here), in renderLegend's deriveLegendChannels, and in renderInspector (only while something
		// is pinned) (O(events) ×4). Fine for planned trace sizes; if a large trace ever makes play stutter, derive the
		// active set once here and thread it into all four.
		const query = index.queryFor(selected)
		const model = query === undefined ? undefined : buildStepModel(query)
		const step: StepId = model?.current ?? 1
		// Capture the overlay into the `window.__tsv` stash so `snapshot()` reads back the SAME object the renderer
		// drew this frame, not a re-derivation (see `replay/tsv-readout.ts`).
		const overlay = computeOverlay(step)
		lastSnapshotOverlay = overlay
		view.setReplayOverlay(overlay)
		transport.scrub.value = String(Math.round(progressFraction(playback.currentTime, bounds) * SCRUB_TICKS))
		transport.time.textContent = `t = ${Math.round(playback.currentTime)} / ${Math.round(bounds.max)}`
		if (model !== undefined) {
			refreshSteps(model)
			// Stash the legend rows `renderLegend` computed (it returns them on both the rebuilt and unchanged paths)
			// so `snapshot()` reports the rows on screen now without re-deriving them.
			lastSnapshotLegendRows = renderLegend(step)
		}
		renderBottomFrame()
		renderInspector() // re-derive the pinned panel at the new head (pin-survives-scrub); cheap no-op when nothing pinned
		maybeAutoFitSearchEnd()
	}

	/**
	 * Auto-fit once when the head first reaches the search-end — the moment the first plan was found (ux.md § Large
	 * networks: "runs automatically when a search ends"). Latched (fires once per selection, reset in
	 * `onSelectionChanged`) so playing through does not re-fit every frame. The bundled samples now carry real
	 * per-event times, so `firstPlanFoundTime()` is non-zero and this fires as the search reaches its first plan
	 * during playback — the intended animated fit. (A degenerate zero-span trace would fire it at load instead; the
	 * `undefined` / `currentTime < planTime` guards below keep that harmless.)
	 */
	function maybeAutoFitSearchEnd(): void {
		if (autoFitSearchEndDone) {
			return
		}
		const planTime = firstPlanFoundTime()
		if (planTime === undefined || playback.currentTime < planTime) {
			return
		}
		autoFitSearchEndDone = true
		view.fitToNodes(touchedNodeKeys(), legendBox())
	}

	/** The effective "Colour by": an explicit legend override, else the step default (hops on 1–3, payment-state on 4–5). */
	function effectiveColourBy(step: StepId): ColourBy {
		return colourByOverride ?? (step <= 3 ? 'hops' : 'payment-state')
	}

	/**
	 * Distil the {@link LegendChannels} flags from the selected session's derived state at the current head — which
	 * encodings are live right now. Phase-1 carries no profile/balance data, so those two are always false; every
	 * other flag flips true the moment its first event has landed by the current time (and then stays, because the
	 * active set is recomputed from every event ≤ t).
	 */
	function deriveLegendChannels(active: ActiveSet): LegendChannels {
		const consensus = active.consensus
		return {
			hasProfile: false,
			hasBalance: false,
			hasVoters: consensus?.voters.some((v) => v.role === 'participant' && v.node !== undefined) ?? false,
			rejected: active.pruned.length > 0,
			promised: consensus !== undefined && (consensus.nodes.length > 0 || consensus.edges.length > 0),
			committed: consensus?.decision === 'commit',
			voided: consensus?.decision === 'void',
			// Gate on participant + node (mirrors paint.ts `computeBadges`): a referee votes but has no node, so its
			// vote never draws a `C`/`V` badge — the legend must not show a badge row for a mark that is never painted.
			votedCommit: consensus?.voters.some((v) => v.role === 'participant' && v.node !== undefined && v.vote === 'C') ?? false,
			votedNoCommit: consensus?.voters.some((v) => v.role === 'participant' && v.node !== undefined && v.vote === 'NC') ?? false,
			equivocated: (consensus?.equivocators.length ?? 0) > 0,
			pulled: (consensus?.pulled.length ?? 0) > 0,
		}
	}

	/** Apply the collapse state to the legend panel + refresh the collapse toggle glyph and its title hint. */
	function applyLegendCollapsed(): void {
		legendPanel.classList.toggle('tsv-legend-collapsed', legendCollapsed)
		legendCollapse.textContent = legendCollapsed ? '▸' : '▾'
		legendCollapse.title = legendCollapsed ? 'Expand the legend.' : 'Collapse the legend.'
	}

	/**
	 * Re-render the live legend rows for the current step + head. Gated by a cheap signature (the rows, the colour-by,
	 * the collapse state) so a frame that changes none of them does no DOM work — and so the panel never flickers as
	 * play advances. Reads the live `palette` closure var, so a theme switch (which resets the signature) repaints.
	 * The rows stay built while collapsed (CSS hides them), so expanding needs no rebuild.
	 */
	function renderLegend(step: StepId): readonly LegendRow[] {
		const colourBy = effectiveColourBy(step)
		const active = timelineFor(selected).deriveActiveSet(playback.currentTime)
		// Which hop-ramp steps are actually on screen now, so the `hops` fill lists only those (plus "not reached"
		// when something reachable is still neutral). Only read when colourBy === 'hops'; cheap to always compute.
		const hopPresence =
			selectedHops !== undefined
				? presentHopSteps(active, selectedHops, index.queryFor(selected)?.to, palette.hopScale.length)
				: undefined
		const rows = deriveLegend({ step, colourBy, channels: deriveLegendChannels(active), hopPresence })
		const signature = JSON.stringify({ rows, colourBy, legendCollapsed })
		if (signature === lastLegendSignature) {
			return rows // unchanged: no DOM work, but still report the rows on screen for the `window.__tsv` stash.
		}
		lastLegendSignature = signature
		legendSelect.value = colourBy
		legendRows.textContent = ''
		for (const row of rows) {
			const item = document.createElement('div')
			item.className = 'tsv-legend-row'
			const label = document.createElement('span')
			label.className = 'tsv-legend-label'
			label.textContent = row.label
			item.append(legendSwatch(row, palette), label)
			legendRows.append(item)
		}
		return rows
	}

	/** Per-frame bottom-bar update: the narration line and the event-log current-event highlight. */
	function renderBottomFrame(): void {
		const events = index.eventsForSession(selected)
		const head = headEvent(events, playback.currentTime)
		narrationLine.textContent = head !== undefined ? narrate(head, selectedCtx) : RESTING_NARRATION
		narrationLine.classList.toggle('tsv-narration-resting', head === undefined)
		// Move the "current event" highlight to the head event's log line (identity match — headEvent returns a
		// reference from the same events array the log was built from). O(log lines) per frame; fine for planned sizes.
		if (lastLogHighlight !== undefined) {
			lastLogHighlight.classList.remove('tsv-eventlog-current')
			lastLogHighlight = undefined
		}
		if (head !== undefined) {
			const entry = logEntries.find((candidate) => candidate.event === head)
			if (entry !== undefined) {
				entry.el.classList.add('tsv-eventlog-current')
				lastLogHighlight = entry.el
			}
		}
	}

	// ── The selection bus: one pinned selection, three producers (graph click, event-log line, Balances row) ──

	/** The inspector row/line callbacks: a Balances row pins its exact tally; a what-happened line seeks to its time. */
	const inspectorCallbacks: InspectorCallbacks = {
		onPickTally(tally: number): void {
			setPinned({ kind: 'tally', tally })
		},
		onJumpToTime(time: number): void {
			// Keep whatever entity is pinned; just move the head there (the same seek path an event-log line uses).
			jumpToTimeAndPin(time, undefined)
		},
	}

	/**
	 * Re-derive the pinned selection's content at the current head and repaint the inspector body (the neutral empty
	 * state when nothing is pinned). Called from {@link renderFrame} every frame, so a scrub updates the pinned
	 * entity's "what happened" list live and future events never appear (pin-survives-scrub).
	 */
	function renderInspector(): void {
		// NOTE: this rebuilds the whole inspector body unconditionally every frame while pinned (no content-signature
		// guard like the legend's `lastLegendSignature`), so playing through a stretch where nothing touches the pinned
		// thing still clears + re-appends every row per frame. Fine at planned trace sizes; if a long pinned
		// what-happened list ever makes play stutter (or resets scroll), add a signature and skip the rebuild when equal.
		if (pinned === undefined) {
			renderInspectorContent(inspectorBody, undefined, inspectorCallbacks)
			return
		}
		const content = deriveInspector({
			selection: pinned,
			index,
			sessionCode: selected,
			active: timelineFor(selected).deriveActiveSet(playback.currentTime),
			hops: selectedHops,
			resolver: selectedResolver,
			currentTime: playback.currentTime,
		})
		renderInspectorContent(inspectorBody, content, inspectorCallbacks, faultController)
	}

	/** Pin a selection (a graph node/edge click, a Balances row, or an event-log entity) and repaint the inspector. */
	function setPinned(selection: InspectorSelection): void {
		// NOTE: the inspector body is hidden while the user has collapsed the region (`tsv-inspector-collapsed` in
		// shell.ts), so a pin made then renders with no visible feedback. Harmless now — the region defaults to
		// expanded. If click-while-collapsed feedback is wanted, have the pin auto-expand the inspector (shell owns
		// the collapse state; this would need a hook into it).
		pinned = selection
		repaintForPinChange()
	}

	/** Clear the pinned selection back to the neutral empty state (the `tallysim-viewer-camera-toolbar` `Esc` hook). */
	function clearPinned(): void {
		pinned = undefined
		repaintForPinChange()
	}

	/**
	 * Repaint after the pinned selection changed: always the inspector body, and — when Focus=Neighbourhood keys the
	 * graph off the pinned entity — the whole frame, so the neighbourhood re-folds live even while paused (a graph
	 * click, a different entity, or an Esc clear all re-derive the overlay; without this the graph stays on the old
	 * selection's neighbourhood until the next frame). The other Focus modes read no pinned entity, so they skip the
	 * heavier repaint. `renderFrame` already calls `renderInspector`, so there is no double render.
	 */
	function repaintForPinChange(): void {
		if (focusMode.kind === 'neighbourhood') {
			renderFrame()
		} else {
			renderInspector()
		}
	}

	/** Rebuild everything that depends on the selected session: narration ctx, refuser, phase segments, event log. */
	function onSelectionChanged(): void {
		autoFitSearchEndDone = false // a new payment auto-fits again when its search ends
		const lift = index.liftFor(selected)
		selectedResolver = lift !== undefined ? createLiftResolver(lift) : undefined
		selectedCtx = narrationContextFor(selected, selectedResolver)
		// The void reason's refuser is stable for a session (direction-independent), so resolve it once here, not
		// every frame — step 5 reads it from `selectedRefuser`.
		selectedRefuser =
			lift !== undefined && selectedResolver !== undefined ? findRefuser(index.eventsForSession(selected), lift, selectedResolver) : undefined
		selectedBoundaries = derivePhaseBoundaries(index.eventsForSession(selected))
		selectedEventTimes = timelineFor(selected).eventTimes()
		selectedHops = buildHopsFor(selected)
		const query = index.queryFor(selected)
		// NOTE: Edmonds–Karp max-flow (inside checkNoRoute) runs once per selection here, on the no-lift path only —
		// never per frame. A session with a lift has settled, so it never reaches the no-path state; skip it there.
		selectedNoRouteComparison =
			lift === undefined && query !== undefined
				? checkNoRoute({ network: index.network, from: query.from, to: query.to, amount: query.amount, searchedDepth: query.depth }).text
				: undefined
		renderPhaseSegments(transport.segments, selectedBoundaries, bounds)
		logEntries = renderEventLog(eventLogList, index.eventsForSession(selected), selectedCtx, onEventLogClick)
		lastLogHighlight = undefined
		applyLogCollapsed()
	}

	/** Apply the collapse state + refresh the toggle label (which carries the event count). */
	function applyLogCollapsed(): void {
		eventLog.classList.toggle('tsv-eventlog-collapsed', logCollapsed)
		const count = logEntries.length
		eventLogToggle.textContent = `Events ${logCollapsed ? '▸' : '▾'}${count > 0 ? ` (${count})` : ''}`
	}

	/**
	 * Jump the timeline to `time` (pause + seek — the shared seek path) and, when an entity is given, centre and
	 * **pin** it. The one helper behind an event-log line click (pins the event's entity) and the inspector's own
	 * what-happened line click (seeks only, keeping whatever is already pinned).
	 */
	function jumpToTimeAndPin(time: number, entity: number | undefined): void {
		setPlaying(false)
		playback = seek(playback, clampToBounds(time, bounds))
		renderFrame()
		if (entity !== undefined) {
			view.focusNode(entityName(entity))
			setPinned({ kind: 'entity', entity })
		}
	}

	/** An event-log line was clicked: jump there and pin the entity the event touched (one of the selection bus's producers). */
	function onEventLogClick(event: TraceEvent): void {
		jumpToTimeAndPin(event.time, entityOfEvent(event, selectedResolver))
	}

	// ── The five-step walkthrough ──

	/** Derive the {@link PaymentStepModel} for the selected session at the current head. */
	function buildStepModel(query: TraceQueryEntry): PaymentStepModel {
		const model = deriveSteps({
			mode: 'recorded', // a loaded trace: the payment is the panel heading, the numbered list starts at Search
			query,
			lift: index.liftFor(selected),
			active: timelineFor(selected).deriveActiveSet(playback.currentTime),
			entityCount: index.network.entityCount,
			atEnd: playback.currentTime >= sessionEnd(selected),
			startTime: bounds.min,
			refuserEntity: selectedRefuser,
		})
		// Plain assignment of the cached (per-selection) sentence — no recompute per frame.
		if (model.noPath !== undefined) {
			model.noPath.comparison = selectedNoRouteComparison
		}
		return model
	}

	/** Rebuild the step panel DOM only when the model or the open step changes (not every frame); the model is derived in `renderFrame`. */
	function refreshSteps(model: PaymentStepModel): void {
		// The model is plain data; stringify it with the few UI bits that affect rendering (which step is open, the
		// isolate toggle, the selected session) for a cheap change check — the same pattern the found panel used.
		// NOTE: re-stringifies the whole step model every frame; trivial for the five fixed steps, but if the model
		// ever grows (per-hop rows, many found plans), hash the fields that drive the DOM instead of JSON.stringify.
		const signature = JSON.stringify({ selected, expandedStep, headingOpen, isolated: isPathIsolated(focusMode, manualIsolate), isolatedRoute, model })
		if (signature === lastStepSignature) {
			return
		}
		lastStepSignature = signature
		renderSteps(model)
	}

	/** The step that renders expanded: a still-reachable reopened `done` step, else the current step. */
	function effectiveExpanded(model: PaymentStepModel): StepId {
		if (expandedStep !== undefined) {
			const step = model.steps.find((candidate) => candidate.id === expandedStep)
			if (step !== undefined && step.phase === 'done') {
				return expandedStep
			}
		}
		return model.current
	}

	/** Rebuild the payment heading + the whole numbered step list from the model. */
	function renderSteps(model: PaymentStepModel): void {
		stepsHost.textContent = ''
		// The recorded panel leads with an unnumbered heading (the current payment, reopenable to the picker); the
		// numbered steps (Search…Outcome) follow it. A model with no heading (live mode) renders steps only.
		if (model.heading !== undefined) {
			stepsHost.append(renderHeading(model))
		}
		const open = effectiveExpanded(model)
		for (const step of model.steps) {
			stepsHost.append(renderStep(step, model, step.id === open))
		}
	}

	/**
	 * The unnumbered payment heading above the numbered steps: the current payment as its title, reopenable to the
	 * recorded-payment picker ({@link renderPaymentBody}). Styled like a step head but with no numeral and no
	 * `done`/`current`/`unreached` phase — it is informational, and the picker is always available (not gated on
	 * where the head is), exactly as the old step-1 picker was.
	 */
	function renderHeading(model: PaymentStepModel): HTMLElement {
		const row = document.createElement('div')
		row.className = `tsv-step tsv-step-heading${headingOpen ? ' tsv-step-open' : ''}`
		const head = document.createElement('button')
		head.className = 'tsv-step-head'
		const title = document.createElement('span')
		title.className = 'tsv-step-title'
		title.textContent = model.heading ?? ''
		const chevron = document.createElement('span')
		chevron.className = 'tsv-step-chevron'
		chevron.textContent = headingOpen ? '▾' : '▸'
		head.title = headingOpen ? 'Collapse the payment list.' : 'Pick a different recorded payment.'
		head.append(title, chevron)
		head.addEventListener('click', () => {
			toggleHeading()
		})
		row.append(head)
		if (headingOpen) {
			row.append(renderPaymentBody())
		}
		return row
	}

	/** One step row: a numbered header, then either its one-line summary (collapsed) or its expanded body. */
	function renderStep(step: StepLine, model: PaymentStepModel, isOpen: boolean): HTMLElement {
		const row = document.createElement('div')
		row.className = `tsv-step tsv-step-${step.phase}${isOpen ? ' tsv-step-open' : ''}`

		// Only a `done` step's header is an actionable button (reopen / collapse); current + unreached are plain.
		const reopenable = step.phase === 'done'
		const head = document.createElement(reopenable ? 'button' : 'div')
		head.className = 'tsv-step-head'
		const num = document.createElement('span')
		num.className = 'tsv-step-num'
		// The rendered numeral is `displayNumber`, not the stable logical `id` (recorded: Search="1"…Outcome="4").
		num.textContent = String(step.displayNumber)
		const title = document.createElement('span')
		title.className = 'tsv-step-title'
		title.textContent = step.title
		head.append(num, title)
		if (reopenable) {
			const chevron = document.createElement('span')
			chevron.className = 'tsv-step-chevron'
			chevron.textContent = isOpen ? '▾' : '▸'
			head.append(chevron)
			;(head as HTMLButtonElement).title = isOpen ? 'Collapse this step.' : 'Reopen this step.'
			head.addEventListener('click', () => {
				toggleStep(step.id)
			})
		}
		row.append(head)

		row.append(isOpen ? renderStepBody(step, model) : textDiv('tsv-step-summary', step.summary))
		return row
	}

	/**
	 * Dispatch the expanded body for a numbered step. The primary button is added only to the *current* step's body.
	 * There is no `case 1`: the recorded panel never puts step 1 (Payment) in the numbered list — it is the heading
	 * ({@link renderHeading} → {@link renderPaymentBody}) — and this module only ever derives in recorded mode.
	 */
	function renderStepBody(step: StepLine, model: PaymentStepModel): HTMLElement {
		const isCurrent = step.phase === 'current'
		switch (step.id) {
			case 2: {
				return renderSearchBody(model, isCurrent)
			}
			case 3: {
				return renderPathsBody(model, isCurrent)
			}
			case 4: {
				return renderSettleBody(model)
			}
			case 5: {
				return renderOutcomeBody(model, isCurrent)
			}
			default: {
				return document.createElement('div')
			}
		}
	}

	/** The recorded-payment picker (the heading's expanded body; replaces the old session dropdown). */
	function renderPaymentBody(): HTMLElement {
		const body = document.createElement('div')
		body.className = 'tsv-step-body'
		const list = document.createElement('ul')
		list.className = 'tsv-payment-list'
		for (const query of sessions) {
			const item = document.createElement('li')
			const button = document.createElement('button')
			button.className = 'tsv-payment'
			if (query.sessionCode === selected) {
				button.classList.add('tsv-payment-active')
			}
			button.textContent = paymentLabel(query)
			button.title = 'Study this recorded payment.'
			button.addEventListener('click', () => {
				selectPayment(query.sessionCode)
			})
			item.append(button)
			list.append(item)
		}
		body.append(list)
		return body
	}

	/** Step 2: the live search reach, or the terminal "No path found." with the searched depth. */
	function renderSearchBody(model: PaymentStepModel, isCurrent: boolean): HTMLElement {
		const body = document.createElement('div')
		body.className = 'tsv-step-body'
		body.append(textDiv('tsv-step-line', stepSummary(model, 2)))
		if (model.noPath !== undefined) {
			body.append(textDiv('tsv-step-note', `Searched to depth ${model.noPath.searchedDepth}.`))
			if (model.noPath.comparison !== undefined) {
				body.append(textDiv('tsv-step-note', model.noPath.comparison))
			}
		} else if (isCurrent) {
			// The search has not found a path yet; "Show paths" jumps to where it does (or to the terminal no-path
			// state if it never does). Plain playback reaches step 3 on its own; this is the paused-stepping shortcut.
			body.append(primaryButton('Show paths', 'Jump to where the search found its paths.', showPaths))
		}
		return body
	}

	/**
	 * Step 3: the routes the search found — one clickable row per **reconstructed** found route (isolate-on-select),
	 * the **chosen** (settled) route marked and driving the lift isolate, plus the voter breakdown. The found-routes
	 * list appears only once the head has reached the first `plan-found` (gated on `PaymentPathsModel.foundCount`,
	 * the same head-relative count the rest of the active-set UI uses, so scrubbing back before the first plan hides
	 * it); then it lists ALL the session's found routes (the route source is not head-gated — the shapes are a
	 * disclosed fact of the run, not a per-frame reveal). The settled-lift route still lights in place + animates
	 * through settlement independently (`foundRouteToShow` / `paint.ts`); this list is an addition, not a replacement.
	 */
	function renderPathsBody(model: PaymentStepModel, isCurrent: boolean): HTMLElement {
		const body = document.createElement('div')
		body.className = 'tsv-step-body'

		const liftRouteModel = model.paths.route // the settled lift's chosen route (header), or undefined on a no-lift run
		const found = model.paths.foundCount > 0 ? reconstructedFoundRoutes() : []

		// The chosen row: the reconstructed route whose node sequence equals the settled lift's — an exact match,
		// never "plan 0" (the world settles the SHORTEST plan, which need not be the route source's ranked winner;
		// see the `isolateRoute` doc). `undefined` on a discovery-only trace (no lift) or if nothing matched.
		const chosenIndex =
			liftRouteModel !== undefined ? found.find((r) => nodesEqual(r.route.nodes, liftRouteModel.nodes))?.index : undefined
		// A lift with no matching reconstructed row (a malformed consensus trace, or every found plan decode-failed):
		// fall back to drawing the lift's own route from the header as its "Path A" row, so the chosen route is never
		// lost — plus whatever reconstructed rows there are.
		const liftFallback = liftRouteModel !== undefined && chosenIndex === undefined

		if (found.length === 0 && !liftFallback) {
			// Not yet reached, or a discovery-only run whose plans all failed to decode: the truthful count line
			// ("N routes found" / "no paths yet") — never a "no routes" claim (the plans WERE found; see the warning).
			body.append(textDiv('tsv-step-note', stepSummary(model, 3)))
			return body
		}

		const list = document.createElement('ul')
		list.className = 'tsv-replay-routes'
		// NOTE: lists every found route; at planned sizes the live panel stays compact without capping. If a trace
		// ever returns dozens, cap the rendered rows here and add a "+N more" line (a tripwire, not needed now).
		if (liftFallback && liftRouteModel !== undefined) {
			list.append(liftRouteRow(liftRouteModel))
		}
		for (const { index, route } of found) {
			list.append(routeRow(index, route, index === chosenIndex))
		}
		body.append(list)

		// The voter-model breakdown (participants + stacked off-path + pull/equivocation/contradiction). The lift's
		// FINAL state (stable regardless of the current head). Absent on a discovery-only (no-lift) run.
		const voterSummary = selectedVoterSummary()
		if (voterSummary !== undefined) {
			const box = voterSummaryElement(voterSummary)
			if (box.childElementCount > 0) {
				body.append(box)
			}
		}

		// "Proceed with A" advances to settlement — only meaningful on a consensus trace (a lift to settle).
		if (isCurrent && liftRouteModel !== undefined) {
			body.append(primaryButton('Proceed with A', 'Advance the recorded payment to settlement.', proceedWithA))
		}
		return body
	}

	/**
	 * The fallback chosen-route row (a lift with no matching reconstructed plan): the settled lift's route straight
	 * from the header, isolate-on-select via the lift isolate — today's "Path A" behaviour, kept so a malformed
	 * consensus trace (or one whose found plans all failed to decode) never loses its chosen route.
	 */
	function liftRouteRow(route: LiftRoute): HTMLLIElement {
		const item = document.createElement('li')
		const button = document.createElement('button')
		button.className = 'tsv-replay-route tsv-replay-lift'
		const isolated = isPathIsolated(focusMode, manualIsolate)
		if (isolated) {
			button.classList.add('tsv-replay-route-active')
		}
		button.textContent = `Path A — ${plural(route.hops, 'hop')} · chosen`
		button.title = isolated ? 'Show the whole network again.' : 'Isolate the chosen path on the graph.'
		button.addEventListener('click', toggleLiftIsolate)
		item.append(button)
		return item
	}

	/**
	 * One found-route row: "Path {letter} — {n} hops" (the chosen route adds "· chosen"). Clicking isolates that
	 * route on the graph (single-selection — clearing any other); clicking the already-active row clears the
	 * isolate. The **chosen** row drives the lift isolate (the same one Focus ▸ Path / the header own); every other
	 * row drives the discovery per-plan isolate — so the two never double-light. The active class mirrors what
	 * `currentIsolate()` would return: the lift isolate wins when on, else the discovery per-plan isolate marks its
	 * own row. The per-hop terms are opaque (`unknown`), so the row shows the hop count only (ux.md keeps it light).
	 */
	function routeRow(index: number, route: DrawableRoute, isChosen: boolean): HTMLLIElement {
		const item = document.createElement('li')
		const button = document.createElement('button')
		button.className = isChosen ? 'tsv-replay-route tsv-replay-lift' : 'tsv-replay-route'
		const letter = routeLetter(index)
		const liftIsolated = isPathIsolated(focusMode, manualIsolate)
		const active = isChosen ? liftIsolated : !liftIsolated && isolatedRoute === index
		if (active) {
			button.classList.add('tsv-replay-route-active')
		}
		const hops = plural(route.hops, 'hop')
		button.textContent = isChosen ? `Path ${letter} — ${hops} · chosen` : `Path ${letter} — ${hops}`
		button.title = active ? 'Show the whole network again.' : `Isolate path ${letter} on the graph.`
		button.addEventListener('click', () => {
			if (isChosen) {
				toggleLiftIsolate()
			} else if (active) {
				isolateDiscoveryRoute(undefined)
			} else {
				isolateDiscoveryRoute(index)
			}
		})
		item.append(button)
		return item
	}

	/** Step 4: the four settle sub-phase lines as a checklist (ux.md § Step 4). */
	function renderSettleBody(model: PaymentStepModel): HTMLElement {
		const body = document.createElement('div')
		body.className = 'tsv-step-body'
		const settle = model.settle
		if (settle === undefined) {
			body.append(textDiv('tsv-step-note', 'Not started.'))
			return body
		}
		const list = document.createElement('ul')
		list.className = 'tsv-settle-checklist'
		for (const [label, key] of SETTLE_ROWS) {
			const row = document.createElement('li')
			row.className = 'tsv-settle-item'
			const labelEl = document.createElement('span')
			labelEl.className = 'tsv-settle-label'
			labelEl.textContent = label
			const valueEl = document.createElement('span')
			valueEl.className = 'tsv-settle-value'
			valueEl.textContent = settle[key]
			row.append(labelEl, valueEl)
			list.append(row)
		}
		body.append(list)
		return body
	}

	/** Step 5: the plain outcome line, the trace-carried cost, and the Save output / New payment buttons. */
	function renderOutcomeBody(model: PaymentStepModel, isCurrent: boolean): HTMLElement {
		const body = document.createElement('div')
		body.className = 'tsv-step-body'
		const outcome = model.outcome
		if (outcome === undefined) {
			body.append(textDiv('tsv-step-note', 'Pending.'))
			return body
		}
		body.append(textDiv('tsv-outcome-line', outcome.text))
		// Only the figures the trace carries (entities reached always; time-to-settle when both times are known).
		const costParts = [`${outcome.cost.entitiesReached} entities reached`]
		if (outcome.cost.timeToSettle !== undefined) {
			costParts.push(`settled in ${outcome.cost.timeToSettle} time units`)
		}
		body.append(textDiv('tsv-step-note', costParts.join(' · ')))

		const buttons = document.createElement('div')
		buttons.className = 'tsv-step-buttons'
		const save = document.createElement('button')
		save.className = 'tsv-step-action'
		save.textContent = 'Save output'
		save.title = 'Save the recorded payment (trace).'
		save.addEventListener('click', () => {
			params.saveOutput?.()
		})
		buttons.append(save)
		if (isCurrent) {
			// "New payment" reopens the heading's recorded-payment picker (the shell's start card is reached from the top bar).
			buttons.append(primaryButton('New payment', 'Pick another recorded payment.', () => {
				toggleHeading(true)
			}))
		}
		body.append(buttons)
		return body
	}

	/** The final (recorded) outcome of one session, for the step-1 picker labels; `undefined` for a no-lift run. */
	function sessionOutcome(code: string): LiftOutcome | undefined {
		const lift = index.liftFor(code)
		if (lift === undefined) {
			return undefined
		}
		return liftOutcome(timelineFor(code).deriveActiveSet(sessionEnd(code)).consensus?.decision)
	}

	/** The step-1 picker label for one recorded payment: "{from} pays {to}, {amount}" + the recorded outcome. */
	function paymentLabel(query: TraceQueryEntry): string {
		const base = `${query.from} pays ${query.to}, ${query.amount}`
		const outcome = sessionOutcome(query.sessionCode)
		// NOTE: a stalled lift reads here as "unsettled" (outcomeWord), but the collapsed step-1 summary (steps.ts
		// paymentSummary) has no settled decision to word and so appends nothing — the two diverge only for a stalled
		// trace, which no shipped sample produces. Align paymentSummary if a stalled trace ever ships.
		return outcome === undefined ? base : `${base}: ${outcomeWord(outcome)}`
	}

	/** The selected lift's final voter-model summary (stable regardless of the current head), or `undefined`. */
	function selectedVoterSummary(): LiftVoterSummary | undefined {
		if (index.liftFor(selected) === undefined) {
			return undefined
		}
		const finalConsensus = timelineFor(selected).deriveActiveSet(sessionEnd(selected)).consensus
		return finalConsensus !== undefined ? liftVoterSummary(finalConsensus) : undefined
	}

	/** The time the selected session's first plan was found, or `undefined` if none was (a true no-path run). */
	function firstPlanFoundTime(): number | undefined {
		for (const event of index.eventsForSession(selected)) {
			if (event.type === 'plan-found') {
				return event.time
			}
		}
		return undefined
	}

	/** The time the selected session's first consensus (settle) event fired, or `undefined` on a discovery-only run. */
	function firstConsensusTime(): number | undefined {
		for (const event of index.eventsForSession(selected)) {
			if ('transactionCode' in event) {
				return event.time
			}
		}
		return undefined
	}

	/** Step-2 primary: seek to where the search found its paths (or to the terminal no-path state at the end). */
	function showPaths(): void {
		pauseAndSeek(firstPlanFoundTime() ?? sessionEnd(selected))
	}

	/** Step-3 primary: seek to the start of settlement (the first consensus event), advancing toward step 4. */
	function proceedWithA(): void {
		pauseAndSeek(firstConsensusTime() ?? sessionEnd(selected))
	}

	/** Toggle isolate-on-select for the chosen lift route (step 3): dim everything but that route on the graph. */
	function toggleLiftIsolate(): void {
		// NOTE: while Focus=Path the derived `isPathIsolated` is already true, so flipping `manualIsolate` here has
		// no visible effect until Focus later leaves Path (only a camera re-fit). ux.md calls either behaviour
		// acceptable; if this proves confusing, disable this button in `renderPathsBody` while `focusMode.kind === 'path'`.
		manualIsolate = !manualIsolate
		// Single-selection: the chosen-route (lift) isolate and a discovery per-plan isolate are mutually exclusive,
		// so dropping any discovery selection here keeps `currentIsolate()` from leaving a "ghost" route behind when
		// the lift isolate is toggled back off.
		isolatedRoute = undefined
		lastStepSignature = '' // force the active-state class to repaint
		renderFrame() // repaint the overlay with / without the isolate
		// Selecting a path auto-fits to it (ux.md § Large networks: "runs … when a path is selected"); de-selecting
		// leaves the camera where it is (the user can Fit if they want the whole network back).
		if (isPathIsolated(focusMode, manualIsolate)) {
			view.fitToNodes(touchedNodeKeys(), legendBox())
		}
	}

	/**
	 * Isolate one **discovery** found-plan route by its route-source index, or clear the isolate with `undefined` —
	 * the shared body behind the public {@link ReplayControls.isolateRoute} method AND step-3's non-chosen
	 * found-route rows. `currentIsolate()` reconstructs the index precisely (a route source is always present now);
	 * an out-of-range index is a no-op. Single-selection: a discovery isolate drops any lift isolate (and vice
	 * versa), so the chosen row and a discovery row never both show active. Selecting fits the camera to the route;
	 * clearing leaves it where it is. The step-3 list marks its active row off `isolatedRoute` (in the step
	 * signature) / `manualIsolate`, so a change here repaints the panel too.
	 */
	function isolateDiscoveryRoute(routeIndex: number | undefined): void {
		if (routeIndex === undefined) {
			isolatedRoute = undefined
			if (manualIsolate) {
				manualIsolate = false
				lastStepSignature = ''
			}
			renderFrame()
			return
		}
		isolatedRoute = routeIndex
		if (manualIsolate) {
			manualIsolate = false
		}
		renderFrame()
		view.fitToNodes(touchedNodeKeys(), legendBox())
	}

	/** Reopen (or, with `forceOpen`, open) a `done` step; reopening collapses the rest (one open at a time). */
	function toggleStep(id: StepId, forceOpen = false): void {
		expandedStep = !forceOpen && expandedStep === id ? undefined : id
		headingOpen = false // a reopened step and the heading are mutually exclusive
		lastStepSignature = '' // force the list to rebuild
		const query = index.queryFor(selected)
		if (query !== undefined) {
			refreshSteps(buildStepModel(query))
		}
	}

	/**
	 * Toggle (or, with `forceOpen`, open) the payment heading's recorded-payment picker. Opening it clears any
	 * reopened step (the two are mutually exclusive); the current numbered step stays expanded below, as always.
	 */
	function toggleHeading(forceOpen = false): void {
		headingOpen = forceOpen ? true : !headingOpen
		if (headingOpen) {
			expandedStep = undefined
		}
		lastStepSignature = '' // force the list to rebuild
		const query = index.queryFor(selected)
		if (query !== undefined) {
			refreshSteps(buildStepModel(query))
		}
	}

	/** Switch the studied payment (step-1 pick): rebind that session's timeline, reset isolate + open state cleanly. */
	function selectPayment(code: string): void {
		if (code === selected) {
			return
		}
		selected = code
		isolatedRoute = undefined
		manualIsolate = false
		expandedStep = undefined
		headingOpen = false // picking a payment closes the picker; the new payment's walkthrough shows below
		lastStepSignature = ''
		onSelectionChanged()
		renderFrame()
	}

	// ── Transport wiring ──
	function setPlaying(playing: boolean): void {
		playback = playing ? play(playback) : pause(playback)
		transport.play.textContent = playing ? 'Pause' : 'Play'
		if (playing) {
			startLoop()
		} else {
			stopLoop()
		}
	}

	function startLoop(): void {
		if (rafId !== undefined) {
			return
		}
		lastTs = undefined
		const tick = (ts: number): void => {
			if (!playback.playing) {
				rafId = undefined
				return
			}
			const delta = lastTs === undefined ? 0 : ts - lastTs
			lastTs = ts
			const clockStep = advanceClock(playback.currentTime, playback.speed, delta, bounds)
			playback = seek(playback, clockStep.time)
			renderFrame()
			if (clockStep.atEnd) {
				setPlaying(false) // reached the end: auto-pause (this also clears rafId via stopLoop)
				return
			}
			rafId = requestAnimationFrame(tick)
		}
		rafId = requestAnimationFrame(tick)
	}

	function stopLoop(): void {
		if (rafId !== undefined) {
			cancelAnimationFrame(rafId)
			rafId = undefined
		}
	}

	// Transport actions shared by the bottom-bar buttons AND the shell's page-wide Space / `.` / `,` keys (the
	// public API below routes to these), so the two can never drift.
	function togglePlay(): void {
		setPlaying(!playback.playing)
	}
	function stepForwardOne(): void {
		pauseAndSeek(nextEventTimeAfter(selectedEventTimes, playback.currentTime))
	}
	function stepBackOne(): void {
		pauseAndSeek(prevEventTimeBefore(selectedEventTimes, playback.currentTime))
	}

	/** Pause then seek the head directly (the shared path for scrub / step / phase-jump / event-log click / primary). */
	function pauseAndSeek(time: number): void {
		setPlaying(false)
		playback = seek(playback, clampToBounds(time, bounds))
		renderFrame()
	}

	transport.play.addEventListener('click', togglePlay)
	transport.speed.addEventListener('change', () => {
		playback = setSpeed(playback, Number(transport.speed.value))
	})
	transport.scrub.addEventListener('input', () => {
		setPlaying(false) // scrubbing pauses; the user drives the head directly
		const fraction = Number(transport.scrub.value) / SCRUB_TICKS
		playback = seek(playback, timeAtFraction(fraction, bounds))
		renderFrame()
	})
	// Step one message: the next / prev distinct event time strictly past / before the head (clamped at the ends).
	transport.stepForward.addEventListener('click', stepForwardOne)
	transport.stepBack.addEventListener('click', stepBackOne)
	// Jump one phase: the next / prev phase boundary of the selected session (already clamped at the last/first).
	transport.stepPhaseForward.addEventListener('click', () => {
		if (selectedBoundaries !== undefined) {
			pauseAndSeek(nextPhaseBoundary(selectedBoundaries, playback.currentTime))
		}
	})
	transport.stepPhaseBack.addEventListener('click', () => {
		if (selectedBoundaries !== undefined) {
			pauseAndSeek(prevPhaseBoundary(selectedBoundaries, playback.currentTime))
		}
	})
	eventLogToggle.addEventListener('click', () => {
		logCollapsed = !logCollapsed
		applyLogCollapsed()
	})
	// Legend "Colour by" chooser: an explicit override that also drives the graph fill (via `renderFrame` → paint).
	legendSelect.addEventListener('change', () => {
		colourByOverride = legendSelect.value as ColourBy
		renderFrame()
	})
	// Legend collapse toggle: hide the rows (and the chooser) but keep them built; remembered across reloads.
	legendCollapse.addEventListener('click', () => {
		legendCollapsed = !legendCollapsed
		storeLegendCollapsed(legendCollapsed)
		applyLegendCollapsed()
	})

	onSelectionChanged() // build the bottom bar for the initial session
	// Register the graph's two click producers ONCE at mount (sigma stacks a fresh listener on every `on*Click`
	// call, so never per load/frame): a node click pins that entity, an edge click pins that exact tally (the edge
	// key, not the pair — multi-edges stay distinct). Both listeners drop when `sigma.kill()` runs on the next load.
	view.onNodeClick((key) => {
		const id = entityId(key)
		if (!Number.isNaN(id)) {
			setPinned({ kind: 'entity', entity: id })
		}
	})
	view.onEdgeClick((key) => {
		const tally = tallyOfEdgeKey(key)
		if (tally !== undefined) {
			setPinned({ kind: 'tally', tally })
		}
	})
	applyLegendCollapsed() // reflect the remembered collapse state before the first legend render
	renderFrame() // initial paint at t = min (clean empty)
	if (params.autoplay === true) {
		// A finished live run — or a sample loaded from the start card — plays itself from t = min (the plain
		// file-load path leaves it paused).
		const speed = params.autoplaySpeed
		if (speed !== undefined) {
			playback = setSpeed(playback, speed)
			// Reflect the chosen speed in the picker when it is one of the offered steps (keeps the select honest);
			// an off-list speed leaves the select at its default until the user next changes it.
			if ((SPEED_STEPS as readonly number[]).includes(speed)) {
				transport.speed.value = String(speed)
			}
		}
		setPlaying(true)
	}

	return {
		setPalette(next: Palette): void {
			palette = next
			// The legend signature does not change on a theme switch (same rows), so force it to repaint in the new
			// palette — the same force-repaint idiom `toggleLiftIsolate` uses for the step panel. The inspector panel
			// is entirely CSS-variable-driven (no palette-resolved colour in JS), so it re-themes with no repaint here.
			lastLegendSignature = ''
			renderFrame()
		},
		clearPinned,
		pinEntity(entity: number): void {
			setPinned({ kind: 'entity', entity })
		},
		pinTally(index: number): void {
			setPinned({ kind: 'tally', tally: index })
		},
		seekTo(target: SeekTarget): void {
			switch (target.kind) {
				case 'start': {
					pauseAndSeek(bounds.min)
					break
				}
				case 'end': {
					pauseAndSeek(bounds.max)
					break
				}
				case 'event': {
					const count = selectedEventTimes.length
					if (count === 0) {
						break // no events to seek to (a sessionless/degenerate trace) — leave the head where it is.
					}
					const clamped = Math.min(Math.max(target.index, 0), count - 1)
					pauseAndSeek(selectedEventTimes[clamped])
					break
				}
				case 'phase': {
					if (selectedBoundaries === undefined) {
						break
					}
					const time = phaseBoundaryTime(selectedBoundaries, target.name)
					if (time !== undefined) {
						pauseAndSeek(time) // a stage absent in this trace (promise/vote/settle) → no boundary time → no-op.
					}
					break
				}
			}
		},
		togglePlay,
		stepForward: stepForwardOne,
		stepBack: stepBackOne,
		fitToPayment(): boolean {
			const keys = touchedNodeKeys()
			if (keys.length === 0) {
				return false
			}
			view.fitToNodes(keys, legendBox())
			return true
		},
		setFocus(mode: FocusMode): void {
			focusMode = mode
			// `isPathIsolated` ORs this mode with `manualIsolate`, so leaving Path can flip the derived isolate just
			// as much as entering it can — reset the step signature on every call, not just `mode.kind === 'path'`,
			// so the step-3 "Isolate" button's active class always repaints when the derived value changes.
			lastStepSignature = ''
			renderFrame()
		},
		setFilter(criteria: FilterCriteria): FilterResult {
			filterCriteria = criteria
			renderFrame() // repaint with the new hidden set folded in (unioned with Focus, applied at all times)
			// Return the pure result so the shell's count chip updates without re-deriving. shownNodeCount/totalNodeCount
			// count ENTITIES passing the filter, ignoring Focus — so the chip reads "entities shown / entities total".
			return applyFilter({ entities: filterEntities, tallies: filterTallies, criteria })
		},
		isolateRoute(routeIndex: number | undefined): void {
			isolateDiscoveryRoute(routeIndex)
		},
		snapshot(): TsvReadoutBody | undefined {
			// No frame drawn yet ⇒ nothing to read back (the shell then reports mode `'none'`).
			if (lastSnapshotOverlay === undefined) {
				return undefined
			}
			// Live closure reads: `pinned`/`focusMode`/`playback.currentTime`/the query all read fine at access time —
			// none of them changes the overlay COLOURS the renderer drew, so reading them live (while the overlay is the
			// stashed one) is consistent. The cursor counts this session's events at or before the head.
			const events = index.eventsForSession(selected)
			const time = playback.currentTime
			const cursorIndex = events.filter((event) => event.time <= time).length
			const query = index.queryFor(selected)
			return buildTsvReadoutBody({
				overlay: lastSnapshotOverlay,
				palette,
				entityCount: index.network.entityCount,
				tallyCount: index.network.tallies.length,
				cursor: { index: cursorIndex, total: events.length, time },
				payer: query?.from ?? null,
				recipient: query?.to ?? null,
				selected: pinned ?? null,
				focus: focusMode,
				legendRows: lastSnapshotLegendRows,
			})
		},
		destroy(): void {
			stopLoop()
			view.setReplayOverlay(undefined)
			wrap.remove()
			bottomWrap.remove()
			legendPanel.remove() // the host is shared across mounts, so remove only the panel
			inspectorBody.textContent = '' // the host is shared across mounts; leave it clean for the next one
		},
	}
}

/**
 * The entity ids the current payment has touched by now, for a Focus=Payment dim: the search-reached active nodes,
 * the settlement route members, the payer/recipient (the recipient often emits no query of its own, so it is
 * added explicitly), and — when given — the chosen found route's nodes. The found-route fold is what keeps
 * Focus=Payment from dimming the recipient / final tally / interior route hops lit at `plan-found`: those are in
 * neither the active set nor consensus yet, so without it the dim fold would overwrite their green fill (ux.md §
 * Large networks item 10). The node analogue of {@link activeTouchedEdges}; mirrors the id-set `touchedNodeKeys` maps.
 */
function activeTouchedIds(active: ActiveSet, query: TraceQueryEntry | undefined, foundRoute?: IsolatedRoute): Set<number> {
	const ids = new Set<number>()
	for (const node of active.nodes) {
		ids.add(node.node)
	}
	for (const node of active.consensus?.nodes ?? []) {
		ids.add(node.node)
	}
	if (query?.from !== undefined) {
		ids.add(query.from)
	}
	if (query?.to !== undefined) {
		ids.add(query.to)
	}
	for (const id of foundRoute?.nodes ?? []) {
		ids.add(id)
	}
	return ids
}

/**
 * The tally indices the current payment has touched by now (active edges + settlement route edges, plus — when
 * given — the chosen found route's tallies) — Focus=Payment. The found-route fold adds the final tally (1843 on
 * the large sample), which no discovery event lights, so Focus does not dim it and *Fit to payment* frames it.
 */
function activeTouchedEdges(active: ActiveSet, foundRoute?: IsolatedRoute, extraTallies?: readonly number[]): Set<number> {
	const tallies = new Set<number>()
	for (const edge of active.edges) {
		tallies.add(edge.tally)
	}
	for (const edge of active.consensus?.edges ?? []) {
		tallies.add(edge.tally)
	}
	for (const tally of foundRoute?.tallies ?? []) {
		tallies.add(tally)
	}
	// Extra payment-touched tallies the active set / consensus / foundRoute do not already carry — the recipient's
	// final-hop tallies the hop fill lights from the graph in a discovery-only run (ux.md § Large networks item 10).
	for (const tally of extraTallies ?? []) {
		tallies.add(tally)
	}
	return tallies
}

/**
 * Build the undirected adjacency `core/focus.ts` needs for a Neighbourhood BFS: each tally links both its
 * endpoints. Returns a lookup `(id) => neighbour ids`. A self-loop (`a === b`) adds the id to its own list once,
 * harmless to the BFS (the visited set absorbs it). Built once per mount (the network is fixed under a mount).
 */
function buildFocusNeighbours(tallies: readonly FocusTally[]): (id: number) => Iterable<number> {
	const adjacency = new Map<number, number[]>()
	const link = (from: number, to: number): void => {
		const list = adjacency.get(from)
		if (list === undefined) {
			adjacency.set(from, [to])
		} else {
			list.push(to)
		}
	}
	for (const tally of tallies) {
		link(tally.a, tally.b)
		if (tally.a !== tally.b) {
			link(tally.b, tally.a)
		}
	}
	return (id) => adjacency.get(id) ?? []
}

/** Build the per-entity partner-count map from the network's tallies (each tally is one partner for both ends). */
function buildDegreeMap(tallies: readonly { stock: number; foil: number }[]): Map<number, number> {
	const degree = new Map<number, number>()
	for (const tally of tallies) {
		degree.set(tally.stock, (degree.get(tally.stock) ?? 0) + 1)
		degree.set(tally.foil, (degree.get(tally.foil) ?? 0) + 1)
	}
	return degree
}

/** The entity an event concerns: a discovery event's `nodeId` is an entity id; a consensus event's is a member key. */
function entityOfEvent(event: TraceEvent, resolver: LiftResolver | undefined): number | undefined {
	if ('transactionCode' in event) {
		return resolver?.entityOfMember(event.nodeId)
	}
	const id = entityId(event.nodeId)
	return Number.isNaN(id) ? undefined : id
}

/**
 * The boundary time for a named phase (the `at=<phase>` URL hook), or `undefined` when that stage is absent in this
 * trace. The names map 1:1 onto {@link PhaseBoundaries}: search → searchStart, promise → promiseStart, vote →
 * voteStart, settle → settleTime (`core/phases.ts`). An absent stage (a no-path run past search, a stalled lift past
 * promise) yields `undefined`, so `seekTo` no-ops rather than fabricating a time.
 */
function phaseBoundaryTime(boundaries: PhaseBoundaries, name: PhaseName): number | undefined {
	switch (name) {
		case 'search': {
			return boundaries.searchStart
		}
		case 'promise': {
			return boundaries.promiseStart
		}
		case 'vote': {
			return boundaries.voteStart
		}
		case 'settle': {
			return boundaries.settleTime
		}
	}
}

/** Fill the segmented-background host behind the scrub with one positioned, labelled div per present phase. */
function renderPhaseSegments(host: HTMLElement, boundaries: PhaseBoundaries | undefined, bounds: TimeBounds): void {
	host.textContent = ''
	for (const segment of phaseSegmentsOf(boundaries, bounds)) {
		const div = document.createElement('div')
		div.className = 'tsv-phase-seg'
		div.dataset.phase = segment.stage
		div.style.left = `${segment.start * 100}%`
		div.style.width = `${Math.max(0, segment.end - segment.start) * 100}%`
		div.textContent = segment.stage
		div.title = `${segment.stage} phase`
		host.append(div)
	}
}

/**
 * Render the event log (every event of the selected session, newest first) into `listEl`. Each line reads
 * `t = N — <narration>` and, on click, calls `onClick(event)` to seek there. Returns the line/event pairs so the
 * caller can move the "current event" highlight each frame by identity.
 */
function renderEventLog(
	listEl: HTMLElement,
	events: readonly TraceEvent[],
	ctx: NarrationContext,
	onClick: (event: TraceEvent) => void,
): EventLogEntry[] {
	listEl.textContent = ''
	const entries: EventLogEntry[] = []
	// Newest first: reverse (newest-emitted first) then stable-sort descending by time (ties keep that order).
	const ordered = [...events].reverse().sort((a, b) => b.time - a.time)
	for (const event of ordered) {
		const item = document.createElement('li')
		item.className = 'tsv-eventlog-item'
		const button = document.createElement('button')
		button.className = 'tsv-eventlog-line'
		button.textContent = `t = ${Math.round(event.time)} — ${narrate(event, ctx)}`
		button.title = 'Jump the timeline to this event.'
		button.addEventListener('click', () => {
			onClick(event)
		})
		item.append(button)
		listEl.append(item)
		entries.push({ el: button, event })
	}
	return entries
}

/** The voter-model breakdown element for a settled lift: participant voters + the off-path / pull / equivocation
 * / contradiction text lines. Text is the non-colour channel for a member's state (colour is the graph accent). */
function voterSummaryElement(summary: LiftVoterSummary): HTMLElement {
	const box = document.createElement('div')
	box.className = 'tsv-replay-voters'
	if (summary.participants.length > 0) {
		const ul = document.createElement('ul')
		ul.className = 'tsv-replay-voter-list'
		for (const voter of summary.participants) {
			const li = document.createElement('li')
			li.textContent = `voter ${voter.node}${voter.vote === undefined ? '' : ` — ${voteWord(voter.vote)}`}`
			ul.append(li)
		}
		box.append(ul)
	}
	if (summary.refereeOnlyCount > 0) {
		// The format carries no place for off-path referees (see the design doc's gap) — counted, not drawn.
		box.append(voterLine(`+${summary.refereeOnlyCount} off-path voter${summary.refereeOnlyCount === 1 ? '' : 's'} (stacked)`))
	}
	if (summary.pulled.length > 0) {
		box.append(voterLine(`recovered by pull: ${summary.pulled.join(', ')}`))
	}
	if (summary.equivocators.length > 0) {
		box.append(voterLine(`equivocated (emitted both faces): ${summary.equivocators.join(', ')}`))
	}
	if (summary.contradictions.length > 0) {
		box.append(voterLine(`contradiction detected: ${summary.contradictions.join(', ')}`))
	}
	return box
}

/** The human word for a vote: `C` commit-pending, `NC` no-commit. */
function voteWord(vote: 'C' | 'NC'): string {
	return vote === 'C' ? 'commit' : 'no-commit'
}

/** The badge word for an outcome — a `stalled` lift reads as **unsettled** (a tie / no settlement), never a spinner. */
function outcomeWord(outcome: LiftOutcome): string {
	return outcome === 'stalled' ? 'unsettled' : outcome
}

/** A plain text line for the voter-summary box. */
function voterLine(text: string): HTMLDivElement {
	const line = document.createElement('div')
	line.className = 'tsv-replay-voter-line'
	line.textContent = text
	return line
}

/** A filled primary action button for the current step's body (the step panel's one-primary action). */
function primaryButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
	const button = document.createElement('button')
	button.className = 'tsv-step-action tsv-primary'
	button.textContent = label
	button.title = title
	button.addEventListener('click', onClick)
	return button
}

/** A `<div>` with a class and text content (the step panel's summary / line / note cells). */
function textDiv(className: string, text: string): HTMLDivElement {
	const div = document.createElement('div')
	div.className = className
	div.textContent = text
	return div
}

/** `"n thing"` / `"n things"` — simple count pluralisation for the step-panel labels. */
function plural(n: number, singular: string): string {
	return `${n} ${n === 1 ? singular : `${singular}s`}`
}

/** Exact node-sequence equality — the step-3 chosen-route match (a settled lift route deep-equals a reconstructed
 *  found route's nodes). An exact vs-exact comparison, never inference. */
function nodesEqual(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((value, i) => value === b[i])
}
