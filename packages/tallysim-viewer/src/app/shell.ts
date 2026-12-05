/**
 * The app shell: the **top bar**, a fixed **five-region layout** for the graph modes, and a separate layout for
 * the Experiments charts, with a light/dark theme toggle.
 *
 * ── Top bar ────────────────────────────────────────────────────────────────────────────────────────
 * Left to right: the **world name** + a **`Recorded`** badge; an **Open ▾** menu (Samples / Recent / Choose
 * file(s)…); a **Save ▾** menu (Setup / Network / State / Output); the **mode tabs** (One payment | Long run |
 * Experiments); a **Help (?)** button; the theme toggle. A load-error **banner** sits in its own row under the
 * bar. The menus are built by {@link createMenu}; a single `document`-level click listener (added once at mount)
 * closes any open menu on an outside click.
 *
 * ── Five-region layout (graph modes) ─────────────────────────────────────────────────────────────────
 * One payment (and, later, Long run) use a CSS grid of five regions: a **task panel** (left, 300px), the
 * **graph** (centre), a collapsible **inspector** (right, 320px), and a full-width **bottom bar** under the
 * three. The bottom bar holds the replay transport (narration line, play/step/phase-jump/speed controls, the
 * phase-segmented timeline, and the collapsible event log — all built by `replay/controls.ts`). In this phase
 * the task panel houses the network summary and the five-step payment walkthrough (whose step 1 is the
 * recorded-payment picker; the controller drives both the task-panel section and the bottom bar off one clock).
 * The Find-entity box now lives in the top-left view toolbar, not here (see `toolbar`); the
 * inspector shows the replay controller's pinned entity/tally details (`core/inspector.ts`), or a neutral empty
 * state when nothing is pinned. Before a world is loaded the graph region instead shows a **start card**
 * (an empty-state overlay) and the chrome collapses to it — see {@link showView}. Each transitional home carries
 * a seam comment naming the later ticket that replaces it. **Experiments** keeps its own two-region layout
 * (sweep pickers + chart) — only the graph modes use the five-region grid.
 *
 * ── The one-primary-button rule + title-hint house rule ──────────────────────────────────────────────
 * Exactly one **primary button** (filled `.tsv-primary` style) is visible at any time — the next sensible
 * action — set via {@link setPrimary}, which clears the class from every other button first. House rule: every
 * control has a `title`; every disabled control's `title` says why and what enables it. In the empty state the
 * start card's "Watch a sample payment" is the one primary.
 *
 * ── The live-run tier in phase 1 ─────────────────────────────────────────────────────────────────────
 * The viewer is replay-only in phase 1 — there is no live simulation service yet. The in-browser live-run form
 * is retained but kept **mounted and hidden**; the start card's "Build a network and pay" option reveals it via
 * {@link showView}. Save ▸ Output and Save ▸ Network route through the top-bar Save menu: the shell holds
 * two closures the writers set — a loaded trace re-emits itself, and the live tier reports its saveable output /
 * network via the {@link LiveRunHost} `setSaveableOutput` / `setSaveableNetwork` callbacks.
 *
 * ── The load path ──────────────────────────────────────────────────────────────────────────────────
 * A file the developer picks (via Open ▸ Choose file(s)…) is read as text and handed to {@link indexTrace}
 * (which wraps `tallysim`'s `parseTrace`) inside a `try/catch`; a version/format error surfaces in the banner by
 * file name, never the console, and leaves the prior view intact (parsing happens before any teardown). On
 * success the shell builds the graph ({@link buildGraph}), mounts the renderer ({@link createGraphView}), and
 * starts the seeded worker layout ({@link runLayout}) off the main thread; a previous view/layout is torn down
 * first so repeated loads do not leak a sigma instance or a running worker.
 */

import { compileConditions, entityId, makeNetworkSnapshot, type Network } from 'tallysim'
import { classifyFileKind } from '../core/file-kind.js'
import { indexTrace, type TraceIndex } from '../core/trace-index.js'
import { createDeanonymiser, type Deanonymiser } from '../core/deanonymise.js'
import { buildGraph } from '../graph/model.js'
import {
	createGraphView,
	LENS_MAGNIFICATION_MAX,
	LENS_MAGNIFICATION_MIN,
	LENS_RADIUS_MAX,
	LENS_RADIUS_MIN,
	ROTATE_STEP,
	type GraphView,
} from '../graph/render.js'
import { fineLensCentre, type LensParams } from '../graph/lens.js'
import type { PixelBox } from '../graph/legend-fit.js'
import { runLayout, type LayoutController } from '../graph/layout.js'
import { mountDisabledReplayControls, mountReplayControls, type ReplayControls } from '../replay/controls.js'
import { EMPTY_TSV_BODY, TSV_VERSION, type TsvMode, type TsvReadout } from '../replay/tsv-readout.js'
import type { FocusMode } from '../core/focus.js'
import {
	initialLensGestureState,
	isShowing as lensGestureIsShowing,
	pointerEntered,
	pointerLeft,
	resetLensGesture,
	shiftDown,
	shiftUp,
	toggleSticky,
	type LensGestureState,
} from '../core/lens-state.js'
import { parseViewParams, type LensParam, type SelectTarget, type ViewParams } from '../core/view-params.js'
import { availableCriteria, type FilterCriteria, type FilterResult } from '../core/filter.js'
import { mountLiveControls, type LiveControls, type LiveRunHost, type RecordedSetup } from '../live/controls.js'
import type { ConnectionState } from '../live/service-client.js'
import { mountSweepView, type SweepView } from '../sweeps/view.js'
import { buildHelpContent } from './help-content.js'
import { SHELL_CSS } from './styles.js'
import { initialTheme, paletteFor, storeTheme, type Palette, type ThemeName } from './theme.js'
import { downloadNdjson } from '../download.js'

// The one global test hook: a read-only `window.__tsv` reporting the viewer's current colour state (installed once
// at mount, in the `// ── Init ──` block below). The repo declares no globals today, so a local ambient block is fine.
declare global {
	interface Window {
		__tsv?: TsvReadout
	}
}

/** A one-line network summary shown in the task panel after a load. */
interface NetworkSummary {
	generator: string
	entityCount: number
	tallyCount: number
	queryCount: number
}

/** A loaded trace's replay inputs, assembled once on load and handed to the replay controls. */
interface TraceContext {
	index: TraceIndex
	deanon: Deanonymiser
	conditions: ReturnType<typeof compileConditions>
}

/** Load options: the start card autoplays the commit sample slowly; a plain file load leaves it paused. */
interface LoadOpts {
	autoplay?: boolean
	autoplaySpeed?: number
}

/** The viewer's modes. Only One payment and Experiments are reachable in phase 1 (Long run needs trading). */
type ViewMode = 'one-payment' | 'long-run' | 'experiments'

/** The shell's live references — the current view, layout and replay, torn down and replaced on each load. */
interface ShellState {
	theme: ThemeName
	mode: ViewMode
	view: GraphView | undefined
	layout: LayoutController | undefined
	replay: ReplayControls | undefined
}

/** The `localStorage` key remembering whether the inspector region is collapsed (same pattern as `theme.ts`). */
const INSPECTOR_KEY = 'tallysim-viewer:inspector-collapsed'

/** `localStorage` key for the dismissed one-time camera gesture strip (moved here from `render.ts`; same key string). */
const CAMERA_HINT_STORAGE_KEY = 'tallysim-viewer:camera-hint-dismissed'

/** A plain action entry in a dropdown menu (a clickable button). */
type ActionItemSpec = { kind: 'action'; label: string; title: string; disabled?: boolean; run?: () => void }

/**
 * One entry in a dropdown menu: an {@link ActionItemSpec} button, or a submenu header. A submenu with `items`
 * lists them as indented child actions (Open ▸ Samples); with none it shows the `emptyNote` placeholder.
 */
type MenuItemSpec = ActionItemSpec | { kind: 'submenu'; label: string; title: string; emptyNote: string; items?: readonly ActionItemSpec[] }

/** A mounted dropdown menu — the container (trigger + popup) and a `close()` the shared dismiss listener calls. */
interface MenuHandle {
	container: HTMLDivElement
	close(): void
}

/** A bundled sample payment: its file under `public/samples/`, its label, a one-line pitch, and whether it autoplays. */
interface SampleSpec {
	file: string
	label: string
	blurb: string
	/** Only the headline commit sample autoplays from a card; the rest (large especially) load paused. */
	autoplay?: boolean
}

/**
 * The bundled samples that have trace files today (`public/samples/`). The start card and Open ▸ Samples offer
 * this same set; the other entries named in ux.md ("A voter signs both ways", "A long run") join as their phases
 * land and show disabled on the start card until then.
 */
const SAMPLES: Record<'commit' | 'void' | 'noPath' | 'large', SampleSpec> = {
	commit: { file: 'commit.trace.ndjson', label: 'Watch a sample payment', blurb: '30 entities. One payment is found and settles.', autoplay: true },
	void: { file: 'void.trace.ndjson', label: 'A payment that is voided', blurb: 'A refuser on the path voids the payment.' },
	noPath: { file: 'no-path.trace.ndjson', label: 'No path exists', blurb: 'The search is depth-limited; no route is found.' },
	large: { file: 'large.trace.ndjson', label: '2,000 entities', blurb: 'The same payment lost in a crowd; fit to it.' },
}

/**
 * The bundled sample a `?sample=<key>` URL parameter names (the test hook — see design.md § Test hooks). Keyed by
 * the documented URL values **and** the {@link SAMPLES} object keys, so both `?sample=no-path` (the dashed value in
 * the docs) and `?sample=noPath` (the camelCase key) reach {@link SAMPLES.noPath}; an unknown key loads nothing and
 * the shell banners a notice. The parser (`core/view-params.ts`) does not know this set, so validity is checked here.
 */
const SAMPLE_BY_URL_KEY: Record<string, SampleSpec> = {
	commit: SAMPLES.commit,
	void: SAMPLES.void,
	noPath: SAMPLES.noPath,
	'no-path': SAMPLES.noPath,
	large: SAMPLES.large,
}

/**
 * The speed the commit sample autoplays at from its card. The bundled traces now carry real per-event times — each
 * sample scenario models a constant 200 ms per-link latency (`public/samples/scenarios/*.json`), so the clock
 * advances and the payment visibly unfolds. The commit trace spans ~2000 ms of modelled time, so this 0.1×
 * multiplier plays the whole payment over ~20 s (span ÷ speed = 2000 / 0.1 = 20 000 ms), matching ux.md's "whole
 * payment in about 20 s". 0.1× is below the picker's slowest listed step (0.25×), so the speed `<select>` shows its
 * default while autoplay runs at this value (see the `autoplaySpeed` doc in `replay/controls.ts`) — intentional. The
 * other three samples load paused; they only need a non-zero span (which they now have) for scrub/step/Play to move.
 */
const AUTOPLAY_SPEED = 0.1

// NOTE: the second arg becomes `node.id`, never a class. A CSS rule in styles.ts targeting an `el(tag, 'name')`
// element must use the id selector `#name`, not `.name` — a `.name` rule silently matches nothing (this already
// bit the help overlay and the start card). Elements that need a class set it explicitly via `.className =`.
/** Create a styled element with an id, in one call. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, id?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag)
	if (id !== undefined) {
		node.id = id
	}
	return node
}

/** The human message for a caught value (a `parseTrace` version error carries a clear `.message`). */
function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err)
}

/**
 * At or above this many entities, a freshly-loaded payment preselects Focus=Payment, so the untouched crowd dims
 * from the first paint (ux.md § Large networks). A smaller network reads fine whole, so it starts Focus=Off.
 */
const FOCUS_DEFAULT_ENTITY_THRESHOLD = 300

/** Map the toolbar Focus `<select>` value to a {@link FocusMode} (the `nb-N` values carry the neighbourhood hops). */
function focusModeForSelect(value: string): FocusMode {
	switch (value) {
		case 'payment': {
			return { kind: 'payment' }
		}
		case 'path': {
			return { kind: 'path' }
		}
		case 'nb-1': {
			return { kind: 'neighbourhood', hops: 1 }
		}
		case 'nb-2': {
			return { kind: 'neighbourhood', hops: 2 }
		}
		case 'nb-3': {
			return { kind: 'neighbourhood', hops: 3 }
		}
		default: {
			return { kind: 'off' }
		}
	}
}

/** The Focus `<select>` value that reflects a {@link FocusMode} (the inverse of {@link focusModeForSelect}). */
function selectValueForMode(mode: FocusMode): string {
	switch (mode.kind) {
		case 'payment': {
			return 'payment'
		}
		case 'path': {
			return 'path'
		}
		case 'neighbourhood': {
			return `nb-${mode.hops}`
		}
		default: {
			return 'off'
		}
	}
}

/** The Focus mode a freshly-loaded payment starts in: Payment on a big network, else Off (see {@link FOCUS_DEFAULT_ENTITY_THRESHOLD}). */
function defaultFocusMode(entityCount: number): FocusMode {
	return entityCount > FOCUS_DEFAULT_ENTITY_THRESHOLD ? { kind: 'payment' } : { kind: 'off' }
}

/**
 * Magnifying-lens gesture defaults (ux.md § Large networks item 6 + § View controls). The round loupe shows while
 * `Shift` is held (momentary) or the toolbar **Lens** toggle is on (sticky). The **wheel magnifies** it (how strong
 * the local zoom is) and **Alt + wheel resizes** it — two controls, so magnification is a real knob, not fixed.
 * Both the radius and the magnification are clamped to the same renderer ranges ({@link LENS_RADIUS_MIN}/
 * {@link LENS_RADIUS_MAX}, {@link LENS_MAGNIFICATION_MIN}/{@link LENS_MAGNIFICATION_MAX}), so the ring the shell
 * draws never disagrees with the distortion the renderer applies. The whole distortion lives inside the radius now
 * (no external compression band — see `graph/lens.ts`), so the ring at `2·radius` is both the lens edge and the
 * "inside = zoomed, outside = untouched" line.
 */
const LENS_RADIUS_DEFAULT = 120 // px; the radius a fresh gesture starts at (inside [LENS_RADIUS_MIN, LENS_RADIUS_MAX])
const LENS_MAGNIFICATION_DEFAULT = 4 // the core zoom factor a fresh gesture starts at (inside the renderer's [1.5, 200] clamp)
const LENS_WHEEL_FACTOR = 1.15 // one wheel notch scales the RADIUS by this (Alt + wheel; up = larger lens)
const LENS_MAG_WHEEL_FACTOR = 1.1 // one wheel notch scales the MAGNIFICATION by this (plain wheel; up = stronger zoom)

/** Inject the shell stylesheet once (idempotent on the element id). */
function injectStyles(): void {
	if (document.getElementById('tsv-style') !== null) {
		return
	}
	const style = el('style', 'tsv-style')
	style.textContent = SHELL_CSS
	document.head.append(style)
}

/** Set the chrome CSS custom properties from a palette (the graph surface itself is the renderer's job). */
function applyChrome(palette: Palette): void {
	const root = document.documentElement.style
	root.setProperty('--tsv-surface', palette.surface)
	root.setProperty('--tsv-page', palette.pagePlane)
	root.setProperty('--tsv-text', palette.textPrimary)
	root.setProperty('--tsv-text-secondary', palette.textSecondary)
	root.setProperty('--tsv-border', palette.border)
	// The warm hover/selection accent, reused for the Activity strip's foreign-line flash (controls.ts).
	root.setProperty('--tsv-highlight', palette.highlight)
}

/** Build a labelled panel section with a title and a content host, appended to `panel`. */
function panelSection(panel: HTMLElement, title: string): HTMLDivElement {
	const section = el('div')
	const heading = el('p')
	heading.className = 'tsv-section-title'
	heading.textContent = title
	const body = el('div')
	body.className = 'tsv-field'
	section.append(heading, body)
	panel.append(section)
	return body
}

/** Build one start-card choice: a clickable card with a bold title and a muted one-line blurb. */
function startChoiceCard(title: string, blurb: string): HTMLButtonElement {
	const card = el('button')
	card.className = 'tsv-start-choice'
	const titleEl = el('span')
	titleEl.className = 'tsv-start-choice-title'
	titleEl.textContent = title
	const blurbEl = el('span')
	blurbEl.className = 'tsv-start-choice-blurb'
	blurbEl.textContent = blurb
	card.append(titleEl, blurbEl)
	return card
}

/** Render a summary into the task panel's summary host as a definition list (plain-word terms, no "query"). */
function renderSummary(host: HTMLElement, summary: NetworkSummary): void {
	host.textContent = ''
	const list = el('dl')
	const rows: [string, string][] = [
		['generator', summary.generator],
		['entities', String(summary.entityCount)],
		['tallies', String(summary.tallyCount)],
		['payments', String(summary.queryCount)],
	]
	for (const [term, value] of rows) {
		const dt = el('dt')
		dt.textContent = term
		const dd = el('dd')
		dd.textContent = value
		list.append(dt, dd)
	}
	host.append(list)
}

/**
 * Build a dropdown menu (a trigger button that toggles a popup of items). `itemsFn` is called **on each open**,
 * so the items — and their disabled state and `title` hints — always reflect the current shell state (this is
 * what keeps Save ▸ Output / Network enablement live without a separate refresh). A submenu entry renders as a
 * header plus an empty-placeholder note (the samples-open / recent tickets fill them). The caller adds the one
 * shared outside-click dismiss listener; a menu never adds a `document`/`window` listener of its own.
 */
function createMenu(label: string, title: string, itemsFn: () => readonly MenuItemSpec[]): MenuHandle {
	const container = el('div')
	container.className = 'tsv-menu'
	const trigger = el('button')
	trigger.className = 'tsv-menu-trigger'
	trigger.textContent = `${label} ▾`
	trigger.title = title
	const popup = el('div')
	popup.className = 'tsv-menu-popup'
	popup.style.display = 'none'
	container.append(trigger, popup)

	let open = false

	function close(): void {
		if (!open) {
			return
		}
		open = false
		popup.style.display = 'none'
	}

	/** Build one action-item button, wired to close the menu then run (a disabled or run-less item is inert). */
	function actionButton(item: ActionItemSpec): HTMLButtonElement {
		const button = el('button')
		button.className = 'tsv-menu-item'
		button.textContent = item.label
		button.title = item.title
		button.disabled = item.disabled === true
		const run = item.run
		if (!button.disabled && run !== undefined) {
			button.addEventListener('click', () => {
				close()
				run()
			})
		}
		return button
	}

	function rebuild(): void {
		popup.textContent = ''
		for (const item of itemsFn()) {
			if (item.kind === 'submenu') {
				const head = el('div')
				head.className = 'tsv-menu-subhead'
				head.textContent = `${item.label} ▸`
				head.title = item.title
				popup.append(head)
				// Samples carries real entries (the start-card loader); a later ticket fills Recent. No items ⇒ note.
				const children = item.items ?? []
				if (children.length === 0) {
					const note = el('div')
					note.className = 'tsv-menu-empty'
					note.textContent = item.emptyNote
					popup.append(note)
					continue
				}
				for (const child of children) {
					const button = actionButton(child)
					button.classList.add('tsv-menu-subitem')
					popup.append(button)
				}
				continue
			}
			popup.append(actionButton(item))
		}
	}

	trigger.addEventListener('click', () => {
		if (open) {
			close()
			return
		}
		rebuild()
		open = true
		popup.style.display = ''
	})

	return { container, close }
}

/** Read the stored inspector-collapsed flag (best-effort; a disabled `localStorage` must not break the app). */
function readInspectorCollapsed(): boolean {
	try {
		return localStorage.getItem(INSPECTOR_KEY) === '1'
	} catch {
		return false
	}
}

/** Persist the inspector-collapsed flag (best-effort — swallow a disabled/full `localStorage`). */
function storeInspectorCollapsed(collapsed: boolean): void {
	try {
		localStorage.setItem(INSPECTOR_KEY, collapsed ? '1' : '0')
	} catch {
		// localStorage can be disabled/full; the collapse state is non-essential, so ignore.
	}
}

/** Has the one-time camera gesture strip already been dismissed? Best-effort — a disabled `localStorage` reads as "no". */
function isCameraHintDismissed(): boolean {
	try {
		return localStorage.getItem(CAMERA_HINT_STORAGE_KEY) === '1'
	} catch {
		return false
	}
}

/** Persist the camera-strip dismissal (best-effort — a disabled `localStorage` must not break the app). */
function storeCameraHintDismissed(): void {
	try {
		localStorage.setItem(CAMERA_HINT_STORAGE_KEY, '1')
	} catch {
		// localStorage can be disabled/full; the strip reappearing next load is non-essential.
	}
}

/**
 * Mount the whole shell into `root`. Builds the top bar, the five-region graph layout and the Experiments
 * layout, wires the Open/Save menus, the file loader, the Find-entity box, Help and the theme toggle, and holds
 * the single live {@link GraphView}/{@link LayoutController} pair.
 */
export function mountShell(root: HTMLElement): void {
	injectStyles()

	const state: ShellState = { theme: initialTheme(), mode: 'one-payment', view: undefined, layout: undefined, replay: undefined }

	// The two Save closures: set by whoever last produced a saveable output / network, read live by the Save menu.
	// A loaded trace re-emits itself (output) and has no live network; the live tier reports both via its host
	// callbacks; a sample has neither. `undefined` ⇒ the matching Save item is disabled with a reason.
	let saveOutput: (() => void) | undefined
	let saveNetwork: (() => void) | undefined

	// Live-service connection state the top-bar indicator reflects (set by the live panel via `liveHost.setConnection`),
	// and the current empty/trace/build view (which decides whether the indicator shows live state, "replay", or hides).
	let liveConnection: ConnectionState = 'disconnected'
	let liveConnectionHint = ''
	let shellView: 'empty' | 'trace' | 'build' = 'empty'

	// The loaded recorded run's setup (scenario + re-serialised network + queries), or `undefined` when the current
	// view is not a rebuildable recorded run. The top-bar Run-it-live button rebuilds the world live from it.
	let recordedSetup: RecordedSetup | undefined

	// The URL view params (parsed once at mount — see the `// ── Init ──` block), held until the FIRST successful
	// replay mount consumes them (`applyPendingViewParams`, one-shot). Holding them this way means a URL with
	// `?focus=…&select=…` but no `?sample=` still takes effect when the developer opens a file manually later.
	let pendingViewParams: ViewParams | undefined

	let inspectorCollapsed = readInspectorCollapsed()

	// ── Magnifying-lens gesture state (phase-3; ux.md § Large networks item 6) ──
	// The lens shows while `Shift` is held (momentary) OR the toolbar Lens toggle is on (sticky), the pointer is over
	// the graph, a graph mode is active and WebGL is available — the on/off/sticky/eligibility decision is the pure
	// `core/lens-state.ts` state machine (`lensGesture`); `lensEligible()`/`lensShowing()` below combine it with the
	// shell-only "is WebGL even showing" check. `lensCentre` is the cursor position in viewport px relative to the
	// graph container (what `GraphView.setLens` expects). `lensRadius` (Alt + wheel) and `lensMagnification` (plain
	// wheel) are both session-persistent: plain closure `let`s that survive a load and a mode switch (neither
	// `teardown` nor `clearLens` resets them), so the developer's last loupe strength/size is remembered for the
	// session. All of these vanish with the closure on unmount; the only persistent DOM is the ring (a shell
	// sibling, cleared on teardown).
	let lensGesture: LensGestureState = initialLensGestureState
	let lensCentre: { x: number; y: number } | undefined
	let lensRadius = LENS_RADIUS_DEFAULT
	let lensMagnification = LENS_MAGNIFICATION_DEFAULT
	// ── Fine-aiming mode (held `Ctrl`; ticket 9.47) ──
	// While the lens shows AND `Ctrl` is held, the lens centre (the ring, the aiming point) creeps at `1/magnification`
	// of the pointer instead of tracking it 1:1, so the magnified content drifts under the aim at ~normal pointer speed
	// and the developer can settle the ring on ONE entity at a high magnification. `lensFine` tracks the Ctrl hold;
	// `lensPrevPointer` is the raw pointer at the last move, to compute each move's delta. Both reset on blur/teardown/
	// mode switch. Because the centre then diverges from the OS cursor, fine-mode clicks are resolved at the centre via
	// `view.pickAt` (sigma's native click fires at the OS cursor), and the OS cursor is hidden over the graph.
	let lensFine = false
	let lensPrevPointer: { x: number; y: number } | undefined

	// ── Top bar ──
	const app = el('div', 'tsv-app')
	const topbar = el('div', 'tsv-topbar')

	const worldbar = el('div', 'tsv-worldbar')
	const worldName = el('h1', 'tsv-world')
	worldName.textContent = 'TallySim Viewer'
	const badge = el('span', 'tsv-badge')
	badge.textContent = 'Recorded'
	badge.title = 'A recorded run: its controls replay what was recorded.'
	badge.style.display = 'none'
	// Shown only for a recorded run (next to the badge, where ux.md points the "Press Run it live" hint): rebuilds
	// the recorded world live so the developer can change it and watch it unfold for real.
	const runItLiveButton = el('button', 'tsv-runlive')
	runItLiveButton.type = 'button'
	runItLiveButton.textContent = 'Run it live'
	runItLiveButton.style.display = 'none'
	worldbar.append(worldName, badge, runItLiveButton)

	// A hidden file input reused by Open ▸ Choose file(s)… (the only wired Open action in phase 1).
	const fileInput = el('input', 'tsv-file')
	fileInput.type = 'file'
	fileInput.accept = '.ndjson,.jsonl,.json,.txt,application/json'
	fileInput.style.display = 'none'

	const menus: MenuHandle[] = []
	const openMenu = createMenu('Open', 'Open a sample, a recent file, or choose files.', () => [
		{
			kind: 'submenu',
			label: 'Samples',
			title: 'Bundled sample payments.',
			emptyNote: '(none yet)',
			items: [sampleMenuItem(SAMPLES.commit), sampleMenuItem(SAMPLES.void), sampleMenuItem(SAMPLES.noPath), sampleMenuItem(SAMPLES.large)],
		},
		{ kind: 'submenu', label: 'Recent', title: 'Recently opened files (added by a later ticket).', emptyNote: '(none yet)' },
		{ kind: 'action', label: 'Choose file(s)…', title: 'Open a trace file from disk.', run: () => fileInput.click() },
	])
	const saveMenu = createMenu('Save', 'Save the setup, network, state, or output.', () => [
		{ kind: 'action', label: 'Setup', title: 'Phase 4.', disabled: true },
		{
			kind: 'action',
			label: 'Network',
			title: saveNetwork === undefined ? 'Build a network to save it.' : 'Save the network (entities and tallies).',
			disabled: saveNetwork === undefined,
			run: () => saveNetwork?.(),
		},
		{ kind: 'action', label: 'State', title: 'Phase 4.', disabled: true },
		{
			kind: 'action',
			label: 'Output',
			title: saveOutput === undefined ? 'Nothing recorded yet.' : 'Save the recorded output (trace).',
			disabled: saveOutput === undefined,
			run: () => saveOutput?.(),
		},
	])
	menus.push(openMenu, saveMenu)

	const modeTabs = el('div', 'tsv-mode')
	const tabOne = el('button', 'tsv-mode-one')
	tabOne.textContent = 'One payment'
	tabOne.title = 'Study one payment: watch it find a path and settle.'
	const tabLong = el('button', 'tsv-mode-long')
	tabLong.textContent = 'Long run'
	tabLong.title = 'Needs a world with trading (phase 6).'
	tabLong.disabled = true // inert in phase 1: a disabled button cannot be activated by click or keyboard Enter.
	const tabExperiments = el('button', 'tsv-mode-experiments')
	tabExperiments.textContent = 'Experiments'
	tabExperiments.title = 'Charts of checked-in experiment outputs.'
	modeTabs.append(tabOne, tabLong, tabExperiments)

	const rightGroup = el('div', 'tsv-topbar-right')
	// Live-service connection indicator (seam #3). Its meaning depends on the current view: the live connection
	// state in build mode, a neutral "replay" when a saved output is open, hidden in the empty state.
	const connIndicator = el('span', 'tsv-conn')
	connIndicator.style.display = 'none'
	const helpButton = el('button', 'tsv-help-button')
	helpButton.textContent = '?'
	helpButton.title = 'Show all controls and the legend.'
	const themeButton = el('button', 'tsv-theme')
	themeButton.title = 'Switch between the light and dark theme.'
	rightGroup.append(connIndicator, helpButton, themeButton)

	topbar.append(worldbar, openMenu.container, saveMenu.container, modeTabs, rightGroup, fileInput)

	// ── Load-error banner (its own row under the top bar) ──
	const banner = el('div', 'tsv-banner')
	banner.style.display = 'none'

	// ── Body: the five-region graph layout, and the Experiments layout ──
	const body = el('div', 'tsv-body')

	const graphLayout = el('div', 'tsv-graph-layout')
	const taskPanel = el('div', 'tsv-task-panel')
	const graph = el('div', 'tsv-graph')

	// Inspector region: a collapsible right-hand details panel. The replay controller renders `core/inspector.ts`'s
	// derived content for the pinned entity/tally into `inspectorBody` on a pinned selection (graph click, event-log
	// line or Balances row), re-derived each frame at the head; nothing pinned shows a neutral empty state.
	const inspector = el('div', 'tsv-inspector')
	const inspectorHeader = el('div', 'tsv-inspector-header')
	const inspectorTitle = el('span', 'tsv-inspector-title')
	inspectorTitle.className = 'tsv-section-title'
	inspectorTitle.textContent = 'Inspector'
	const inspectorToggle = el('button', 'tsv-inspector-toggle')
	const inspectorBody = el('div', 'tsv-inspector-body')
	inspectorHeader.append(inspectorTitle, inspectorToggle)
	inspector.append(inspectorHeader, inspectorBody)

	// Bottom bar region: the replay controller fills it with the narration line, the transport (play / step /
	// phase-jump / speed / phase-segmented timeline) and the collapsible event log. `controls.ts` owns both this
	// region and the task-panel Playback section below off one shared clock; the five-step task panel that reshapes
	// the Playback section is the sibling `tallysim-viewer-task-steps`.
	const bottomBar = el('div', 'tsv-bottombar')

	// Legend-panel host: an overlay sharing the graph grid cell, holding `controls.ts`'s bottom-left legend panel. It
	// is a SIBLING of the graph (a child of graphLayout in the `graph` cell), NOT a child of the renderer host, so
	// `teardown()`'s `graph.textContent = ''` can never wipe it; the replay controller mounts its panel into it.
	const legendHost = el('div', 'tsv-legend-host')

	/**
	 * The legend panel's current pixel footprint (zero-sized when none is mounted, e.g. no payment loaded), for
	 * `GraphView.fit`'s legend-aware padding (`legend-fit.ts`) — a whole-network Fit never knows about the legend
	 * on its own, since `legendHost` is a shell/replay-panel concern, not the renderer's.
	 */
	function legendBox(): PixelBox {
		const panel = legendHost.querySelector('.tsv-legend-panel')
		if (panel === null) {
			return { width: 0, height: 0 }
		}
		const rect = panel.getBoundingClientRect()
		return { width: rect.width, height: rect.height }
	}

	// ── Start card (empty state) ──
	// The first screen before any world is loaded. It is a SIBLING of the graph (a child of graphLayout in the
	// `graph` grid cell), NOT a child of `graph`, so `teardown()`'s `graph.textContent = ''` can never remove it.
	// `showView` shows it only in the empty state; `tsv-empty` on the layout collapses the grid to this one cell.
	const startCard = el('div', 'tsv-start-card')
	startCard.style.display = 'none' // `showView('empty')` reveals it at init.

	const startHeadline = el('p', 'tsv-start-headline')
	startHeadline.textContent = 'See how payments find their way across a network of tallies.'

	const startCards = el('div', 'tsv-start-cards')
	const watchCard = startChoiceCard(SAMPLES.commit.label, SAMPLES.commit.blurb)
	watchCard.title = 'Load a 30-entity sample payment and play it.'
	const buildCard = startChoiceCard('Build a network and pay', 'Pick a size, generate, then choose who pays.')
	buildCard.title = 'Build a network in the browser and run a payment on it.'
	const openCard = startChoiceCard('Open a file', 'setup, network, state or output')
	openCard.title = 'Open a trace file from disk.'
	startCards.append(watchCard, buildCard, openCard)

	// More samples: enabled entries load their trace (wired here); the not-yet-built ones show disabled with a
	// why-hint. The handler for the drop hint below lands in the sibling ticket `tallysim-viewer-drop-open`.
	const startSampleLink = (spec: SampleSpec): HTMLButtonElement => {
		const link = el('button')
		link.className = 'tsv-start-link'
		link.textContent = spec.label
		link.title = spec.blurb
		link.addEventListener('click', () => {
			loadSampleFile(spec)
		})
		return link
	}
	const startDisabledLink = (label: string): HTMLButtonElement => {
		const link = el('button')
		link.className = 'tsv-start-link'
		link.textContent = label
		link.disabled = true
		link.title = 'Joins in a later phase.'
		return link
	}
	const startMore = el('div', 'tsv-start-more')
	const moreLabel = el('span', 'tsv-start-more-label')
	moreLabel.textContent = 'More samples:'
	startMore.append(
		moreLabel,
		startSampleLink(SAMPLES.void),
		startSampleLink(SAMPLES.noPath),
		startSampleLink(SAMPLES.large),
		startDisabledLink('A voter signs both ways'),
		startDisabledLink('A long run (1 year, 500 entities)'),
	)

	const startDrop = el('p', 'tsv-start-drophint')
	startDrop.textContent = '…or drop a file anywhere on this page.'

	startCard.append(startHeadline, startCards, startMore, startDrop)

	// ── View toolbar (top-left over the graph): camera buttons, the moved Find box, phase-3 Focus/Filter/Lens stubs ──
	// A SIBLING of the graph (a child of graphLayout in the `graph` cell), NOT a child of the renderer host, so
	// `teardown()`'s `graph.textContent = ''` can never wipe it (the same pattern as `legendHost`/`startCard`). The
	// host also holds the one-time camera strip (built at init by `buildCameraStrip`), so hiding this one host in the
	// empty state hides both the toolbar and the strip.
	const toolbarHost = el('div', 'tsv-toolbar-host')
	const toolbar = el('div')
	toolbar.className = 'tsv-toolbar' // a class, not an id: styles.ts selects `.tsv-toolbar` (incl. `pointer-events: auto`)

	// Find box, moved here from the task panel: the input plus its inline miss note stacked under it.
	const searchInput = el('input', 'tsv-search')
	searchInput.type = 'text'
	searchInput.placeholder = 'Find: entity id'
	searchInput.title = 'Highlight and centre an entity by its id.'
	const searchMiss = el('div', 'tsv-search-miss')
	const findGroup = el('div')
	findGroup.className = 'tsv-toolbar-find' // a class, not an id: styles.ts selects `.tsv-toolbar-find`
	findGroup.append(searchInput, searchMiss)

	const toolbarButton = (label: string, title: string, ariaLabel: string, run: () => void): HTMLButtonElement => {
		const button = el('button')
		button.className = 'tsv-toolbar-button'
		button.textContent = label
		button.title = title
		button.setAttribute('aria-label', ariaLabel)
		button.addEventListener('click', run)
		return button
	}
	const toolbarSeparator = (): HTMLSpanElement => {
		const sep = el('span')
		sep.className = 'tsv-toolbar-sep'
		return sep
	}

	// The large-network **Focus** control (ux.md § Large networks item 1): dim or hide the part of the payment the
	// developer is not studying, so a payment on a 2,000-entity network reads like one on 30. A native <select>
	// (keyboard-accessible); the Neighbourhood hop sub-choice is an <optgroup>. The pure rule is `core/focus.ts`;
	// the replay controller folds it into the overlay. House rule: each option's `title` says what enables it.
	const addFocusOption = (parent: HTMLElement, value: string, label: string, title?: string): void => {
		const option = el('option')
		option.value = value
		option.textContent = label
		if (title !== undefined) {
			option.title = title
		}
		parent.append(option)
	}
	const focusGroup = el('label')
	focusGroup.className = 'tsv-toolbar-focus-group'
	const focusLabel = el('span')
	focusLabel.textContent = 'Focus'
	const focusSelect = el('select')
	focusSelect.className = 'tsv-toolbar-select'
	focusSelect.title = 'Dim or hide the part of the payment you are not studying.'
	addFocusOption(focusSelect, 'off', 'Off')
	addFocusOption(focusSelect, 'payment', 'Payment', 'Loads once a payment is on screen.')
	addFocusOption(focusSelect, 'path', 'Path', 'Pick a path in step 3 first.')
	const focusNeighbourhood = el('optgroup')
	focusNeighbourhood.label = 'Neighbourhood'
	focusNeighbourhood.title = 'Select an entity first.'
	addFocusOption(focusNeighbourhood, 'nb-1', '1 hop', 'Select an entity first.')
	addFocusOption(focusNeighbourhood, 'nb-2', '2 hops', 'Select an entity first.')
	addFocusOption(focusNeighbourhood, 'nb-3', '3 hops', 'Select an entity first.')
	focusSelect.append(focusNeighbourhood)
	focusSelect.addEventListener('change', () => {
		state.replay?.setFocus(focusModeForSelect(focusSelect.value))
	})
	focusGroup.append(focusLabel, focusSelect)

	// The large-network **Filter** control (ux.md § Large networks item 3): hide everything but the entities and
	// tallies the developer picks. A dropdown (a "Filter ▾" trigger + a popup of labelled number-input rows) and a
	// count chip with a clear (×) button. Phase 3 offers only the two structural criteria the loaded network always
	// carries (Tallies ≥ N, Capacity ≥ X); `availableCriteria` gates a profile row until profiles exist (phase 4). The
	// pure rule is `core/filter.ts`; the replay controller folds its hidden set into the overlay, unioned with Focus.
	// The whole group lives in the toolbar host, which survives teardown, so a "showing 0 of N" empty graph never
	// strands the chip + clear off-screen. House rule: every control has a `title`.
	const filterGroup = el('div')
	filterGroup.className = 'tsv-toolbar-filter-group'
	const filterTrigger = el('button')
	filterTrigger.className = 'tsv-toolbar-button'
	filterTrigger.textContent = 'Filter ▾'
	filterTrigger.title = 'Hide everything but the entities and tallies you pick.'
	const filterPopup = el('div')
	filterPopup.className = 'tsv-filter-popup'
	filterPopup.style.display = 'none'

	// One labelled number-input row (min 0; an empty input means that criterion is OFF, never a 0 threshold).
	const filterNumberRow = (labelText: string, step: string, title: string): HTMLInputElement => {
		const row = el('label')
		row.className = 'tsv-filter-row'
		const span = el('span')
		span.textContent = labelText
		const input = el('input')
		input.type = 'number'
		input.min = '0'
		input.step = step
		input.title = title
		row.append(span, input)
		filterPopup.append(row)
		return input
	}

	// Build the rows from the criteria the loaded data supports (phase 3: minTallies, minCapacity). Keyed by id so the
	// handlers read them back; a profile row joins here keyed off its id once `hasProfiles` flips in phase 4.
	const filterInputs = new Map<string, HTMLInputElement>()
	for (const id of availableCriteria({ hasProfiles: false })) {
		switch (id) {
			case 'minTallies': {
				filterInputs.set(id, filterNumberRow('Tallies ≥', '1', 'Hide entities with fewer than this many tallies.'))
				break
			}
			case 'minCapacity': {
				filterInputs.set(id, filterNumberRow('Capacity ≥', 'any', 'Hide tallies whose total capacity is below this.'))
				break
			}
			default: {
				// 'profile' (phase 4) carries no number-input row; its control lands with the `hasProfiles` channel.
				break
			}
		}
	}

	// The count chip: "showing M of N" + a clear (×) button, shown only while a filter is active.
	const filterChip = el('div')
	filterChip.className = 'tsv-filter-chip'
	filterChip.style.display = 'none'
	const filterChipText = el('span') // styled via the parent `.tsv-filter-chip`; held by this JS ref, needs no id/class.
	const filterChipClear = el('button')
	filterChipClear.className = 'tsv-filter-chip-clear'
	filterChipClear.textContent = '×'
	filterChipClear.title = 'Clear the filter (the graph returns to Focus-only visibility).'
	filterChipClear.setAttribute('aria-label', 'Clear filter')
	filterChip.append(filterChipText, filterChipClear)

	filterGroup.append(filterTrigger, filterPopup, filterChip)

	/** Read both inputs into a FilterCriteria — an empty input omits its field (never a 0 threshold). */
	const readFilterCriteria = (): FilterCriteria => {
		const criteria: FilterCriteria = {}
		const tallies = filterInputs.get('minTallies')?.value.trim() ?? ''
		if (tallies !== '') {
			criteria.minTallies = Number(tallies)
		}
		const capacity = filterInputs.get('minCapacity')?.value.trim() ?? ''
		if (capacity !== '') {
			criteria.minCapacity = Number(capacity)
		}
		return criteria
	}

	/** Reflect a filter result in the count chip: "showing M of N" while active, hidden otherwise. */
	const updateFilterChip = (result: FilterResult | undefined): void => {
		if (result === undefined || !result.active) {
			filterChip.style.display = 'none'
			return
		}
		filterChipText.textContent = `showing ${result.shownNodeCount.toLocaleString()} of ${result.totalNodeCount.toLocaleString()}`
		filterChip.style.display = ''
	}

	/** Push the current inputs to the replay controller and refresh the chip from its returned result. */
	const applyFilterFromInputs = (): void => {
		updateFilterChip(state.replay?.setFilter(readFilterCriteria()))
	}

	/** Clear the filter: reset both inputs, tell the controller, hide the chip. Visibility returns to Focus-only. */
	const clearFilter = (): void => {
		for (const input of filterInputs.values()) {
			input.value = ''
		}
		state.replay?.setFilter({})
		filterChip.style.display = 'none'
	}

	/**
	 * Realign the Filter chrome to "no filter" (inputs empty, chip + popup hidden) to match a **freshly mounted**
	 * replay, whose `filterCriteria` always starts `{}`. Called on every fresh mount — a file load (via
	 * {@link renderNetwork}) and a live-run start (via `liveHost.mountReplay`) — so the toolbar never shows a stale
	 * threshold the new replay isn't applying. Purely DOM; the fresh replay already carries the empty criteria.
	 */
	const resetFilterUi = (): void => {
		for (const input of filterInputs.values()) {
			input.value = ''
		}
		filterChip.style.display = 'none'
		filterPopup.style.display = 'none'
	}

	for (const input of filterInputs.values()) {
		input.addEventListener('input', applyFilterFromInputs)
	}
	filterChipClear.addEventListener('click', clearFilter)
	filterTrigger.addEventListener('click', () => {
		filterPopup.style.display = filterPopup.style.display === 'none' ? '' : 'none'
	})
	// Close the popup on an outside click via the shared menu-dismiss listener (added once at mount; it reads `menus`
	// live). A click inside the group (the trigger, an input, the chip) is `contains`ed, so it leaves the popup open.
	menus.push({ container: filterGroup, close: () => { filterPopup.style.display = 'none' } })

	// The large-network **Lens** control (ux.md § Large networks item 6): a sticky toggle for the magnifying loupe.
	// A click gives a lens that stays on and follows the cursor (sticky); holding `Shift` gives the same lens
	// momentarily (both wired page-wide below). The wheel magnifies the active lens; Alt + wheel resizes it. The
	// pressed/filled look + the live `title` are kept by `updateLensButton`. House rule: a title that says what it does.
	const lensButton = toolbarButton(
		'Lens',
		'Magnify a dense area: click for a lens that stays on, or hold Shift for a momentary one. Hold Ctrl to aim finely. Wheel magnifies; Alt + wheel resizes.',
		'Toggle magnifying lens',
		() => toggleStickyLens(),
	)
	lensButton.setAttribute('aria-pressed', 'false')

	// Order from ux.md § View controls: [+] [-] [Fit] [Fit to payment] [Rotate L] [Rotate R] [Reset] | Find | Focus/Filter/Lens.
	toolbar.append(
		toolbarButton('+', 'Zoom in.', 'Zoom in', () => state.view?.zoomIn()),
		toolbarButton('−', 'Zoom out.', 'Zoom out', () => state.view?.zoomOut()),
		toolbarButton('Fit', 'Fit the whole network.', 'Fit to graph', () => state.view?.fit(legendBox())),
		toolbarButton('Fit to payment', 'Frame the entities the payment has reached.', 'Fit to payment', () => fitToPayment()),
		toolbarButton('Rotate L', 'Rotate left.', 'Rotate left', () => state.view?.rotate(-ROTATE_STEP)),
		toolbarButton('Rotate R', 'Rotate right.', 'Rotate right', () => state.view?.rotate(ROTATE_STEP)),
		toolbarButton('Reset', 'Reset the view (fit, unrotated).', 'Reset view', () => state.view?.reset()),
		toolbarSeparator(),
		findGroup,
		toolbarSeparator(),
		focusGroup,
		filterGroup,
		lensButton,
	)
	toolbarHost.append(toolbar)

	// "Arranging network…" indicator (ux.md § Large networks item 4): a small, non-blocking overlay shown over the
	// graph from the moment a seeded layout starts until it settles. A SIBLING of the graph (in the `graph` grid
	// cell), NOT a child of the renderer host, so `teardown()`'s `graph.textContent = ''` never removes it; the graph
	// stays interactive underneath (ForceAtlas2 runs in a worker). Hidden until a load shows it.
	const arranging = el('div', 'tsv-arranging')
	arranging.textContent = 'Arranging network…'
	arranging.style.display = 'none'
	arranging.setAttribute('aria-live', 'polite')

	// Lens ring host (ux.md § Large networks item 6): the faint round outline that follows the cursor while the
	// magnifying lens is active, so the user sees the lens edge. A SIBLING of the graph cell (grid-area: graph), NOT a
	// child of the renderer host, so `teardown()`'s `graph.textContent = ''` can never remove it (the same pattern as
	// `legendHost`/`toolbarHost`); the host passes pointer events through and clips the ring at the graph edge. The
	// ring is hidden until a gesture shows it; `refreshLens` sizes and positions it.
	const lensHost = el('div', 'tsv-lens-host')
	const lensRing = el('div')
	lensRing.className = 'tsv-lens-ring'
	lensRing.style.display = 'none'
	lensHost.append(lensRing)

	graphLayout.append(taskPanel, graph, inspector, bottomBar, startCard, legendHost, toolbarHost, arranging, lensHost)

	// Experiments keeps its own two-region layout (sweep pickers + chart), NOT the five-region grid.
	const experimentsLayout = el('div', 'tsv-experiments-layout')
	const sweepControls = el('div', 'tsv-sweep-controls')
	const chart = el('div', 'tsv-chart')
	experimentsLayout.append(sweepControls, chart)

	body.append(graphLayout, experimentsLayout)
	app.append(topbar, banner, body)
	root.append(app)

	// ── Help overlay ──
	// Content (the controls table + the full legend) is built by `help-content.ts` and kept current for the live
	// palette by `applyTheme` below, which rebuilds `helpBody` on every theme switch (including at init) — so it
	// is ready before Help is first opened, and repaints if the theme changes while it is open. The page-wide `?`
	// (toggle Help) and `Esc` (clear selection) keys are bound by the window `keydown` listener below; here only
	// the Help button and the overlay's own close/backdrop.
	const helpOverlay = el('div', 'tsv-help-overlay')
	helpOverlay.style.display = 'none'
	const helpPanel = el('div', 'tsv-help-panel')
	const helpHeader = el('div', 'tsv-help-header')
	const helpTitle = el('span', 'tsv-help-title')
	helpTitle.className = 'tsv-section-title'
	helpTitle.textContent = 'Help'
	const helpClose = el('button', 'tsv-help-close')
	helpClose.textContent = '×'
	helpClose.title = 'Close help.'
	helpHeader.append(helpTitle, helpClose)
	const helpBody = el('div', 'tsv-help-body')
	helpPanel.append(helpHeader, helpBody)
	helpOverlay.append(helpPanel)
	app.append(helpOverlay)

	// ── Task panel: transitional homes for the existing controls (each with the ticket that relocates it) ──

	// Network summary (keep: "network" is an allowed screen word).
	const summaryHost = panelSection(taskPanel, 'Network')
	summaryHost.id = 'tsv-summary'

	// Find entity: the box now lives in the top-left view toolbar (built above), not the task panel — see `toolbar`.

	// Playback: the five-step payment walkthrough renders here (the transport itself lives in the bottom bar).
	// The replay controller drives both regions; it is disabled until a trace with sessions is loaded. The step
	// panel binds to `core/steps.ts`; the recorded-payment picker (step 1) replaces the old session dropdown.
	const replayHost = panelSection(taskPanel, 'Playback')
	state.replay = mountDisabledReplayControls(replayHost, bottomBar, legendHost, inspectorBody)

	// Live-run form: kept mounted but hidden in phase 1 (the viewer is replay-only; no simulation service yet).
	// The start card's "Build a network and pay" option reveals it via `showView('build')`.
	const liveSubPanel = el('div', 'tsv-source-live')
	liveSubPanel.style.display = 'none'
	taskPanel.append(liveSubPanel)

	// ── Sweep view (Experiments): its own panel controls + the chart container. ──
	const sweepView: SweepView = mountSweepView({ panelHost: sweepControls, chartHost: chart, palette: paletteFor(state.theme) })

	function setBanner(message: string): void {
		banner.textContent = message
		banner.style.display = message === '' ? 'none' : ''
	}

	function setWorldName(name: string): void {
		worldName.textContent = name
	}

	/**
	 * Show/hide the `Recorded` badge and its sibling Run-it-live button. Leaving the recorded view (`false`) also
	 * clears the stashed {@link recordedSetup}. The button is enabled only when a rebuildable setup is in hand — an
	 * older/opaque or zero-event output leaves `recordedSetup` undefined, so the button shows disabled with a reason.
	 *
	 * Ordering contract: assemble `recordedSetup` BEFORE calling `setRecorded(true)` — this reads it for enablement
	 * and never clears it (only `false` clears).
	 */
	function setRecorded(recorded: boolean): void {
		badge.style.display = recorded ? '' : 'none'
		if (!recorded) {
			recordedSetup = undefined
		}
		runItLiveButton.style.display = recorded ? '' : 'none'
		const rebuildable = recordedSetup !== undefined
		runItLiveButton.disabled = !rebuildable
		runItLiveButton.title = rebuildable
			? 'Rebuild this recorded run as a live one you can change.'
			: 'This recording can’t be rebuilt live — its setup is unavailable (saved by an older version, or a zero-event run).'
	}

	/**
	 * Make `button` the single primary action — clear `.tsv-primary` from every other shell button first, so
	 * exactly one filled primary is ever visible. (The start-card primary is applied by the samples-open ticket.)
	 */
	function setPrimary(button: HTMLButtonElement): void {
		for (const other of app.querySelectorAll<HTMLButtonElement>('button.tsv-primary')) {
			other.classList.remove('tsv-primary')
		}
		button.classList.add('tsv-primary')
	}

	/** Show/hide the "Arranging network…" overlay (the one persistent element — there is nothing to stack). */
	function showArranging(on: boolean): void {
		arranging.style.display = on ? '' : 'none'
	}

	function teardown(): void {
		// Clear the magnifying lens before the view is destroyed, and hide the ring (a shell sibling the view teardown
		// cannot touch), so a load leaves no lingering distortion, ring, or captured wheel (the wheel only intercepts
		// while the lens shows). Sticky/Shift state resets only on a mode switch (clearLens); a same-mode reload keeps
		// the toggle, and the lens reappears on the next mousemove over the fresh graph.
		state.view?.setLens(undefined)
		lensRing.style.display = 'none'
		lensGesture = pointerLeft(lensGesture)
		lensPrevPointer = undefined
		graph.classList.remove('tsv-lens-fine') // the graph element survives teardown; drop a stale cursor-none state
		state.replay?.destroy()
		state.replay = undefined
		state.layout?.stop()
		state.layout = undefined
		state.view?.destroy()
		state.view = undefined
		graph.textContent = ''
		// Clear any indicator a prior (possibly aborted) load left showing, so two loads never stack it; the new
		// load's layout re-shows it below. teardown() runs at the head of renderNetwork, before the new runLayout.
		showArranging(false)
	}

	/**
	 * Build the graph + renderer for `network`, mount a **disabled** replay panel as the default, and return the
	 * new view. Tears down any prior view/layout/replay first. This is the rendering half both the file path and
	 * the live-run driver share; a caller that has a trace (or a finished live run) then calls {@link setReplay}.
	 */
	function renderNetwork(network: Network, summary: NetworkSummary): GraphView | undefined {
		teardown()
		const built = buildGraph(network)
		const view = createGraphView(graph, built, paletteFor(state.theme))
		state.view = view
		if (view.webglAvailable) {
			// Show "Arranging network…" while the seeded ForceAtlas2 relaxation settles; hide it on `onSettled`
			// (which `layout.ts` guarantees fires — immediately for an edgeless graph, else at its capped time
			// budget — so the indicator can never strand). A trivially-settled graph may only flash it; fine.
			const layout = runLayout(built, { seed: network.meta.seed })
			state.layout = layout
			showArranging(true)
			layout.onSettled(() => showArranging(false))
			// A magnifying lens engaged while the layout was still relaxing froze its normalisation against a
			// transient extent (ticket 9.67); re-freeze from the now-stable positions so it self-corrects instead
			// of needing a manual toggle-off/on.
			layout.onSettled(() => state.view?.resyncLensFraming())
		}
		state.replay = mountDisabledReplayControls(replayHost, bottomBar, legendHost, inspectorBody)
		renderSummary(summaryHost, summary)
		searchInput.value = ''
		searchMiss.textContent = ''
		focusSelect.value = 'off' // no payment loaded ⇒ Focus rests Off; the disabled panel no-ops setFocus anyway.
		// A loaded trace is a fresh world ⇒ Filter starts empty (the fresh replay mount starts with filterCriteria = {}).
		// Criteria otherwise survive a theme toggle (the overlay is rebuilt each frame), so only a fresh mount resets them.
		resetFilterUi()
		return view
	}

	/** Replace the replay panel (destroying the prior one) without touching the current view. */
	function setReplay(buildFn: () => ReplayControls): void {
		state.replay?.destroy()
		state.replay = buildFn()
	}

	/** The file path: render the network, then — for a trace with sessions — mount the live replay transport. */
	function loadNetwork(network: Network, summary: NetworkSummary, trace?: TraceContext, opts?: LoadOpts): void {
		const view = renderNetwork(network, summary)
		if (trace !== undefined && view !== undefined && view.webglAvailable) {
			// Default Focus for a big network (ux.md § Large networks): preselect Payment so the untouched crowd dims
			// from the first paint; reflect it in the toolbar `<select>` and pass it so there is no Off→Payment flash.
			const initialFocus = defaultFocusMode(network.entityCount)
			focusSelect.value = selectValueForMode(initialFocus)
			setReplay(() =>
				mountReplayControls({
					host: replayHost,
					bottomBar,
					legendHost,
					inspectorBody,
					view,
					index: trace.index,
					deanon: trace.deanon,
					conditions: trace.conditions,
					palette: paletteFor(state.theme),
					// Read live at click time: `saveOutput` is assigned after this call (below), and a live run sets it
					// later via `setSaveableOutput`, so a thunk keeps the step-5 "Save output" button honest either way.
					saveOutput: () => saveOutput?.(),
					autoplay: opts?.autoplay,
					autoplaySpeed: opts?.autoplaySpeed,
					initialFocus,
				}),
			)
		}
	}

	function loadTraceText(fileName: string, text: string, opts?: LoadOpts): void {
		let context: TraceContext
		try {
			// Parse (and build the de-anonymiser + conditions) BEFORE any teardown, so a bad file never blanks the
			// current view — the error goes to the banner and the prior graph stays put.
			const index = indexTrace(text.split(/\r?\n/))
			const deanon = createDeanonymiser(index.network)
			const scenario = index.header.scenario
			const conditions = compileConditions(index.network, scenario.conditions ?? {}, scenario.conditionsSeed ?? 0)
			context = { index, deanon, conditions }
		} catch (err) {
			// parseTrace throws a version/format error with a clear message — surface it by file name, never swallow.
			setBanner(`${fileName}: ${errorMessage(err)}`)
			return
		}
		setBanner('')
		// A successful parse means a world is loading — leave the empty state for the loaded-world chrome.
		showView('trace')
		// The load replaces the drawn view out from under the (hidden) live tab — drop its stale view + saveables
		// BEFORE we set our own, so the ordering leaves the file's saveables in place.
		liveControls.invalidate()
		loadNetwork(
			context.index.network,
			{
				generator: context.index.network.meta.generator,
				entityCount: context.index.network.entityCount,
				tallyCount: context.index.network.tallies.length,
				queryCount: context.index.sessions().length,
			},
			context,
			opts,
		)
		// Save ▸ Output re-emits the exact loaded trace; there is no live network to save.
		saveOutput = () => downloadNdjson(fileName, text)
		saveNetwork = undefined
		setWorldName(context.index.network.meta.generator)
		// Assemble the Run-it-live setup from the loaded index (scenario + re-serialised network + queries), guarded:
		// a network written by older/opaque code may fail to re-serialise — then leave `recordedSetup` undefined so the
		// button shows disabled (with a reason in its title) rather than dispatching a malformed rebuild. A zero-event
		// output (no queries) is likewise not rebuildable. Must run BEFORE setRecorded(true), which reads it.
		try {
			// NOTE: re-serialises the decoded network on every trace load (makeNetworkSnapshot → networkToSerialized,
			// O(tallies)); cheap beside the parse that just ran, but if very large networks ever make load feel slow,
			// carry the raw SerializedNetwork line through parseTrace/TraceIndex instead (see design.md § Run it live).
			const setup: RecordedSetup = {
				scenario: context.index.header.scenario,
				serializedNetwork: makeNetworkSnapshot(context.index.network).network,
				queries: [...context.index.header.queries],
			}
			recordedSetup = setup.queries.length > 0 ? setup : undefined
		} catch {
			recordedSetup = undefined
		}
		setRecorded(context.index.sessions().length >= 1)
		// Apply any one-shot URL view params now that the replay is mounted (the loaded-trace path, not a live run).
		applyPendingViewParams(false)
	}

	/**
	 * Apply the one-shot URL view params to the freshly-mounted replay, exactly once (the first successful trace
	 * mount — a sample or a file the developer opened — consumes them; later loads do nothing). Applies the state
	 * shortcuts in a fixed order — **`at` → `focus` → `select` → `lens`** — so a URL that sets several reaches a
	 * well-defined result. `liveMount` distinguishes a live run (every found route is drawable) from a loaded trace
	 * (only Path A, the settled route, is — see {@link applySelectParam}). A successful trace load calls
	 * `setBanner('')`, so the accumulated notices (the parse-time ones plus any raised while applying) are **re-shown**
	 * at the end, so they survive the load. Declared as a hoisted `function` so it can call the lens helpers below.
	 */
	function applyPendingViewParams(liveMount: boolean): void {
		const params = pendingViewParams
		if (params === undefined) {
			return
		}
		pendingViewParams = undefined // one-shot: only the first successful mount consumes it
		const notices = [...params.notices]
		if (params.at !== undefined) {
			state.replay?.seekTo(params.at)
		}
		if (params.focus !== undefined) {
			// Overrides the mount's `initialFocus` (this runs after `mountReplayControls`); reflect it in the toolbar.
			focusSelect.value = selectValueForMode(params.focus)
			state.replay?.setFocus(params.focus)
		}
		if (params.select !== undefined) {
			applySelectParam(params.select, liveMount, notices)
		}
		if (params.lens !== undefined) {
			applyLensParam(params.lens, notices)
		}
		if (notices.length > 0) {
			setBanner(notices.join(' '))
		}
	}

	/**
	 * Apply a `select=` URL param to the mounted replay. A path **letter** isolates that found route; on a loaded
	 * trace only Path A (index 0, the settled lift's route) is reconstructable, so `B`/`C`/… is a no-op plus a
	 * banner notice (the trace-format found-route gap — `isolateRoute` carries the index-0 lift fallback). `entity:`
	 * pins the entity (= a node click); `tally:` pins the tally.
	 */
	function applySelectParam(select: SelectTarget, liveMount: boolean, notices: string[]): void {
		switch (select.kind) {
			case 'route': {
				if (!liveMount && select.index > 0) {
					notices.push('Only Path A (the settled route) can be isolated on a recorded trace; the requested path was skipped.')
					return
				}
				state.replay?.isolateRoute(select.index)
				break
			}
			case 'entity': {
				state.replay?.pinEntity(select.entity)
				break
			}
			case 'tally': {
				state.replay?.pinTally(select.tally)
				break
			}
		}
	}

	/**
	 * Apply a `lens=x,y,mag` URL param: show the sticky magnifying lens centred at the given container px with that
	 * magnification (radius = the default), reusing the same {@link refreshLens} the live gestures drive. Guarded on
	 * {@link lensEligible} (a graph mode with a live WebGL view); when the lens cannot show, a banner notice and skip.
	 */
	function applyLensParam(lens: LensParam, notices: string[]): void {
		if (!lensEligible()) {
			notices.push('The magnifying lens needs a graph on screen with WebGL; the lens parameter was skipped.')
			return
		}
		lensGesture = { ...pointerEntered(lensGesture), sticky: true }
		lensCentre = { x: lens.x, y: lens.y }
		lensMagnification = clampLensMagnification(lens.mag)
		lensRadius = LENS_RADIUS_DEFAULT
		updateLensButton()
		refreshLens()
	}

	/**
	 * Load a bundled sample trace (from the start card or Open ▸ Samples). Samples live in `public/samples/`,
	 * copied to the `dist/` root by vite; under `base: './'` we fetch with a URL relative to the current document
	 * (`document.baseURI`) so a `dist/` served from any subpath resolves them — a leading-slash URL would break a
	 * subfolder deploy. A fetch/parse failure surfaces in the banner by file name (the empty state stays put). Only
	 * the commit sample autoplays (slow, {@link AUTOPLAY_SPEED}); the rest load paused.
	 */
	function loadSampleFile(spec: SampleSpec): void {
		const url = new URL(`samples/${spec.file}`, document.baseURI)
		void fetch(url)
			.then((response) => {
				if (!response.ok) {
					throw new Error(`could not load sample (HTTP ${response.status})`)
				}
				return response.text()
			})
			.then((text) => {
				loadTraceText(spec.file, text, spec.autoplay === true ? { autoplay: true, autoplaySpeed: AUTOPLAY_SPEED } : undefined)
			})
			.catch((err: unknown) => {
				setBanner(`${spec.file}: ${errorMessage(err)}`)
			})
	}

	/** The Open ▸ Samples entry for one bundled sample — the same loader the start card uses. */
	function sampleMenuItem(spec: SampleSpec): ActionItemSpec {
		return { kind: 'action', label: spec.label, title: spec.blurb, run: () => loadSampleFile(spec) }
	}

	/**
	 * Route one dropped file by the kind {@link classifyFileKind} reads from its content (the mode the developer
	 * is looking at is never consulted — see docs/ux.md § First use). A trace opens in One payment; a sweep opens
	 * in Experiments; a setup/network/state file names its later phase; anything unrecognised names the file. The
	 * full-text readers (`loadTraceText`, the sweep loader) do their own whole-file parse and surface their own
	 * errors, so this only classifies a dropped file and dispatches it.
	 */
	function routeDroppedFile(fileName: string, text: string): void {
		const kind = classifyFileKind(fileName, text)
		switch (kind) {
			case 'trace': {
				// `loadTraceText` re-parses the whole file BEFORE any teardown — on success it clears the banner and
				// switches to the loaded chrome; on a bad/truncated trace it names the file in the banner and leaves
				// the prior view intact. So a malformed trace drop lands in the banner, never a blank screen.
				loadTraceText(fileName, text)
				// `loadTraceText`/`showView` leave the view MODE alone, so a trace dropped while the Experiments tab is
				// open would otherwise load behind a still-hidden graph layout. Switch to One payment — but only on a
				// clean load (an empty banner), so a malformed drop leaves the Experiments view the developer was on.
				if (banner.textContent === '') {
					applyMode('one-payment')
				}
				break
			}
			case 'sweep-jsonl':
			case 'sweep-csv': {
				// The sweep loader surfaces its own parse errors in the Experiments panel's status line, not the shell
				// banner — so clear any stale shell banner (the drop is handled) and switch to the tab (which re-fits
				// the chart) so that status, or the drawn chart, is visible.
				setBanner('')
				sweepView.loadText(fileName, text)
				applyMode('experiments')
				break
			}
			case 'setup':
			case 'network':
			case 'state': {
				setBanner(`This is a \`${kind}\` file — opens in a later phase (phase 4).`)
				break
			}
			default: {
				// `unknown`: empty, truncated mid-object, or JSON/text of no recognised shape. Name the file, same
				// wording shape as the Open ▸ Choose-file error path.
				setBanner(`${fileName}: unrecognised file — not a trace, sweep, setup, network or state file.`)
			}
		}
	}

	/**
	 * A multi-file drop opens the **first** file and notes the rest, so extras are never silently dropped. Append
	 * to whatever banner the first file produced: an empty banner (a trace/sweep that loaded cleanly) reads as
	 * "Opened …"; an error / later-phase banner keeps its own message and gains the ignored-count note.
	 */
	function noteIgnoredExtras(firstName: string, extra: number): void {
		const tail = `ignored ${extra} more file${extra === 1 ? '' : 's'} — drop one file at a time.`
		const current = banner.textContent ?? ''
		setBanner(current === '' ? `Opened \`${firstName}\`; ${tail}` : `${current} (${tail})`)
	}

	function runSearch(): void {
		const value = searchInput.value.trim()
		if (value === '') {
			state.view?.clearSelection()
			searchMiss.textContent = ''
			return
		}
		const found = state.view?.search(value) ?? false
		searchMiss.textContent = found ? '' : `No entity "${value}" in this network.`
		if (found) {
			// ux.md promises Find both centres AND selects the entity — pin it the same as a node click, so
			// Focus ▸ Neighbourhood (and the inspector) have a selection to key off.
			const id = entityId(value)
			if (!Number.isNaN(id)) {
				state.replay?.pinEntity(id)
			}
		}
	}

	/**
	 * Fit to the current payment: the replay controller frames the reached active set (or the isolated route). When
	 * there is no payment to frame — the disabled panel (no trace yet), or an empty active set — fall back to fitting
	 * the whole network, so the toolbar button and the page-wide `P` key never leave an empty frame.
	 */
	function fitToPayment(): void {
		const framed = state.replay?.fitToPayment() ?? false
		if (!framed) {
			state.view?.fit(legendBox())
		}
	}

	// ── Fisheye lens gesture (ux.md § Large networks item 6) ──

	/**
	 * The lens is only available in a graph mode with a live WebGL view — never on the WebGL-missing fallback (where
	 * `state.view` is an inert stub with `webglAvailable: false`) and never in Experiments. Every lens reaction gates
	 * on this, so switching to Experiments simply stops them even though the page-wide key listeners stay mounted.
	 */
	function lensEligible(): boolean {
		return state.mode !== 'experiments' && state.view?.webglAvailable === true
	}

	/** The lens is displayed right now when it is wanted (Shift or sticky), {@link lensEligible}, and the cursor is over the graph. */
	function lensShowing(): boolean {
		return lensGestureIsShowing(lensGesture, lensEligible()) && lensCentre !== undefined
	}

	/** Fine aiming is engaged when `Ctrl` is held AND the lens is actually showing (so Ctrl alone does nothing). */
	function fineActive(): boolean {
		return lensFine && lensShowing()
	}

	/** Keep a lens centre inside the graph container (viewport px, origin top-left), so the aiming point can't creep off-canvas in fine mode. */
	function clampToGraphBounds(p: { x: number; y: number }): { x: number; y: number } {
		const rect = graph.getBoundingClientRect()
		return {
			x: Math.min(rect.width, Math.max(0, p.x)),
			y: Math.min(rect.height, Math.max(0, p.y)),
		}
	}

	/** Clamp a lens radius to the renderer's sane range, so the ring never disagrees with the applied distortion. */
	function clampLensRadius(radius: number): number {
		return Math.min(LENS_RADIUS_MAX, Math.max(LENS_RADIUS_MIN, radius))
	}

	/** Clamp a lens magnification to the renderer's sane range, mirroring {@link clampLensRadius}. */
	function clampLensMagnification(magnification: number): number {
		return Math.min(LENS_MAGNIFICATION_MAX, Math.max(LENS_MAGNIFICATION_MIN, magnification))
	}

	/** Cursor position in viewport px relative to the graph container — the space `setLens` and the ring both use. */
	function lensPointerPos(event: MouseEvent): { x: number; y: number } {
		const rect = graph.getBoundingClientRect()
		return { x: event.clientX - rect.left, y: event.clientY - rect.top }
	}

	/**
	 * Drive the renderer's lens AND the ring outline from the current gesture state — the single owner of the on/off
	 * logic, called on every change that can affect the lens (Shift down/up, the sticky toggle, a mousemove, a wheel
	 * magnify/resize, a mode switch/teardown). When {@link lensShowing} it re-applies the lens at the cursor (the
	 * renderer recomputes against the current camera each call) and sizes/positions the ring; otherwise it clears both.
	 * The ring diameter is `2·radius` — the lens boundary, which is both the edge the user reaches for and the
	 * "inside = zoomed, outside = untouched" line (the whole distortion lives inside the radius now).
	 */
	function refreshLens(): void {
		if (!lensShowing() || lensCentre === undefined) {
			state.view?.setLens(undefined)
			lensRing.style.display = 'none'
			graph.classList.remove('tsv-lens-fine') // restore the OS cursor if fine mode had hidden it
			return
		}
		const { x, y } = lensCentre
		const radius = lensRadius
		const params: LensParams = { cx: x, cy: y, radius, magnification: lensMagnification }
		state.view?.setLens(params)
		lensRing.style.display = ''
		lensRing.style.left = `${x}px`
		lensRing.style.top = `${y}px`
		lensRing.style.width = `${radius * 2}px`
		lensRing.style.height = `${radius * 2}px`
		// Hide the OS cursor while fine aiming so the developer aims with the ring, not the (diverged) invisible cursor.
		// A `!important` CSS class, because sigma writes `graph.style.cursor` directly on every hover update.
		graph.classList.toggle('tsv-lens-fine', lensFine)
	}

	/** Reflect the sticky toggle on the Lens button (filled while on) and keep its `title` honest (house rule). */
	function updateLensButton(): void {
		lensButton.classList.toggle('tsv-lens-active', lensGesture.sticky)
		lensButton.setAttribute('aria-pressed', lensGesture.sticky ? 'true' : 'false')
		lensButton.title = lensGesture.sticky
			? 'Magnifying lens on — it follows the cursor. Hold Ctrl to aim finely at one entity. Click to turn it off. Wheel magnifies; Alt + wheel resizes.'
			: 'Magnify a dense area: click for a lens that stays on, or hold Shift for a momentary one. Hold Ctrl to aim finely. Wheel magnifies; Alt + wheel resizes.'
	}

	/** Toggle the sticky lens (the toolbar Lens button): flip the flag, refresh the button and the lens. */
	function toggleStickyLens(): void {
		lensGesture = toggleSticky(lensGesture)
		updateLensButton()
		refreshLens()
	}

	/**
	 * Clear every lens gesture — the sticky toggle, the momentary Shift state, the distortion and the ring. Used by
	 * {@link teardown} (a load) and on a mode switch, so a new graph or the Experiments view never inherits a lingering
	 * lens or a captured wheel (the wheel handler only intercepts while {@link lensShowing}, which is now false).
	 */
	function clearLens(): void {
		lensGesture = resetLensGesture()
		lensFine = false
		lensPrevPointer = undefined
		updateLensButton()
		state.view?.setLens(undefined)
		lensRing.style.display = 'none'
		graph.classList.remove('tsv-lens-fine')
	}

	/**
	 * Build the one-time camera gesture strip across the top of the graph, unless it was dismissed before. While it
	 * shows, `tsv-has-strip` on the toolbar host drops the toolbar below it (see styles.ts); the dismiss button
	 * removes both the strip and that class (the toolbar returns to the top) and remembers the dismissal.
	 */
	function buildCameraStrip(): void {
		if (isCameraHintDismissed()) {
			return
		}
		const strip = el('div')
		strip.className = 'tsv-camera-strip'
		const text = el('span')
		text.textContent = 'Drag to move. Scroll to zoom. Click anything to inspect it. Press ? for all controls.'
		const dismiss = el('button')
		dismiss.className = 'tsv-camera-strip-dismiss'
		dismiss.textContent = '×'
		dismiss.title = 'Dismiss this hint.'
		dismiss.setAttribute('aria-label', 'Dismiss hint')
		dismiss.addEventListener('click', () => {
			storeCameraHintDismissed()
			strip.remove()
			toolbarHost.classList.remove('tsv-has-strip')
		})
		strip.append(text, dismiss)
		toolbarHost.append(strip)
		toolbarHost.classList.add('tsv-has-strip')
	}

	function applyTheme(next: ThemeName): void {
		state.theme = next
		storeTheme(next)
		const palette = paletteFor(next)
		applyChrome(palette)
		state.view?.setPalette(palette)
		state.replay?.setPalette(palette)
		sweepView.setPalette(palette)
		helpBody.textContent = ''
		helpBody.append(buildHelpContent(palette))
		themeButton.textContent = next === 'dark' ? 'Light theme' : 'Dark theme'
	}

	/**
	 * Switch the empty↔loaded chrome (one view at a time):
	 * - `empty`: only the start card — task panel, inspector and bottom bar collapse (via the `tsv-empty` grid) and
	 *   the Save menu hides (nothing to save yet). The mode tabs stay — Experiments draws its own charts and must
	 *   stay reachable without first loading a one-payment trace (ux.md § First use only hides the task panel and
	 *   inspector).
	 * - `trace`: the loaded-world chrome (task panel + inspector + bottom bar + Save), live form hidden.
	 * - `build`: the loaded chrome plus the live form revealed — its replay mounts into the task panel's Playback
	 *   host, so the task panel must be visible (summary/find/playback sit empty until Generate fills them).
	 */
	function showView(view: 'empty' | 'trace' | 'build'): void {
		const empty = view === 'empty'
		shellView = view
		graphLayout.classList.toggle('tsv-empty', empty)
		startCard.style.display = empty ? '' : 'none'
		saveMenu.container.style.display = empty ? 'none' : ''
		liveSubPanel.style.display = view === 'build' ? '' : 'none'
		updateConnectionIndicator()
	}

	/**
	 * Reflect the live-service connection in the top-bar indicator. In **build** mode it shows the live state
	 * (connected / connecting / disconnected, with the hint the live panel supplied); for a loaded saved output it
	 * shows a neutral "replay" (no live service needed); in the empty state it hides.
	 */
	function updateConnectionIndicator(): void {
		if (shellView === 'empty') {
			connIndicator.style.display = 'none'
			return
		}
		connIndicator.style.display = ''
		if (shellView !== 'build') {
			connIndicator.textContent = '○ replay'
			connIndicator.className = 'tsv-conn tsv-conn-neutral'
			connIndicator.title = 'Replaying a recorded run — no live service needed.'
			return
		}
		const label = liveConnection === 'connected' ? 'live' : liveConnection === 'connecting' ? 'connecting…' : 'offline'
		const dot = liveConnection === 'connected' ? '●' : '○'
		connIndicator.textContent = `${dot} ${label}`
		connIndicator.className = `tsv-conn tsv-conn-${liveConnection}`
		connIndicator.title = liveConnectionHint !== '' ? liveConnectionHint : 'Live simulation service.'
	}

	/**
	 * Switch the main view mode. The graph modes (One payment) use the five-region grid; Experiments uses its own
	 * panel+chart layout. Switching to Experiments re-fits the chart, because uPlot measured 0×0 while its
	 * container was `display:none` and only finds its real size once shown. (Long run is inert in phase 1.)
	 */
	function applyMode(next: ViewMode): void {
		state.mode = next
		const experiments = next === 'experiments'
		graphLayout.style.display = experiments ? 'none' : ''
		experimentsLayout.style.display = experiments ? '' : 'none'
		tabOne.classList.toggle('tsv-mode-active', next === 'one-payment')
		tabExperiments.classList.toggle('tsv-mode-active', experiments)
		// A mode switch cancels any active lens and resets the sticky toggle (the lens is per graph session) — so
		// leaving One payment for Experiments leaves no distortion, no ring, and no captured wheel behind.
		clearLens()
		if (experiments) {
			sweepView.relayout()
		}
	}

	/** Apply the inspector collapse state to the grid (shrinks the column; hides the title + body). */
	function applyInspector(): void {
		graphLayout.classList.toggle('tsv-inspector-collapsed', inspectorCollapsed)
		inspectorToggle.textContent = inspectorCollapsed ? '‹' : '›'
		inspectorToggle.title = inspectorCollapsed ? 'Expand the inspector.' : 'Collapse the inspector.'
	}

	/** Open/close the (empty) Help overlay. */
	function setHelpOpen(openHelp: boolean): void {
		helpOverlay.style.display = openHelp ? '' : 'none'
	}

	// The live-run driver's view of the shell: render a generated network, swap the replay panel, hand over the
	// palette, and report its saveable output / network. It reuses `renderNetwork`/`setReplay` so a live run
	// draws and replays exactly as a file load does. (The live form is hidden until the start card's "Build a
	// network and pay" option reveals it via `showView('build')`, then these fire as the developer generates + runs.)
	const liveHost: LiveRunHost = {
		renderNetwork(network: Network): GraphView | undefined {
			setWorldName(network.meta.generator)
			setRecorded(false) // a freshly-generated network is not a recorded run until it has been run.
			return renderNetwork(network, {
				generator: network.meta.generator,
				entityCount: network.entityCount,
				tallyCount: network.tallies.length,
				queryCount: 0,
			})
		},
		clearNetwork(): void {
			teardown()
			state.replay = mountDisabledReplayControls(replayHost, bottomBar, legendHost, inspectorBody)
			summaryHost.textContent = ''
			setWorldName('')
			setRecorded(false)
			searchInput.value = ''
			searchMiss.textContent = ''
			focusSelect.value = 'off'
			resetFilterUi()
		},
		mountReplay(p): void {
			const view = state.view
			if (view === undefined) {
				return
			}
			const initialFocus = defaultFocusMode(p.index.network.entityCount)
			focusSelect.value = selectValueForMode(initialFocus)
			setReplay(() =>
				mountReplayControls({
					host: replayHost,
					bottomBar,
					legendHost,
					inspectorBody,
					view,
					index: p.index,
					deanon: p.deanon,
					conditions: p.conditions,
					routeSource: p.routeSource,
					saveOutput: () => saveOutput?.(),
					autoplay: p.autoplay,
					palette: paletteFor(state.theme),
					initialFocus,
					faultController: p.faultController,
				}),
			)
			// This path does NOT go through `renderNetwork` (the network was drawn at generate time), so realign the
			// Filter chrome to the fresh replay's empty criteria here — exactly as `initialFocus` realigns Focus above.
			resetFilterUi()
			// Apply any one-shot URL view params now that the live replay is mounted (a live run: every route drawable).
			applyPendingViewParams(true)
		},
		mountDisabledReplay(): void {
			setReplay(() => mountDisabledReplayControls(replayHost, bottomBar, legendHost, inspectorBody))
		},
		isolateRoute(index: number | undefined): void {
			state.replay?.isolateRoute(index)
		},
		setPrimary(button: HTMLButtonElement): void {
			setPrimary(button)
		},
		setConnection(connState: ConnectionState, hint?: string): void {
			liveConnection = connState
			liveConnectionHint = hint ?? ''
			updateConnectionIndicator()
		},
		palette(): Palette {
			return paletteFor(state.theme)
		},
		// The Save menu reads `saveOutput`/`saveNetwork` live when it opens, so setting them here is all that is
		// needed to enable/disable the matching Save items — no separate menu refresh.
		setSaveableOutput(fn): void {
			saveOutput = fn
		},
		setSaveableNetwork(fn): void {
			saveNetwork = fn
		},
	}
	const liveControls: LiveControls = mountLiveControls(liveSubPanel, liveHost)

	// ── Wiring (all top-bar listeners are added once here at mount, never per load) ──
	fileInput.addEventListener('change', () => {
		const file = fileInput.files?.[0]
		if (file === undefined) {
			return
		}
		const name = file.name
		void file
			.text()
			.then((text) => {
				loadTraceText(name, text)
			})
			.catch((err: unknown) => {
				setBanner(`${name}: ${errorMessage(err)}`)
			})
		// Reset so re-choosing the same file fires `change` again.
		fileInput.value = ''
	})
	// Start-card choices (the More-samples links wired themselves in `startSampleLink` above).
	watchCard.addEventListener('click', () => {
		loadSampleFile(SAMPLES.commit)
	})
	buildCard.addEventListener('click', () => {
		showView('build') // reveal the live form and drive the build→pay flow through the simulation service.
		liveControls.connect() // lazy connect: a user who never builds never opens a socket.
	})
	runItLiveButton.addEventListener('click', () => {
		if (recordedSetup === undefined) {
			return
		}
		const setup = recordedSetup // capture first — setRecorded(false) nulls recordedSetup.
		setRecorded(false) // clear the Recorded badge + hide the button (no longer a recorded run).
		showView('build') // reveal the live form; updateConnectionIndicator flips ○ replay → live state.
		liveControls.connect() // lazy connect (buildActive = true); the indicator shows connecting…
		liveControls.runItLive(setup) // rebuild the recorded world live and pre-fill the first recorded payment.
	})
	openCard.addEventListener('click', () => {
		fileInput.click()
	})
	searchInput.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			runSearch()
		}
	})
	searchInput.addEventListener('change', runSearch)
	themeButton.addEventListener('click', () => {
		applyTheme(state.theme === 'dark' ? 'light' : 'dark')
	})
	tabOne.addEventListener('click', () => {
		applyMode('one-payment')
	})
	tabExperiments.addEventListener('click', () => {
		applyMode('experiments')
	})
	inspectorToggle.addEventListener('click', () => {
		inspectorCollapsed = !inspectorCollapsed
		storeInspectorCollapsed(inspectorCollapsed)
		applyInspector()
	})
	helpButton.addEventListener('click', () => {
		setHelpOpen(helpOverlay.style.display === 'none')
	})
	helpClose.addEventListener('click', () => {
		setHelpOpen(false)
	})
	helpOverlay.addEventListener('click', (event) => {
		if (event.target === helpOverlay) {
			setHelpOpen(false) // click the backdrop (not the panel) to close.
		}
	})
	// The single document-level menu-dismiss listener (added once at mount): an outside click closes open menus.
	document.addEventListener('click', (event) => {
		const target = event.target as Node
		for (const menu of menus) {
			if (!menu.container.contains(target)) {
				menu.close()
			}
		}
	})
	// Page-level drag-and-drop (added once at mount): a file dropped ANYWHERE on the page — including over the
	// sigma WebGL canvas — opens by its content. `preventDefault` on BOTH `dragover` and `drop` is required: it
	// suppresses the browser's default "open the file in a new tab" and stops the canvas from swallowing the drop.
	window.addEventListener('dragover', (event) => {
		event.preventDefault()
	})
	window.addEventListener('drop', (event) => {
		event.preventDefault()
		const files = event.dataTransfer?.files
		if (files === undefined || files.length === 0) {
			return
		}
		// Open the first file; note any extras rather than silently dropping them (§ edge cases in the ticket).
		const first = files[0]
		const name = first.name
		const extra = files.length - 1
		void first
			.text()
			.then((text) => {
				routeDroppedFile(name, text)
				if (extra > 0) {
					noteIgnoredExtras(name, extra)
				}
			})
			.catch((err: unknown) => {
				setBanner(`${name}: ${errorMessage(err)}`)
			})
	})

	// ── Fisheye-lens gesture listeners (ux.md § Large networks item 6; all added once at mount, like the camera keys) ──
	// They attach to the graph CONTAINER (a shell element that survives teardown — only its children are cleared), so
	// events bubbling up from the sigma canvas are caught. Every reaction is gated through `refreshLens`/`lensShowing`,
	// which are false in Experiments or without a WebGL view — so the handlers stay mounted but simply do nothing there.
	// NOTE: the lens re-applies on mousemove and wheel, not on a camera move. Pan/zoom by KEY (arrows, +/-, F/P/0)
	// while a lens is held leaves the magnified blob attached to the graph (not the cursor) and the ring at the
	// cursor until the next mousemove re-aligns them. Harmless and self-correcting; if it ever reads badly, re-apply
	// on the camera's `updated` event — but mind that `setLens` is O(N) and `updated` fires every animation frame.
	graph.addEventListener('mousemove', (event) => {
		lensGesture = pointerEntered(lensGesture)
		const raw = lensPointerPos(event)
		// Fine aiming (Ctrl held + lens showing): advance the centre by the pointer DELTA scaled by 1/magnification, so
		// the magnified content drifts under the ring at ~normal pointer speed; clamp it inside the graph. Otherwise the
		// centre tracks the pointer 1:1 (today's behaviour). `lensPrevPointer` carries the previous raw pointer either way.
		// NOTE: the OS cursor is hidden but still moves at full speed, so at a high magnification it can leave the graph
		// (→ `mouseleave` dismisses the lens) after only a short crawl — one stroke moves the ring `pointerTravel / M`.
		// Fine for settling onto an already-near entity; if deeper travel at extreme M is ever wanted, re-centre the
		// hidden cursor on each stroke (pointer-lock) instead of relying on raw deltas.
		if (lensFine && lensShowing() && lensCentre !== undefined && lensPrevPointer !== undefined) {
			const delta = { x: raw.x - lensPrevPointer.x, y: raw.y - lensPrevPointer.y }
			lensCentre = clampToGraphBounds(fineLensCentre(lensCentre, delta, lensMagnification))
		} else {
			lensCentre = raw
		}
		lensPrevPointer = raw
		// Only touch the lens while a gesture wants it; an idle mousemove must not churn `setLens` on every pixel.
		if (lensGesture.shiftHeld || lensGesture.sticky) {
			refreshLens()
		}
	})
	graph.addEventListener('mouseleave', () => {
		// The cursor left the graph: the lens and ring go away (they only make sense over the graph), but Shift/sticky
		// state is kept so re-entering restores the lens. `refreshLens` clears both because `lensShowing` is now false.
		lensGesture = pointerLeft(lensGesture)
		refreshLens()
	})
	// Wheel magnify / resize: while the lens is showing, the wheel changes the lens, not the camera zoom. **Plain
	// wheel magnifies** (how strong the local zoom is); **Alt + wheel resizes** (the radius). Each notch scales its
	// value multiplicatively and clamps to the renderer's range. A CAPTURE-phase listener on the graph container runs
	// before sigma's own wheel handler (which sits on a descendant), so `stopPropagation` reliably prevents the camera
	// from zooming; `preventDefault` stops the page from scrolling (passive:false is required for that on a non-root
	// element). While the lens is NOT showing we touch nothing, so the camera's wheel-zoom is left exactly as it was —
	// including the instant the lens is dismissed. (Shift is already implied by the momentary lens, so it is NOT an
	// extra discriminator here — only Alt switches the wheel between magnify and resize.)
	graph.addEventListener(
		'wheel',
		(event) => {
			if (!lensShowing()) {
				return
			}
			event.preventDefault()
			event.stopPropagation()
			const up = event.deltaY < 0
			if (event.altKey) {
				lensRadius = clampLensRadius(lensRadius * (up ? LENS_WHEEL_FACTOR : 1 / LENS_WHEEL_FACTOR))
			} else {
				lensMagnification = clampLensMagnification(lensMagnification * (up ? LENS_MAG_WHEEL_FACTOR : 1 / LENS_MAG_WHEEL_FACTOR))
			}
			refreshLens()
		},
		{ capture: true, passive: false },
	)
	// Fine-mode picking (ticket 9.47): while fine aiming, the OS cursor is hidden and diverged from the ring (the aiming
	// point), so sigma's native click — which it derives from `pointerup` at the OS cursor — would pin the WRONG entity.
	// CAPTURE-phase pointer listeners on the graph container run before sigma's captor (on the `.sigma-mouse` descendant),
	// so `stopPropagation` keeps sigma out of its down/up/click/drag state entirely in fine mode; we then resolve the
	// pick at the lens centre and route it through the same inspector pin a native node click uses (`replay.pinEntity`).
	// Outside fine mode we touch nothing, so normal (native sigma) picking and camera drag are left exactly as they were.
	graph.addEventListener(
		'pointerdown',
		(event) => {
			if (fineActive()) {
				event.stopPropagation()
			}
		},
		{ capture: true },
	)
	graph.addEventListener(
		'pointerup',
		(event) => {
			if (!fineActive() || event.button !== 0 || lensCentre === undefined) {
				return
			}
			event.stopPropagation()
			const key = state.view?.pickAt(lensCentre)
			if (key === undefined) {
				return
			}
			const id = entityId(key)
			if (!Number.isNaN(id)) {
				state.replay?.pinEntity(id)
			}
		},
		{ capture: true },
	)
	// Ctrl+click is a right-click on macOS; while fine aiming, swallow the context menu so aiming + the pick are uninterrupted.
	graph.addEventListener(
		'contextmenu',
		(event) => {
			if (fineActive()) {
				event.preventDefault()
				event.stopPropagation()
			}
		},
		{ capture: true },
	)
	// Shift / Ctrl released anywhere ends the momentary lens / fine aiming — unguarded by the text-field check so a
	// release while a field has focus can never strand either on. A window blur (focus lost with a modifier still down,
	// so no keyup arrives) clears both for the same reason.
	window.addEventListener('keyup', (event) => {
		if (event.key === 'Shift' && lensGesture.shiftHeld) {
			lensGesture = shiftUp(lensGesture)
			refreshLens()
		}
		if (event.key === 'Control' && lensFine) {
			lensFine = false
			refreshLens()
		}
	})
	window.addEventListener('blur', () => {
		let changed = false
		if (lensGesture.shiftHeld) {
			lensGesture = shiftUp(lensGesture)
			changed = true
		}
		if (lensFine) {
			lensFine = false
			changed = true
		}
		if (changed) {
			refreshLens()
		}
	})

	// Page-wide keyboard shortcuts (added once at mount; ux.md § View controls). Guarded so typing in the Find box
	// or any field never pans/zooms/steps. Routes to the camera (`state.view`), the transport (`state.replay`), Help
	// and the selection. Replaces the old graph-container-scoped listener the renderer used to own (now removed), so
	// the keys work anywhere on the page, not only while the graph canvas has focus.
	window.addEventListener('keydown', (event) => {
		const target = document.activeElement
		if (
			target !== null &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				(target as HTMLElement).isContentEditable)
		) {
			return
		}
		switch (event.key) {
			case 'Shift': {
				// Bare Shift-hold = the momentary lens (ux.md § Large networks item 6). No preventDefault — Shift stays a
				// plain modifier for every other shortcut (e.g. Shift+F still fits). `refreshLens` gates on eligibility +
				// pointer-over-graph, so Shift does nothing when a graph view is not showing or the cursor is elsewhere.
				// Guard on the current flag so an auto-repeat keydown does not re-apply the lens every tick.
				if (!lensGesture.shiftHeld) {
					lensGesture = shiftDown(lensGesture)
					refreshLens()
				}
				break
			}
			case 'Control': {
				// Hold Ctrl for fine aiming (ticket 9.47): while the lens shows, the centre creeps at 1/magnification of the
				// pointer so the ring can settle on one entity at a high zoom. No preventDefault — Ctrl stays a plain modifier
				// for every other shortcut. Guard on the flag so an auto-repeat keydown does not re-seed the delta every tick.
				// Seed `lensPrevPointer` from the current centre (= the last cursor pos in coarse mode) so the first fine move
				// has a correct delta and the centre starts where the cursor was; `refreshLens` hides the OS cursor.
				if (!lensFine) {
					lensFine = true
					lensPrevPointer = lensCentre
					refreshLens()
				}
				break
			}
			case 'ArrowUp': {
				event.preventDefault()
				state.view?.pan(0, -1)
				break
			}
			case 'ArrowDown': {
				event.preventDefault()
				state.view?.pan(0, 1)
				break
			}
			case 'ArrowLeft': {
				event.preventDefault()
				state.view?.pan(-1, 0)
				break
			}
			case 'ArrowRight': {
				event.preventDefault()
				state.view?.pan(1, 0)
				break
			}
			case '+':
			case '=': {
				event.preventDefault()
				state.view?.zoomIn()
				break
			}
			case '-':
			case '_': {
				event.preventDefault()
				state.view?.zoomOut()
				break
			}
			// Letters arrive lowercase without Shift, so handle both cases.
			case 'f':
			case 'F': {
				event.preventDefault()
				state.view?.fit(legendBox())
				break
			}
			case 'p':
			case 'P': {
				event.preventDefault()
				fitToPayment()
				break
			}
			case '[': {
				event.preventDefault()
				state.view?.rotate(-ROTATE_STEP)
				break
			}
			case ']': {
				event.preventDefault()
				state.view?.rotate(ROTATE_STEP)
				break
			}
			case '0': {
				event.preventDefault()
				state.view?.reset()
				break
			}
			case '/': {
				event.preventDefault() // don't trigger the browser's quick-find
				searchInput.focus()
				break
			}
			case 'Escape': {
				// No preventDefault: Esc only clears our selection; leave any other Esc semantics to the browser.
				state.view?.clearSelection()
				state.replay?.clearPinned()
				break
			}
			case ' ': {
				event.preventDefault() // stop the page scrolling; also suppresses a focused button's own activation
				state.replay?.togglePlay()
				break
			}
			case '.': {
				event.preventDefault()
				state.replay?.stepForward()
				break
			}
			case ',': {
				event.preventDefault()
				state.replay?.stepBack()
				break
			}
			case '?': {
				event.preventDefault()
				setHelpOpen(helpOverlay.style.display === 'none')
				break
			}
			default: {
				break
			}
		}
	})

	/** Map the current shell view to the `window.__tsv` mode: empty → none, build → live, trace → replay. */
	function tsvMode(): TsvMode {
		switch (shellView) {
			case 'build': {
				return 'live'
			}
			case 'trace': {
				return 'replay'
			}
			default: {
				return 'none'
			}
		}
	}

	// ── Init ──
	applyTheme(state.theme)
	applyMode(state.mode)
	applyInspector()
	// Start in the empty state (only the start card); its "Watch a sample payment" is the one primary action.
	showView('empty')
	setPrimary(watchCard)
	// Build the one-time gesture strip once (hidden with the rest of the chrome until a trace loads).
	buildCameraStrip()

	// ── URL view params (the test hook — design.md § Test hooks) ──
	// Read `window.location.search` ONCE here and stash it for the first successful replay mount to consume
	// (`applyPendingViewParams`). `?service=` is NOT read here — `live/service-client.ts` owns it. A `?sample=`
	// drives the initial load; without it the stashed params simply wait for the first trace the developer opens.
	const viewParams = parseViewParams(window.location.search)
	pendingViewParams = viewParams
	const mountNotices = [...viewParams.notices]
	let sampleToLoad: SampleSpec | undefined
	if (viewParams.sample !== undefined) {
		const spec = SAMPLE_BY_URL_KEY[viewParams.sample]
		if (spec === undefined) {
			mountNotices.push(`Unknown sample "${viewParams.sample}" — expected commit, void, no-path, or large; it was skipped.`)
		} else {
			sampleToLoad = spec
		}
	}
	if (mountNotices.length > 0) {
		setBanner(mountNotices.join(' '))
	}
	if (sampleToLoad !== undefined) {
		loadSampleFile(sampleToLoad) // its fetch resolves into loadTraceText, whose tail applies the stashed params.
	}
	// Install the read-only `window.__tsv` test hook ONCE, as a getter — always present, always current, with no
	// per-frame write. Each read wraps the live replay controller's `snapshot()` body (or the empty body before a
	// trace loads) with the version + current mode. See `replay/tsv-readout.ts` and `docs/design.md` § Test hooks.
	Object.defineProperty(window, '__tsv', {
		configurable: true,
		get(): TsvReadout {
			const body = state.replay?.snapshot() ?? EMPTY_TSV_BODY
			return { version: TSV_VERSION, mode: tsvMode(), ...body }
		},
	})
}
