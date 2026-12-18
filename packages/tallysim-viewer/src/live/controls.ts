/**
 * The live-run **panel** — the one browser-only driver of the live-run tier. It builds the generate → pick →
 * search → settle form and drives a real payment **through the live simulation service** (8.42's
 * {@link ServiceClient} + {@link ServiceSession} adapter), feeding the streamed trace into the **same**
 * `trace-index → timeline → replay` pipeline a loaded trace file uses. So a live run animates identically to the
 * trace it could save, and the whole discovery/settlement is driven by sending the service `generate` →
 * `startPayment` → `discover` → `listPlans` → `proceed` → `run` → `query` commands and reacting to the derived
 * {@link ServiceSessionState} the adapter rebuilds on each applied/snapshot/error frame.
 *
 * It touches `document` + `WebSocket` (via the client), so — like the renderer and the transport — its gate is
 * `vite build` + a manual check, not jest; the pure halves it leans on (`build-scenario.ts`, `service-session.ts`)
 * are unit-tested with no browser.
 *
 * ── The service drive is a small state machine (no awaits) ─────────────────────────────────────────────────────
 * `dispatch` is fire-and-forget over the socket; results arrive async as `applied` frames → the adapter folds them
 * into {@link ServiceSessionState} and fires `onChange`. There is no `await`. So the panel is a phase machine
 * (`idle → generating → ready → searching → paths → settling → done`): a button dispatches commands and sets the
 * next phase, and `onChange` reacts — drawing the network once the network query answers, dispatching `listPlans`
 * once discovery reports a route, mounting the replay once the discovery `run` completes, and re-mounting it (with
 * autoplay) once the settlement `run` completes. The replay controller reads the index once at mount, so the index
 * must be populated first — hence **mount after the discovery run, re-mount after the settlement run**.
 *
 * ── The host contract ──────────────────────────────────────────────────────────────────────────────────────────
 * The panel does not own the graph or the replay panel — the shell does. {@link LiveRunHost} is what the panel
 * needs from the shell: render a generated network (returning the view to wire clicks to), mount/replace the replay
 * panel, isolate a found route on the graph, set the app-wide primary button, and reflect the service connection
 * state in the top bar.
 *
 * ── Lazy connect ───────────────────────────────────────────────────────────────────────────────────────────────
 * The {@link ServiceClient}/{@link ServiceSession} are created lazily in {@link LiveControls.connect}, which the
 * shell calls when the build view is first revealed — a user who never builds never opens a socket. While the build
 * view is not active (a trace is loaded over it), `onChange` does not touch the shell, so an agent-driven frame or a
 * reconnect snapshot can never clobber the loaded trace's view.
 */

import {
	entityName,
	type CapacityDistribution,
	type CompiledConditions,
	type FaultKind,
	type FaultTarget,
	type Network,
	type PaymentAnswer,
	type PlanSummary,
	type SerializedNetwork,
	type SimScenario,
	type SnapshotFault,
	type TraceQueryEntry,
} from 'tallysim'
import {
	buildConditions,
	buildNetworkSource,
	conditionsFragment,
	DEFAULT_CONDITIONS_LATENCY_MS,
	DEFAULT_LATE_LATENCY_MS,
	entityKindOf,
	rebuildCommand,
	type GeneratorId,
	type LiveRunParams,
} from './build-scenario.js'
import { createServiceClient, DEFAULT_SERVICE_PORT, SERVICE_SOCKET_ERROR, type ConnectionState, type ServiceClient } from './service-client.js'
import { activityLine, createServiceSession, reconstructNetworkText, reconstructTraceText, type ServiceSession, type ServiceSessionState } from './service-session.js'
import type { TraceIndex } from '../core/trace-index.js'
import type { Deanonymiser } from '../core/deanonymise.js'
import type { ReplayRouteSource } from '../replay/controls.js'
import type { InspectorFaultController } from '../replay/inspector-view.js'
import type { GraphView } from '../graph/render.js'
import type { Palette } from '../app/theme.js'
import { reconstructRoute, routeLetter } from '../replay/routes.js'
import { harmByHop, voidReasonSentence, type HarmByHop, type HarmByHopInput } from '../core/outcome-detail.js'
import { checkNoRoute } from '../core/oracle-check.js'
import { downloadNdjson } from '../download.js'

/**
 * What the live-run panel needs from the shell. The shell owns the graph view and the replay panel; the panel owns
 * the form and the service session. `renderNetwork` draws the generated network and returns the view so the panel
 * can wire click-to-pick; `mountReplay`/`mountDisabledReplay` swap the replay panel for a finished (or degenerate)
 * run; `isolateRoute` lights one found route on the graph (seam #1); `setPrimary` makes one button the app-wide
 * primary; `setConnection` reflects the service connection in the top bar (seam #3); `palette` hands over the theme.
 */
export interface LiveRunHost {
	/** Render the generated network's summary + graph and return the mounted view (or `undefined` on failure). */
	renderNetwork(network: Network): GraphView | undefined
	/**
	 * Drop a previously-drawn network: the service's world emptied out from under this client (a restart), so the
	 * graph/summary/replay on screen no longer describe anything real. Leaves the build view active (unlike a file
	 * load, this must never fall back to the empty-state landing page).
	 */
	clearNetwork(): void
	/** Mount the live replay panel for a finished run over the current view. */
	mountReplay(p: {
		index: TraceIndex
		deanon: Deanonymiser
		conditions: CompiledConditions
		routeSource: ReplayRouteSource
		autoplay: boolean
		/** The inspector's live fault surface (the "Make this entity" / "Cut or slow this link" group + the fault ring). */
		faultController: InspectorFaultController
	}): void
	/** Mount the disabled replay panel (a zero-event degenerate run: nothing to animate). */
	mountDisabledReplay(): void
	/** Isolate one discovery found-plan route on the graph by its index (auto-fits), or clear with `undefined`. */
	isolateRoute(index: number | undefined): void
	/** Make `button` the single app-wide primary (the shell clears `.tsv-primary` from every other button). */
	setPrimary(button: HTMLButtonElement): void
	/** Reflect the service connection state (+ a hint) in the top-bar indicator. Seam #3. */
	setConnection(state: ConnectionState, hint?: string): void
	/** The shell's active palette (kept per the host contract; the shell re-palettes the view/replay itself). */
	palette(): Palette
	/** Report (or clear) the saveable output closure for the top-bar Save ▸ Output item (a run's recorded trace). */
	setSaveableOutput(fn: (() => void) | undefined): void
	/** Report (or clear) the saveable network closure for the top-bar Save ▸ Network item (the drawn network). */
	setSaveableNetwork(fn: (() => void) | undefined): void
}

/**
 * The setup a loaded recorded output carries, enough to rebuild the same world live. The shell assembles this from
 * the loaded trace's index (header scenario + queries + the re-serialised network) and hands it to
 * {@link LiveControls.runItLive}. The `serializedNetwork` is the on-disk `Infinity ↔ null` network line
 * ({@link makeNetworkSnapshot}'s output), so an unlimited-credit network re-runs correctly over the `load` command.
 */
export interface RecordedSetup {
	/** The recorded scenario (`index.header.scenario`); its `.network` is the {@link NetworkSource} to branch on. */
	scenario: SimScenario
	/** The re-serialised recorded network (`makeNetworkSnapshot(index.network).network`) — the `load`-path bytes. */
	serializedNetwork: SerializedNetwork
	/** The recorded queries (`index.header.queries`); the first one pre-fills the live form. */
	queries: TraceQueryEntry[]
}

/** The mounted live-run panel handle. */
export interface LiveControls {
	/** Lazily open the service socket + session (the shell calls this when the build view is first revealed). */
	connect(): void
	/** Rebuild a loaded recorded run as a live one the user can change (the shell calls this right after connect()). */
	runItLive(setup: RecordedSetup): void
	/** The shell calls this when a file/sample load replaces the drawn view out from under the live tab. */
	invalidate(): void
	/** Close the socket and clear the panel DOM. */
	destroy(): void
}

/** The panel's phase: which driven command sequence is in flight. */
type Phase = 'idle' | 'generating' | 'ready' | 'searching' | 'paths' | 'settling' | 'done'

/**
 * Whether the panel's "More" (rare settings) disclosure is open. Module-level, so it survives a remount within the
 * same page load (the shell mounts the live panel once) — "remembered for the session" the same way the graph
 * lens's wheel settings are (see `graph/render.ts`), not a `localStorage` key.
 */
let moreSettingsOpen = false

/** One numeric generator param: its exact `tallysim` key, a human label, a default, and input hints. */
interface ParamSpec {
	key: string
	label: string
	value: number
	min?: number
	step?: number
}

/** The generator-specific numeric params, keyed by the exact `tallysim` generator param names. */
const GENERATOR_PARAMS: Record<GeneratorId, readonly ParamSpec[]> = {
	uniform: [{ key: 'meanDegree', label: 'mean degree', value: 4, min: 0, step: 0.5 }],
	'scale-free': [{ key: 'edgesPerNode', label: 'tallies per entity', value: 2, min: 1, step: 1 }],
	clustered: [
		{ key: 'communityCount', label: 'communities', value: 4, min: 1, step: 1 },
		{ key: 'meanIntraDegree', label: 'mean intra-degree', value: 4, min: 0, step: 0.5 },
		{ key: 'bridgeCount', label: 'bridges', value: 8, min: 0, step: 1 },
	],
	'small-world': [
		{ key: 'neighbors', label: 'neighbors (k)', value: 4, min: 0, step: 2 },
		{ key: 'rewireProbability', label: 'rewire probability', value: 0.1, min: 0, step: 0.05 },
	],
}

/** Whether a raw generator id string is one of the four the form offers (so it maps to a `<select>` option). */
function isGeneratorId(id: string): id is GeneratorId {
	return Object.prototype.hasOwnProperty.call(GENERATOR_PARAMS, id)
}

/** The capacity-distribution kind and its numeric params (keyed by the exact `CapacityDistribution` fields). */
type CapacityKind = CapacityDistribution['kind']
const CAPACITY_PARAMS: Record<CapacityKind, readonly ParamSpec[]> = {
	unlimited: [],
	constant: [{ key: 'limit', label: 'limit', value: 100, min: 0, step: 1 }],
	uniform: [
		{ key: 'min', label: 'min', value: 10, min: 0, step: 1 },
		{ key: 'max', label: 'max', value: 100, min: 0, step: 1 },
	],
	lognormal: [
		{ key: 'mu', label: 'mu', value: 3, step: 0.1 },
		{ key: 'sigma', label: 'sigma', value: 1, min: 0, step: 0.1 },
	],
}

/** A labelled field row (label left, control right), matching the `.tsv-live-*` CSS conventions. */
function fieldRow(label: string, control: HTMLElement): HTMLDivElement {
	const row = document.createElement('div')
	row.className = 'tsv-live-field'
	const labelEl = document.createElement('label')
	labelEl.className = 'tsv-live-label'
	labelEl.textContent = label
	row.append(labelEl, control)
	return row
}

/** A numeric input field. `value === undefined` leaves it blank (an optional field). */
function numberField(label: string, value: number | undefined, opts: { min?: number; step?: number } = {}): { row: HTMLDivElement; input: HTMLInputElement } {
	const input = document.createElement('input')
	input.type = 'number'
	input.className = 'tsv-live-input'
	if (value !== undefined) {
		input.value = String(value)
	}
	if (opts.min !== undefined) {
		input.min = String(opts.min)
	}
	if (opts.step !== undefined) {
		input.step = String(opts.step)
	}
	return { row: fieldRow(label, input), input }
}

/** A `<select>` field over `{ value, label }` options. */
function selectField(label: string, options: readonly { value: string; label: string }[]): { row: HTMLDivElement; select: HTMLSelectElement } {
	const select = document.createElement('select')
	select.className = 'tsv-live-input'
	for (const option of options) {
		const node = document.createElement('option')
		node.value = option.value
		node.textContent = option.label
		select.append(node)
	}
	return { row: fieldRow(label, select), select }
}

/** A sub-section label inside the form (reuses the panel's section-title style). */
function sectionLabel(text: string): HTMLDivElement {
	const el = document.createElement('div')
	el.className = 'tsv-section-title'
	el.textContent = text
	return el
}

/** A panel button. */
function buttonEl(text: string): HTMLButtonElement {
	const button = document.createElement('button')
	button.textContent = text
	return button
}

/** A muted one-line note (a no-path / degenerate / outcome line). */
function noteLine(text: string): HTMLDivElement {
	const el = document.createElement('div')
	el.className = 'tsv-live-note'
	el.textContent = text
	return el
}

/** A labelled cost row (label left, value right). */
function costRow(label: string, value: string): HTMLDivElement {
	const row = document.createElement('div')
	row.className = 'tsv-live-cost'
	const l = document.createElement('span')
	l.className = 'tsv-live-cost-label'
	l.textContent = label
	const v = document.createElement('span')
	v.className = 'tsv-live-cost-value'
	v.textContent = value
	row.append(l, v)
	return row
}

/**
 * The distinct route-member entity ids of the faulted attempt's chosen plan, reconstructed the same way
 * `replay/controls.ts`'s `currentIsolate` does: the chosen plan's link-nonces → node path via the
 * de-anonymiser. Empty when there is no chosen plan, or the pieces to decode it (deanon / sessionCode / a
 * plan at that index) are absent, or the path fails to decode — the caller then renders no harm figure.
 */
function faultedRouteMembers(state: ServiceSessionState): number[] {
	const { payment, deanon, sessionCode } = state
	if (deanon === undefined || sessionCode === undefined || payment.chosenPlanIndex === undefined) {
		return []
	}
	const inputs = state.routeSource.routesForSession(sessionCode)
	if (inputs === undefined || payment.chosenPlanIndex < 0 || payment.chosenPlanIndex >= inputs.length) {
		return []
	}
	const route = reconstructRoute(deanon, sessionCode, inputs[payment.chosenPlanIndex])
	if (route.kind !== 'path' && route.kind !== 'loop') {
		return []
	}
	return [...new Set(route.nodes)] // distinct entities (a loop repeats its origin; count it once)
}

/**
 * The hop-0 seeds for harm-by-hop: every injected fault's target resolved to entity id(s). An entity fault
 * seeds its entity; a tally fault seeds **both** endpoints of that tally (both sit on the faulted link, hop 0).
 * An out-of-range tally index is skipped defensively.
 */
function faultSeedsOf(state: ServiceSessionState): number[] {
	const seeds: number[] = []
	const tallies = state.network?.tallies
	for (const fault of state.faults) {
		if ('entity' in fault.target) {
			seeds.push(fault.target.entity)
		} else if (tallies !== undefined) {
			const tally = tallies[fault.target.tally]
			if (tally !== undefined) {
				seeds.push(tally.stock, tally.foil)
			}
		}
	}
	return seeds
}

/** Read a numeric input, falling back when blank / not a number (populated fields, so the fallback is rare). */
function readNum(input: HTMLInputElement, fallback: number): number {
	const value = Number(input.value)
	return input.value.trim() === '' || Number.isNaN(value) ? fallback : value
}

/** Read an optional numeric input: blank (or not-a-number) ⇒ `undefined`. */
function readOptionalNum(input: HTMLInputElement): number | undefined {
	const trimmed = input.value.trim()
	if (trimmed === '') {
		return undefined
	}
	const value = Number(trimmed)
	return Number.isNaN(value) ? undefined : value
}

/** The status + stale-graph decision {@link mountLiveControls} applies on a snapshot carrying no network. */
export interface EmptyWorldReaction {
	/** The status line to show. */
	message: string
	/** Whether a previously-drawn network is now stale and must be dropped (the service's world went away). */
	dropStaleNetwork: boolean
}

/**
 * Decide the empty-world status line + whether to drop a stale drawn network, given only whether THIS client had
 * a network on screen before. Pure (no DOM, no session) — jest-tested without mounting the panel.
 *
 * `hadNetwork` false is the ordinary first-attach case (nothing generated yet, so nothing to explain). `true` means
 * a network was drawn and is now gone from under it — almost certainly the service restarting into a fresh, empty
 * World, so the message says that plainly instead of reading like the generic first-attach prompt.
 */
export function emptyWorldReaction(hadNetwork: boolean): EmptyWorldReaction {
	return hadNetwork
		? { message: 'The simulation service restarted; its world is empty. Generate a network to continue.', dropStaleNetwork: true }
		: { message: 'Pick a size, then Generate.', dropStaleNetwork: false }
}

/**
 * Mount the live-run panel into `host`, driving the shell via `liveHost`. The service socket/session are created
 * lazily in {@link LiveControls.connect} (the shell calls it when the build view is first revealed). Returns a
 * {@link LiveControls} the shell uses to connect, invalidate (on a file/sample load), and tear down.
 */
export function mountLiveControls(host: HTMLElement, liveHost: LiveRunHost): LiveControls {
	const SERVICE_DOWN_HINT = `Simulation service not running at ws://localhost:${DEFAULT_SERVICE_PORT}. Start it with \`yarn sim:server\` (or \`yarn sim\` for both).`

	// ── Service + run state ──
	let client: ServiceClient | undefined
	let session: ServiceSession | undefined
	/** Whether the build view is the active one — gates every shell mutation in `onChange`. */
	let buildActive = false
	let phase: Phase = 'idle'
	let view: GraphView | undefined
	/** Which picked slot a node click fills next (toggles payer → recipient → payer …). */
	let pickTarget: 'from' | 'to' = 'from'
	/** True only while the client's `onSnapshot` is folding a fresh snapshot — `onChange` then takes the reset path. */
	let snapshotIncoming = false
	/** How far into `state.activity` we have scanned for the driven `run` applieds. */
	let seenActivity = 0
	let runDoneSearch = false
	let runDoneSettle = false
	let listPlansSent = false
	/** The found-plan index the user selected in step 3, or `undefined`. */
	let selectedPlanIndex: number | undefined
	// ── Follow-the-world state (the panel mirrors a world someone else drives, not only this client's own run) ──
	/**
	 * Are we mirroring a world someone ELSE (an agent/cli, or another browser) drives? Latched `true` in
	 * {@link drainActivity} when a FOREIGN activity entry lands (any issuer that is not this connection's own
	 * `state.you`), cleared ({@link resetFollow}) the moment this client drives its own action. This latch — NOT the
	 * phase — is what distinguishes a foreign-driven `paths`/`done` from this client's own at-rest result: after it
	 * finishes its own payment and presses New payment the adapter keeps `payment.active` with an `outcome`, so
	 * "payment active while at rest" is not a reliable foreign signal.
	 */
	let followingForeign = false
	/**
	 * The identity of the network last drawn (set inside {@link redrawFromState}). A derived `state.network` of a
	 * different identity, with `!state.awaitingNetwork`, while the viewer is NOT `generating`, means a foreign
	 * generate/load landed — {@link followForeignNetwork} redraws and follows it.
	 */
	let lastDrawnNetwork: Network | undefined
	/**
	 * The (index, stage) the replay panel is currently mounted for — set at the end of {@link finishSearch}
	 * (`'paths'`) and {@link finishSettle} (`'done'`), so a follow re-mount happens only on a real (index, stage)
	 * change (for viewer- and foreign-driven mounts alike).
	 */
	let mountedIndex: ServiceSessionState['index']
	let mountedStage: 'paths' | 'done' | undefined
	/** The highest activity `seq` already rendered; a foreign line past it flashes once (see {@link renderActivity}). */
	let lastActivitySeqRendered = -1
	/**
	 * A Run-it-live setup waiting for the attach snapshot before its world rebuild is dispatched. Set by
	 * {@link runItLive} when the socket is still connecting (the fresh-session case), fired — and cleared — at the
	 * end of {@link handleSnapshot}. Deferring is mandatory: a `generate`/`load` sent before the snapshot either
	 * drops (the socket is not `connected` yet) or has its `phase` stomped back to `idle` by the snapshot reset.
	 */
	let pendingRebuild: RecordedSetup | undefined
	/**
	 * Memoised whole-network oracle comparison for the Paths area's no-path note (`ensureNoRouteComparison`): the
	 * key (from/to/amount/depth) plus the network *reference* are exactly what `checkNoRoute` depends on, so a cache
	 * hit skips re-running Edmonds–Karp on every `onChange`/`renderStepArea`. Keying on the network reference (not
	 * its entity/tally counts) is collision-free: a regenerate swaps in a new `Network` object, so a fresh network
	 * with the same counts but different topology never reuses a stale verdict.
	 */
	let noRouteComparisonKey: string | undefined
	let noRouteComparisonNetwork: Network | undefined
	let noRouteComparison: string | undefined

	// ── DOM ──
	host.textContent = ''
	const wrap = document.createElement('div')
	wrap.className = 'tsv-live'

	const generatorField = selectField('generator', [
		{ value: 'scale-free', label: 'scale-free' },
		{ value: 'uniform', label: 'uniform' },
		{ value: 'clustered', label: 'clustered' },
		{ value: 'small-world', label: 'small-world' },
	])
	const genSelect = generatorField.select
	const entityCountField = numberField('entities', 200, { min: 1, step: 1 })
	const seedField = numberField('seed', 1, { step: 1 })
	const genParamsHost = document.createElement('div')
	const genParamInputs = new Map<string, HTMLInputElement>()

	const capacityField = selectField('capacity', [
		{ value: 'constant', label: 'constant' },
		{ value: 'unlimited', label: 'unlimited' },
		{ value: 'uniform', label: 'uniform' },
		{ value: 'lognormal', label: 'lognormal' },
	])
	const capSelect = capacityField.select
	const capParamsHost = document.createElement('div')
	const capParamInputs = new Map<string, HTMLInputElement>()

	// The participant-model choice (ux.md § More): Real (default) runs the taleus-core participant that can answer
	// bad-actor faults (Refuse / Vote-void / Non-relay); Fast is the stand-in for large networks that refuses them.
	// Labelled "entity model" (not bare "entity") so it reads as a setting, not a participant (ux.md § Words). A change
	// invalidates the drawn network — the kind is World setup state fixed at generate/load, so switching needs a
	// re-Generate. NOTE: Fast is the large-run opt-in; there is no numeric real-entity size guard, so a very large Real
	// run is slow, never refused — pick Fast for big networks that do not need bad-actor faults.
	const entityField = selectField('entity model', [
		{ value: 'real', label: 'real (default)' },
		{ value: 'fast', label: 'fast (large networks)' },
	])
	const entitySelect = entityField.select

	// Network conditions (ux.md § More): the knobs the service's `generate`/`load` carries so a live run spreads over
	// real time and renders sleeping/late nodes. Latency defaults to the World's hidden 200 ms base (so a form left
	// here emits no conditions and stays byte-identical to a plain run); the fractions default to 0 (off). A change to
	// any of these invalidates the drawn network — conditions are fixed at generate/load time (the World stores them
	// in `setup()`), so re-running with a different condition needs a re-Generate.
	const latencyField = numberField('latency (ms)', DEFAULT_CONDITIONS_LATENCY_MS, { min: 0, step: 10 })
	const dropFractionField = numberField('drop fraction', 0, { min: 0, step: 0.05 })
	const sleepingFractionField = numberField('sleeping fraction', 0, { min: 0, step: 0.05 })
	const lateFractionField = numberField('late fraction', 0, { min: 0, step: 0.05 })
	const lateLatencyField = numberField('late latency (ms)', DEFAULT_LATE_LATENCY_MS, { min: 0, step: 500 })
	const conditionsSeedField = numberField('conditions seed', 0, { step: 1 })
	// The discovery time budget (optional): blank ⇒ the engine default. A change invalidates the network for the same
	// reason the conditions do — the budget rides the `generate`/`load` command's setup, not the payment.
	const initialBudgetField = numberField('initial budget (ms)', undefined, { min: 0, step: 100 })
	const perHopBudgetField = numberField('per-hop budget (ms)', undefined, { min: 0, step: 100 })

	const amountField = numberField('amount', 1, { min: 0, step: 1 })
	const depthField = numberField('depth', 6, { min: 1, step: 1 })
	const fromField = numberField('payer', undefined, { min: 0, step: 1 })
	const toField = numberField('recipient', undefined, { min: 0, step: 1 })
	const fromInput = fromField.input
	const toInput = toField.input

	const readout = document.createElement('div')
	readout.className = 'tsv-live-readout'

	const buttons = document.createElement('div')
	buttons.className = 'tsv-live-buttons'
	const generateButton = buttonEl('Generate')
	const searchButton = buttonEl('Search')
	const proceedButton = buttonEl('Proceed')
	const cancelButton = buttonEl('Cancel')
	generateButton.disabled = true
	searchButton.disabled = true
	proceedButton.className = 'tsv-live-proceed'
	proceedButton.style.display = 'none'
	cancelButton.className = 'tsv-live-cancel'
	cancelButton.disabled = true
	buttons.append(generateButton, searchButton, proceedButton, cancelButton)

	const statusEl = document.createElement('div')
	statusEl.className = 'tsv-live-status'
	const errorEl = document.createElement('div')
	errorEl.className = 'tsv-live-error'
	// The step-3 (paths list + Proceed) / step-5 (outcome + cost + New payment) area, rebuilt from the derived state.
	const stepArea = document.createElement('div')
	stepArea.className = 'tsv-live-steps'

	// The issuer-tagged command log: every applied command, labelled by who drove it (you / agent / cli), in `seq`
	// order. This is Option B from the ticket — a sibling command strip, NOT interleaved with the bottom-bar protocol
	// event log. It lives here (in the live panel, which owns the adapter) rather than in the bottom bar because the
	// replay controller tears the bottom bar down and re-mounts it on every search/settlement mount, whereas this
	// panel survives the whole run; the two logs therefore sit in different regions by design. See docs/ux.md.
	// The active-faults list (ux.md § Faults): one row per injected fault + a remove button, built from the derived
	// fault set (`session.state().faults`). Lives in the build panel (which owns the session), hidden until the first
	// fault is injected. The label carries the count — "Faults (N)".
	const faultsSection = document.createElement('div')
	faultsSection.className = 'tsv-live-faults'
	const faultsLabel = sectionLabel('Faults')
	const faultsList = document.createElement('div')
	faultsList.className = 'tsv-live-faults-list'
	// A refused-fault message (a bad-actor fault injected while Fast is selected): the capability gate's reason, shown
	// here in the Faults section rather than swallowed. Hidden (empty) until a fault change is refused.
	const faultsError = document.createElement('div')
	faultsError.className = 'tsv-live-error'
	faultsSection.append(faultsLabel, faultsList, faultsError)
	faultsSection.style.display = 'none' // revealed once the first fault is injected OR a fault change is refused.

	const activitySection = document.createElement('div')
	activitySection.className = 'tsv-live-activity'
	const activityList = document.createElement('ul')
	activityList.className = 'tsv-live-activity-list'
	activitySection.append(sectionLabel('Activity'), activityList)
	activitySection.style.display = 'none' // revealed once the first command lands.

	// Rare settings (seed, depth, generator/capacity-specific params) fold under one collapsed "More" disclosure,
	// below the common fields — see `moreSettingsOpen`'s doc for why its open/closed state is module-level.
	const moreDetails = document.createElement('details')
	moreDetails.className = 'tsv-live-more'
	moreDetails.open = moreSettingsOpen
	const moreSummary = document.createElement('summary')
	moreSummary.className = 'tsv-section-title'
	moreSummary.textContent = 'More'
	moreDetails.append(
		moreSummary,
		entityField.row,
		seedField.row,
		depthField.row,
		genParamsHost,
		capParamsHost,
		sectionLabel('Conditions'),
		latencyField.row,
		dropFractionField.row,
		sleepingFractionField.row,
		lateFractionField.row,
		lateLatencyField.row,
		conditionsSeedField.row,
		sectionLabel('Budget'),
		initialBudgetField.row,
		perHopBudgetField.row,
	)
	moreDetails.addEventListener('toggle', () => {
		moreSettingsOpen = moreDetails.open
	})

	wrap.append(
		// Action row pinned at the top, above every setting, so Generate/Search/Proceed/Cancel never scroll out of
		// view behind a long settings list; `updateUi`/`renderStepArea` toggle which of these show and are enabled.
		buttons,
		// The Activity strip sits directly under the action row (top of the left pane) so a following viewer sees an
		// agent/cli's commands arrive — and flash — without scrolling past the settings. Its own `max-height`/scroll
		// (styles.ts) keeps it from crowding the form; it stays hidden until the first command lands.
		activitySection,
		sectionLabel('Generator'),
		generatorField.row,
		entityCountField.row,
		sectionLabel('Capacity'),
		capacityField.row,
		// The live payment section is an action (nothing is chosen yet), so it is worded as the action — matching the
		// `mode: 'live'` step-1 title in core/steps.ts (the five-step merge, ux.md Phase 2, will consume that model here).
		sectionLabel('Choose payer and recipient'),
		fromField.row,
		toField.row,
		readout,
		amountField.row,
		moreDetails,
		statusEl,
		errorEl,
		stepArea,
		faultsSection,
	)
	host.append(wrap)

	function setStatus(message: string): void {
		statusEl.textContent = message
	}

	function clearError(): void {
		errorEl.textContent = ''
	}

	function clearStepArea(): void {
		stepArea.textContent = ''
	}

	// ── Form rebuild (dynamic per-generator / per-capacity params) ──

	/** Rebuild the generator-specific param inputs for the chosen generator; a change invalidates the network. */
	function rebuildGenParams(): void {
		genParamsHost.textContent = ''
		genParamInputs.clear()
		for (const spec of GENERATOR_PARAMS[genSelect.value as GeneratorId]) {
			const { row, input } = numberField(spec.label, spec.value, { min: spec.min, step: spec.step })
			input.addEventListener('input', invalidateGenerated)
			genParamInputs.set(spec.key, input)
			genParamsHost.append(row)
		}
	}

	/** Rebuild the capacity param inputs for the chosen capacity kind; a change invalidates the network. */
	function rebuildCapParams(): void {
		capParamsHost.textContent = ''
		capParamInputs.clear()
		for (const spec of CAPACITY_PARAMS[capSelect.value as CapacityKind]) {
			const { row, input } = numberField(spec.label, spec.value, { min: spec.min, step: spec.step })
			input.addEventListener('input', invalidateGenerated)
			capParamInputs.set(spec.key, input)
			capParamsHost.append(row)
		}
	}

	/**
	 * Sync the build form's inputs from an installed network's provenance (`network.meta`): the generator, entity
	 * count, seed, and the generator-specific params. Called after a FOREIGN generate/load redraw and after a
	 * snapshot redraw, so the form shows the network actually on screen rather than the stale defaults (e.g. the
	 * 200-entity default after an agent generated 60). Values are set directly — a programmatic `.value` assignment
	 * fires no `input`/`change` event, so this never triggers `invalidateGenerated` (which would bounce the phase to
	 * `idle`); the generator's own param inputs are rebuilt by a direct `rebuildGenParams()` call for the same reason
	 * (the `change` wiring would also fire `invalidateGenerated`). Capacity is NOT in `meta` (it is a per-tally
	 * capacity draw, not provenance), so the capacity controls are left untouched — the user's last choice stands.
	 */
	function syncFormFromNetwork(network: Network): void {
		const meta = network.meta
		// `meta.generator` is the canonical tallysim id, which equals the form's GeneratorId for the four offered
		// generators. A foreign/other id (a test fixture's 'test', a future generator) has no matching <option>, so
		// leave the selector + its param inputs as-is rather than blanking the <select>.
		if (isGeneratorId(meta.generator)) {
			genSelect.value = meta.generator
			rebuildGenParams()
			for (const [key, input] of genParamInputs) {
				const value = meta.params[key]
				if (value !== undefined) {
					input.value = String(value)
				}
			}
		}
		if (meta.params.entityCount !== undefined) {
			entityCountField.input.value = String(meta.params.entityCount)
		}
		seedField.input.value = String(meta.seed)
	}

	// ── Reading the form ──

	/** The capacity distribution for the current kind + its param inputs. */
	function readCapacity(): CapacityDistribution {
		const kind = capSelect.value as CapacityKind
		const num = (key: string, fallback: number): number => {
			const input = capParamInputs.get(key)
			return input === undefined ? fallback : readNum(input, fallback)
		}
		switch (kind) {
			case 'unlimited': {
				return { kind: 'unlimited' }
			}
			case 'constant': {
				return { kind: 'constant', limit: num('limit', 100) }
			}
			case 'uniform': {
				return { kind: 'uniform', min: num('min', 10), max: num('max', 100) }
			}
			case 'lognormal': {
				return { kind: 'lognormal', mu: num('mu', 3), sigma: num('sigma', 1) }
			}
		}
	}

	/** The picked payer/payee, read from the (source-of-truth) number inputs. */
	function readPicked(): { from: number | undefined; to: number | undefined } {
		return { from: readOptionalNum(fromInput), to: readOptionalNum(toInput) }
	}

	/**
	 * Read the conditions/budget half of the form, applying the default-omission + always-latency rules (the pure
	 * {@link buildConditions}): a form left at its defaults yields no `conditions` (a plain run stays byte-identical),
	 * and any non-default knob turns the block on with a constant latency always included. Blank budget inputs ⇒ the
	 * engine default.
	 */
	function readConditions(): { conditions?: LiveRunParams['conditions']; conditionsSeed?: number; budget?: LiveRunParams['budget'] } {
		return buildConditions({
			latencyMs: readNum(latencyField.input, DEFAULT_CONDITIONS_LATENCY_MS),
			dropFraction: readNum(dropFractionField.input, 0),
			sleepingFraction: readNum(sleepingFractionField.input, 0),
			lateFraction: readNum(lateFractionField.input, 0),
			lateLatencyMs: readNum(lateLatencyField.input, DEFAULT_LATE_LATENCY_MS),
			conditionsSeed: readNum(conditionsSeedField.input, 0),
			initialBudgetMs: readOptionalNum(initialBudgetField.input),
			perHopBudgetMs: readOptionalNum(perHopBudgetField.input),
		})
	}

	/**
	 * Read the network-shaping half of the form into {@link LiveRunParams}, so `buildNetworkSource` can build the
	 * `generate` command's `{ generator, params, capacity, seed }`. Conditions/budget ride the `generate`/`load`
	 * command (threaded via {@link conditionsFragment}); amount/depth are carried for the nominal shape only (the
	 * real payment is the separate `startPayment`).
	 */
	function readParams(): LiveRunParams {
		const generatorParams: Record<string, number> = {}
		for (const [key, input] of genParamInputs) {
			generatorParams[key] = Number(input.value)
		}
		const { from, to } = readPicked()
		const params: LiveRunParams = {
			generator: genSelect.value as GeneratorId,
			entityCount: readNum(entityCountField.input, 200),
			generatorParams,
			capacity: readCapacity(),
			seed: readNum(seedField.input, 0),
			amount: readNum(amountField.input, 1),
			depth: readNum(depthField.input, 6),
			entity: entitySelect.value as 'real' | 'fast',
		}
		const { conditions, conditionsSeed, budget } = readConditions()
		if (conditions !== undefined) {
			params.conditions = conditions
		}
		if (conditionsSeed !== undefined) {
			params.conditionsSeed = conditionsSeed
		}
		if (budget !== undefined) {
			params.budget = budget
		}
		if (from !== undefined) {
			params.from = from
		}
		if (to !== undefined) {
			params.to = to
		}
		return params
	}

	// ── Picking ──

	/** Reflect the picked payer/payee onto the graph marks + readout (no phase change). */
	function reflectPicks(): void {
		const { from, to } = readPicked()
		view?.setPicked(from !== undefined ? entityName(from) : undefined, to !== undefined ? entityName(to) : undefined)
		readout.textContent = `payer ${from ?? '—'} → recipient ${to ?? '—'}`
	}

	/** Write `value` into `input` unless the user is actively editing it right now (has DOM focus). */
	function setIfNotEditing(input: HTMLInputElement, value: string): void {
		if (document.activeElement !== input) {
			input.value = value
		}
	}

	/**
	 * Reflect a FOREIGN payment's recovered payer/recipient/amount/depth onto the form inputs (the same
	 * source-of-truth fields a hand-driven Search reads back via `readParams`/`readPicked`) plus the graph marks +
	 * readout — the adapter recovers these via its `query { what: 'payment' }` after a foreign `startPayment` (or
	 * echoes them straight off a snapshot), so a following viewer sees who is paying whom — and with what amount and
	 * depth — before any search events arrive. Skips any field the user is actively editing ({@link setIfNotEditing}),
	 * the same way a foreign generate must not clobber a form field mid-edit. The direct `.value =` writes fire no
	 * `input`/`change` event (see `syncFormFromNetwork`'s doc), so this never trips `syncPicked`'s `invalidateAttempt`.
	 */
	function reflectForeignPicks(p: PaymentAnswer): void {
		if (p.from === undefined || p.to === undefined) {
			return
		}
		setIfNotEditing(fromInput, String(p.from))
		setIfNotEditing(toInput, String(p.to))
		if (p.amount !== undefined) {
			setIfNotEditing(amountField.input, String(p.amount))
		}
		if (p.depth !== undefined) {
			setIfNotEditing(depthField.input, String(p.depth))
		}
		reflectPicks()
	}

	/** A payment-field edit (pick or amount/depth): reflect, reset any in-flight/finished attempt, refresh the UI. */
	function syncPicked(): void {
		reflectPicks()
		invalidateAttempt()
		refreshUi()
	}

	/**
	 * A node click fills the next picked slot (payer, then payee), writing into the source-of-truth input. Guarded to
	 * `ready`: `pick` and the replay controller's inspector-pin handler BOTH ride the same (stacked) sigma `clickNode`
	 * listener on the shared GraphView, so after a search a node click fires both. Picking only makes sense before a
	 * search — and, unguarded, `pick`'s `syncPicked → invalidateAttempt` would drop the live attempt back to `ready`
	 * on every post-search node click, defeating the inspector fault group (its inject no-ops outside `paths`/`done`).
	 * The guard lets a node click in `paths`/`done` do nothing but pin + inject; re-picking a payer/recipient needs a
	 * New payment first (back to `ready`), which matches the step-based UX.
	 */
	function pick(nodeKey: string): void {
		if (phase !== 'ready') {
			return
		}
		const target = pickTarget === 'from' ? fromInput : toInput
		target.value = String(Number(nodeKey))
		pickTarget = pickTarget === 'from' ? 'to' : 'from'
		syncPicked()
	}

	// ── Service session ──

	/** The hint text for the current connection state (the top-bar indicator title). */
	function connectionHint(state: ConnectionState): string {
		if (state === 'connected') {
			return 'Connected to the simulation service.'
		}
		if (state === 'connecting') {
			return 'Connecting to the simulation service…'
		}
		return SERVICE_DOWN_HINT
	}

	/** Create the client + session on first use (lazy). The session's `onChange` is the one reactor below. */
	function ensureSession(): void {
		if (session !== undefined) {
			return
		}
		const c = createServiceClient({
			onSnapshot: (snapshot, you) => {
				snapshotIncoming = true
				session?.receiveSnapshot(snapshot, you)
				snapshotIncoming = false
			},
			onApplied: (result) => session?.receiveApplied(result),
			// The transport's generic drop/error ("service socket error") is uninformative on its own — show the same
			// actionable hint the connection light's tooltip carries instead of the raw wire message.
			onError: (error) => session?.receiveError(error === SERVICE_SOCKET_ERROR ? SERVICE_DOWN_HINT : error),
			onState: (state) => {
				session?.setConnection(state)
				liveHost.setConnection(state, connectionHint(state))
			},
		})
		client = c
		session = createServiceSession({ send: (command) => c.send(command), onChange: (state) => onChange(state) })
	}

	// ── The one reactor ──

	/**
	 * React to one derived-state change (an applied / snapshot / error / connection frame). Gated on `buildActive`
	 * so an agent-driven frame or a reconnect snapshot never clobbers a loaded trace's view. A snapshot takes the
	 * reset path; otherwise the four reactions drive the generate → search → settle sequence, then the UI + step
	 * area re-render off the latest state.
	 */
	function onChange(state: ServiceSessionState): void {
		if (!buildActive) {
			// The build view is not active (a trace is loaded over it) — the connection indicator still updates via the
			// client's `onState`, but we must not mutate the shell's graph/replay out from under the loaded trace.
			return
		}
		if (snapshotIncoming) {
			handleSnapshot(state)
			return
		}
		drainActivity(state)
		// Follow a world someone ELSE drives (agent/cli): redraw on a foreign generate/load, mount the replay on a
		// foreign search/settle. Runs BEFORE the four own-sequence reactions; it bails out of the viewer's own
		// generate (reaction A's job) and out of the viewer's own in-flight search/settle, so the two never collide.
		followForeign(state)
		// Reaction A — draw the generated network once its `query { what: 'network' }` has answered.
		// NOTE (tripwire): on a *re*-generate (a network already drawn), `state.network` still holds the PRIOR network
		// in the window between this viewer's `generate` send and its applied frame (which sets `awaitingNetwork`). A
		// frame arriving in that window — only possible with a concurrent external driver, which this adapter assumes
		// away (see service-session.ts's "viewer-driven session" NOTEs) — would redraw the stale network and advance to
		// `ready` early. If concurrent drivers ever become supported, gate this on the network object changing identity.
		if (phase === 'generating' && state.network !== undefined && !state.awaitingNetwork) {
			redrawFromState(state)
			phase = 'ready'
			setStatus('Network ready. Pick a payer and a recipient, then Search.')
		}
		// Reaction B — once discovery reports a route, ask for the plan list (guarded: `listPlans` errors with none).
		if (phase === 'searching' && state.payment.found && !listPlansSent && session !== undefined) {
			session.dispatch({ cmd: 'listPlans' })
			listPlansSent = true
		}
		// Reaction C — the discovery `run` finished: mount the replay + show step 3.
		if (phase === 'searching' && runDoneSearch) {
			finishSearch(state)
		}
		// Reaction D — the settlement `run` finished: re-mount the replay (autoplay) + show step 5.
		if (phase === 'settling' && runDoneSettle) {
			finishSettle(state)
		}
		updateUi(state)
		renderStepArea(state)
		renderActivity(state)
		renderFaults(state)
		updateSaveables(state)
	}

	/**
	 * Scan the new activity entries for THIS client's own driven `run` applieds (marking the search/settle run
	 * done), and latch {@link followingForeign} the moment a FOREIGN command lands — the signal that someone else
	 * (an agent/cli, or another browser) is driving this world and the panel should follow it.
	 *
	 * Own-vs-foreign is `entry.issuer === state.you` (this connection's own label), NOT the literal `'viewer'`:
	 * a second browser's own label is `'viewer 2'`, so keying off `'viewer'` would miss its own `run` (hanging its
	 * search) and misfile its own commands as foreign. `state.you` is set by the attach snapshot, which always
	 * precedes any applied frame.
	 */
	function drainActivity(state: ServiceSessionState): void {
		for (let i = seenActivity; i < state.activity.length; i++) {
			const entry = state.activity[i]
			if (entry.issuer === state.you && entry.cmd === 'run') {
				if (phase === 'searching') {
					runDoneSearch = true
				} else if (phase === 'settling') {
					runDoneSettle = true
				}
			} else if (entry.issuer !== state.you) {
				followingForeign = true
			}
		}
		seenActivity = state.activity.length
	}

	/**
	 * Follow a world driven by someone else. Called in {@link onChange} right after {@link drainActivity}, before the
	 * four own-sequence reactions.
	 *   1. The viewer's own in-flight generate is reaction A's job — bail.
	 *   2. A derived network of a new identity (that has finished its `query network`) means a foreign generate/load
	 *      landed — redraw and reset to `ready`.
	 *   3. Not following a foreign driver — nothing to mirror.
	 *   4. The viewer's own search/settle is in flight — don't interfere.
	 *   5. Otherwise mirror the foreign payment's progress onto the replay panel.
	 */
	function followForeign(state: ServiceSessionState): void {
		if (phase === 'generating') {
			return
		}
		if (state.network !== undefined && state.network !== lastDrawnNetwork && !state.awaitingNetwork) {
			followForeignNetwork(state)
			return
		}
		if (!followingForeign) {
			return
		}
		if (phase === 'searching' || phase === 'settling') {
			return
		}
		followForeignPayment(state)
	}

	/**
	 * A foreign generate/load installed a new network: redraw it and reset the panel to `ready`, discarding any of
	 * the viewer's own in-flight/finished payment (its index/plans no longer describe this world). Mirrors the reset
	 * {@link onGenerate} does for the viewer's own generate, but driven off the derived state rather than a button.
	 */
	function followForeignNetwork(state: ServiceSessionState): void {
		const wasMidSequence = phase === 'searching' || phase === 'paths' || phase === 'settling' || phase === 'done'
		redrawFromState(state) // redraws, re-wires click-to-pick, and updates `lastDrawnNetwork`.
		if (state.network !== undefined) {
			// Sync the form to the agent's network (generator / entity count / seed / params) so the build inputs match
			// what is on screen — not the stale defaults (e.g. 200 after an agent generated 60). Capacity is not in meta.
			syncFormFromNetwork(state.network)
		}
		selectedPlanIndex = undefined
		liveHost.isolateRoute(undefined)
		clearStepArea()
		listPlansSent = false
		runDoneSearch = false
		runDoneSettle = false
		resetFollow() // the viewer's own attempt is gone; stop treating any prior mount as live.
		phase = 'ready'
		setStatus(
			wasMidSequence
				? 'An agent generated a new network — your payment was reset. Pick a payer and a recipient, then Search.'
				: 'An agent generated a new network. Pick a payer and a recipient, then Search.',
		)
	}

	/**
	 * Mirror a foreign-driven payment onto the replay panel: mount `done` once it has settled, else `paths` once it
	 * has found routes with a listed plan set, else clear a prior mount when a fresh foreign `startPayment` wiped the
	 * result. Each mount fires only on a real (index, stage) change (the `mountedStage`/`mountedIndex` guards), so a
	 * burst of following frames re-mounts at most once per stage.
	 *
	 * NOTE: concurrent SIMULTANEOUS driving is out of scope (the viewer mid-OWN-search while an agent also drives the
	 * same world): {@link followForeign} bails during the viewer's own `searching`/`settling`, and a foreign fault
	 * re-run while the viewer is only *watching* a `paths`/`done` stage may not refresh the mounted replay within the
	 * same (index, stage) signature. Taking over (a viewer button press) resets the follow state and resumes cleanly.
	 */
	function followForeignPayment(state: ServiceSessionState): void {
		const p = state.payment
		if (!p.active) {
			return
		}
		// Show the payer/recipient rings as soon as the foreign payment starts, before any search events arrive. Safe
		// to re-apply on every following frame (it only sets the two picked marks + the readout; the found-route
		// isolate is a separate seam the mount branches below drive).
		reflectForeignPicks(p)
		// NOTE: a FOREIGN no-route payment (discover found nothing) never mounts here — both mount branches require
		// `p.found`. The viewer's own no-route search mounts the spread + "No path found" (reaction C → finishSearch);
		// a followed one shows only the rings. Fine while follow is scoped to found routes (not a regression — foreign
		// painted nothing before 9.64); if following no-route runs matters, add a `!p.found && index` spread-mount branch.
		if (p.outcome !== undefined && state.index !== undefined) {
			if (!(mountedStage === 'done' && mountedIndex === state.index)) {
				finishSettle(state)
			}
		} else if (p.found && state.plans.length > 0 && state.index !== undefined) {
			if (!(mountedStage === 'paths' && mountedIndex === state.index)) {
				finishSearch(state)
			}
		} else if (!p.found && state.index === undefined && (phase === 'paths' || phase === 'done')) {
			// A fresh foreign `startPayment` cleared the prior result (the adapter reset the run-derived index). Drop
			// the stale mount and return to `ready` to watch the new attempt — NOT `searching`/`settling`, which would
			// make `followForeign` step 4 bail and stop following.
			liveHost.isolateRoute(undefined)
			clearStepArea()
			mountedIndex = undefined
			mountedStage = undefined
			phase = 'ready'
			setStatus('An agent is running a payment…')
		}
	}

	/** Clear the follow-the-world latch + mounted-stage tracking — the viewer is taking over (or the panel is resetting). */
	function resetFollow(): void {
		followingForeign = false
		mountedIndex = undefined
		mountedStage = undefined
	}

	/** Mount the discovery replay + transition to step 3 (paths), or the disabled panel for a zero-event run. */
	function finishSearch(state: ServiceSessionState): void {
		const { index, deanon, conditions } = state
		if (index === undefined || deanon === undefined || conditions === undefined) {
			// A degenerate zero-event run (< 2 entities / an edge-less net): the adapter never minted an index.
			liveHost.mountDisabledReplay()
			phase = 'paths'
			mountedIndex = state.index
			mountedStage = 'paths'
			return
		}
		if (state.payment.found && state.plans.length === 0) {
			// Found, but the `listPlans` applied has not landed yet — stay in `searching` and let the next frame mount.
			return
		}
		// Autoplay so a watcher sees the search spread (live runs carry real event times), as the settle mount does.
		liveHost.mountReplay({ index, deanon, conditions, routeSource: state.routeSource, autoplay: true, faultController })
		selectedPlanIndex = undefined
		phase = 'paths'
		mountedIndex = state.index
		mountedStage = 'paths'
		setStatus(state.payment.found ? `Found ${state.plans.length} path${state.plans.length === 1 ? '' : 's'}.` : 'No path found.')
	}

	/** Re-mount the replay over the full (discovery + settlement) index and autoplay it; transition to step 5. */
	function finishSettle(state: ServiceSessionState): void {
		const { index, deanon, conditions } = state
		if (index !== undefined && deanon !== undefined && conditions !== undefined) {
			liveHost.mountReplay({ index, deanon, conditions, routeSource: state.routeSource, autoplay: true, faultController })
		} else {
			liveHost.mountDisabledReplay()
		}
		phase = 'done'
		mountedIndex = state.index
		mountedStage = 'done'
	}

	/** Redraw the graph from the derived network and re-wire click-to-pick (generate reaction + snapshot reset). */
	function redrawFromState(state: ServiceSessionState): void {
		if (state.network === undefined) {
			return
		}
		// Track the drawn network's identity so `followForeign` can tell a foreign generate/load (a new identity) from
		// the network already on screen. Set before the render so a `renderNetwork` failure still records the attempt
		// (no endless re-trigger of `followForeignNetwork` on a view that refused to draw).
		lastDrawnNetwork = state.network
		view = liveHost.renderNetwork(state.network)
		if (view !== undefined) {
			// This registers the live payer/recipient `pick` node-click handler on the view at generate time. The replay
			// controller later registers its OWN node-click handler (inspector pin) on the SAME GraphView when it mounts
			// (mountReplay reuses `state.view`, it does not rebuild it), and sigma STACKS listeners — so after a search a
			// node click fires BOTH `pick` and the inspector pin. `pick` is guarded to `phase === 'ready'` (see its doc)
			// so a post-search click only pins (+ injects via the fault group), never clobbers the live attempt.
			// NOTE: each mountReplay re-registers the inspector pin/edge handlers on the persistent view (sigma has no
			// removal), so a live run that re-drives faults accumulates stacked (idempotent) inspector listeners; if a
			// long fault session ever leaks noticeably, give GraphView a clear-handlers hook and call it at mountReplay.
			view.onNodeClick(pick)
			reflectPicks()
		}
	}

	/**
	 * A fresh attach/reconnect snapshot: reset the local run cursors and derive a coarse phase from the snapshot.
	 *
	 * NOTE (tripwire): the World's playback cursor is global, not per-client, and a snapshot carries no recorded
	 * trace or plans — so a viewer attaching while an agent/cli is mid-payment cannot re-pull the events that
	 * agent's `run` already consumed. We therefore do not animate a payment already running elsewhere; the user must
	 * start a New payment to drive one they can watch. If per-client replay is ever needed, the snapshot must carry
	 * the trace (a server change), not this client.
	 */
	function handleSnapshot(state: ServiceSessionState): void {
		seenActivity = state.activity.length
		runDoneSearch = false
		runDoneSettle = false
		listPlansSent = false
		selectedPlanIndex = undefined
		resetFollow() // a fresh attach/reconnect derives its own coarse phase below — start the follow state clean.
		liveHost.isolateRoute(undefined)
		clearStepArea()
		// A snapshot's activity is history, not newly-arrived lines — seed the flash cursor to its newest seq so a
		// first attach to an already-active world does not flash the whole foreign backlog at once (reconnect is
		// already covered: the cursor persists across the disconnect). Monotonic — never lowers the cursor.
		lastActivitySeqRendered = state.activity.reduce((max, entry) => Math.max(max, entry.seq), lastActivitySeqRendered)
		renderActivity(state)
		renderFaults(state)
		updateSaveables(state)
		if (state.network === undefined) {
			phase = 'idle'
			view = undefined
			// `lastDrawnNetwork` persists across snapshots (reset only here) — a defined value means this client had
			// a network on screen before this one, so an empty snapshot now is the service's world going away from
			// under it (almost certainly a `tallysim-server` restart), not the ordinary first-attach case. Say so
			// plainly rather than silently falling back to the generic prompt as if nothing had ever been generated.
			const reaction = emptyWorldReaction(lastDrawnNetwork !== undefined)
			if (reaction.dropStaleNetwork) {
				lastDrawnNetwork = undefined
				liveHost.clearNetwork()
			}
			setStatus(reaction.message)
			updateUi(state)
			return
		}
		redrawFromState(state)
		if (state.network !== undefined) {
			// The snapshot's network is the reconnected/attached world's — sync the form to it (generator / entity
			// count / seed / params) so the build inputs match what is drawn. Capacity is not in meta (see the helper).
			syncFormFromNetwork(state.network)
		}
		if (!state.payment.active) {
			phase = 'ready'
			setStatus('Network ready. Pick a payer and a recipient, then Search.')
		} else if (state.payment.outcome !== undefined) {
			// A finished payment is in the snapshot — show its outcome (no trace/plans to animate).
			reflectForeignPicks(state.payment)
			phase = 'done'
			setStatus('A payment already settled on this session.')
		} else {
			// A payment is running, driven by someone else — see the tripwire NOTE above.
			reflectForeignPicks(state.payment)
			phase = 'ready'
			setStatus('A payment is already running (an agent is driving it); its events can’t be replayed here — start a New payment to drive one yourself.')
		}
		updateUi(state)
		renderStepArea(state)
		// The fresh-world reset is done; now it is safe to dispatch a deferred Run-it-live rebuild (its `generate`/
		// `load` would otherwise have been dropped mid-connect or had its phase stomped by this very reset).
		if (pendingRebuild !== undefined) {
			const setup = pendingRebuild
			pendingRebuild = undefined
			startRebuild(setup)
		}
	}

	// ── Button actions (fire-and-forget dispatch sequences) ──

	function onGenerate(): void {
		if (session === undefined) {
			return
		}
		resetFollow() // the viewer is driving its own generate now — stop following any foreign world.
		phase = 'generating'
		selectedPlanIndex = undefined
		liveHost.isolateRoute(undefined)
		clearError()
		clearStepArea()
		setStatus('Generating network…')
		// `buildNetworkSource` always returns the generator-recipe shape here (never the `{ materialized }` form), but
		// its return type is the `NetworkSource` union — narrow it before building the `generate` command. The entity
		// (participant model) is World setup state, not a network input, so `buildNetworkSource` drops it — read it off
		// the params and thread it onto the `generate` command directly.
		const params = readParams()
		const source = buildNetworkSource(params)
		if ('generator' in source) {
			// Thread the form's conditions/conditionsSeed/budget onto the generate (only the fields present on params),
			// so a live run spreads over real time and renders the sleeping/late nodes it actually used.
			session.dispatch({ cmd: 'generate', generator: source.generator, params: source.params, capacity: source.capacity, seed: source.seed, entity: params.entity, ...conditionsFragment(params) })
		}
		refreshUi()
	}

	function onSearch(): void {
		if (session === undefined) {
			return
		}
		const { from, to } = readPicked()
		if (from === undefined || to === undefined) {
			return
		}
		const amount = readNum(amountField.input, 1)
		const depth = readNum(depthField.input, 6)
		resetFollow() // the viewer is driving its own search now — stop following any foreign world.
		listPlansSent = false
		runDoneSearch = false
		selectedPlanIndex = undefined
		phase = 'searching'
		clearError()
		clearStepArea()
		setStatus('Searching for paths…')
		// A self-payment routes back to the origin (the adapter normalises `to = from` for a circular attempt).
		const shape = from === to ? 'circular' : 'linear'
		session.dispatch({ cmd: 'startPayment', from, to, amount, depth, shape })
		session.dispatch({ cmd: 'discover' })
		session.dispatch({ cmd: 'run' })
		refreshUi()
	}

	function onProceed(): void {
		if (session === undefined || selectedPlanIndex === undefined) {
			return
		}
		resetFollow() // the viewer is driving its own settlement now — stop following any foreign world.
		runDoneSettle = false
		phase = 'settling'
		setStatus('Settling…')
		session.dispatch({ cmd: 'proceed', planIndex: selectedPlanIndex })
		session.dispatch({ cmd: 'run' })
		session.dispatch({ cmd: 'query', what: 'metrics' })
		refreshUi()
	}

	function onNewPayment(): void {
		resetFollow() // the viewer is setting up its own payment now — stop following any foreign world.
		liveHost.isolateRoute(undefined)
		clearStepArea()
		selectedPlanIndex = undefined
		phase = 'ready'
		setStatus('Pick a payer and a recipient, then Search.')
		refreshUi()
	}

	/** Select a found-plan row: isolate it on the graph (seam #1 auto-fits) and re-render step 3. */
	function selectPath(index: number): void {
		selectedPlanIndex = index
		liveHost.isolateRoute(index)
		const s = session?.state()
		if (s !== undefined) {
			renderStepArea(s)
			updateUi(s)
		}
	}

	// ── Faults (ux.md § Faults): inject/remove + the phase-branched re-run that re-pulls the fresh trace ──

	/**
	 * Inject a fault from the inspector group and re-run the attempt with it active. Reachable only in `paths` / `done`
	 * (the inspector — hence the group — is mounted only after a search, and in both a payment is already active, so
	 * `injectFault` is always valid). `fromTime: 0` ⇒ the fault applies from the start of the re-run, so it affects
	 * discovery too (e.g. an offline entity drops from the plan list — the manual check's "plan list changes").
	 */
	function injectFromInspector(target: FaultTarget, kind: FaultKind): void {
		if (session === undefined || (phase !== 'paths' && phase !== 'done')) {
			return
		}
		session.dispatch({ cmd: 'injectFault', target, kind, fromTime: 0 })
		redriveAfterFaultChange()
	}

	/** Remove a fault by id (the inspector API + the build-panel list's remove button) and re-run without it. */
	function removeFaultById(faultId: string): void {
		if (session === undefined) {
			return
		}
		session.dispatch({ cmd: 'removeFault', faultId })
		redriveAfterFaultChange()
	}

	/**
	 * Re-pull the fresh trace after a fault inject/remove. The adapter reset the run-derived index on the applied
	 * frame, so the viewer re-issues the phase-appropriate commands (DECISION 2 in the ticket):
	 *   - `paths` / `searching` (before Proceed): re-drive discovery exactly like a fresh search (discover + run);
	 *     reaction B re-lists the plans, reaction C re-mounts step 3. The plan set may shrink, so drop any selection.
	 *   - `done` / `settling` (after Proceed): re-drive settlement with `run` ONLY — NOT `discover`, which would clear
	 *     the World's trace/lift and lose the consensus events — plus `query payment` / `query metrics` to refresh the
	 *     outcome/reason/settleError/costs; reaction D re-mounts step 5 with the autoplay.
	 */
	function redriveAfterFaultChange(): void {
		if (session === undefined) {
			return
		}
		if (phase === 'paths' || phase === 'searching') {
			listPlansSent = false
			runDoneSearch = false
			selectedPlanIndex = undefined
			phase = 'searching'
			liveHost.isolateRoute(undefined)
			clearStepArea()
			setStatus('Re-running the search with the fault…')
			session.dispatch({ cmd: 'discover' })
			session.dispatch({ cmd: 'run' })
		} else if (phase === 'done' || phase === 'settling') {
			runDoneSettle = false
			phase = 'settling'
			setStatus('Re-settling with the fault…')
			session.dispatch({ cmd: 'run' })
			session.dispatch({ cmd: 'query', what: 'payment' })
			session.dispatch({ cmd: 'query', what: 'metrics' })
		}
		refreshUi()
	}

	/** The inspector's fault surface: read the live fault set, inject on a target, remove by id. */
	const faultController: InspectorFaultController = {
		activeFaults: () => session?.state().faults ?? [],
		inject: (target, kind) => injectFromInspector(target, kind),
		remove: (faultId) => removeFaultById(faultId),
	}

	/** A plain label for a fault row: the target + kind (+ a non-zero start time), e.g. "entity 12 offline". */
	function faultLabel(fault: SnapshotFault): string {
		const target = 'entity' in fault.target ? `entity ${fault.target.entity}` : `tally ${fault.target.tally}`
		const from = fault.fromTime > 0 ? ` from ${Math.round(fault.fromTime)}ms` : ''
		return `${target} ${fault.kind}${from}`
	}

	/** One active-fault row: a human label + a remove button that re-runs the attempt without it. */
	function faultRow(fault: SnapshotFault): HTMLDivElement {
		const row = document.createElement('div')
		row.className = 'tsv-live-fault'
		const label = document.createElement('span')
		label.className = 'tsv-live-fault-label'
		label.textContent = faultLabel(fault)
		const remove = buttonEl('✕')
		remove.className = 'tsv-live-fault-remove'
		remove.title = 'Remove this fault and re-run the payment without it.'
		remove.addEventListener('click', () => removeFaultById(fault.id))
		row.append(label, remove)
		return row
	}

	/**
	 * Render the active-faults list (one row per injected fault) plus any refused-fault message from the derived
	 * state. Hidden only when there are no faults AND no refusal to show — so a refused bad-actor fault (e.g. Refuse
	 * under Fast) reveals the section to report the gate's reason instead of failing silently.
	 */
	function renderFaults(state: ServiceSessionState): void {
		faultsList.textContent = ''
		for (const fault of state.faults) {
			faultsList.append(faultRow(fault))
		}
		faultsLabel.textContent = `Faults (${state.faults.length})`
		faultsError.textContent = state.faultError ?? ''
		faultsSection.style.display = state.faults.length === 0 && state.faultError === undefined ? 'none' : ''
	}

	// ── Step area (step 3 paths / step 5 outcome) ──

	function renderStepArea(state: ServiceSessionState): void {
		clearStepArea()
		if (phase === 'paths') {
			renderPaths(state)
		} else if (phase === 'done') {
			renderOutcome(state)
		}
	}

	/**
	 * Render the issuer-tagged command log (who drove each action — you / agent / cli / another viewer) from
	 * `activity`, in `seq` order. A newly-arrived FOREIGN line (any command NOT this client's own, past the highest
	 * seq already rendered) flashes once: the `<li>` is recreated every render, so a CSS-animation class applied on
	 * creation plays exactly once. This client's own lines never flash — you drove them, so there is nothing to
	 * notice. Own-vs-foreign keys off `state.you` (this connection's own label), so another browser's commands
	 * (`viewer 2`, …) both flash and read verbatim rather than being mistaken for your own.
	 */
	function renderActivity(state: ServiceSessionState): void {
		activityList.textContent = ''
		const ordered = [...state.activity].sort((a, b) => a.seq - b.seq)
		let maxSeq = lastActivitySeqRendered
		for (const entry of ordered) {
			const item = document.createElement('li')
			item.className = 'tsv-live-activity-line'
			if (entry.seq > lastActivitySeqRendered && entry.issuer !== state.you) {
				item.classList.add('tsv-live-activity-line-flash')
			}
			item.textContent = activityLine(entry, state.you)
			activityList.append(item)
			if (entry.seq > maxSeq) {
				maxSeq = entry.seq
			}
		}
		lastActivitySeqRendered = maxSeq
		activitySection.style.display = ordered.length === 0 ? 'none' : ''
	}

	/** Append a "New payment" button and make it the primary (the paths no-route/degenerate + any escape case). */
	function appendNewPayment(label: string): void {
		const btn = buttonEl(label)
		btn.className = 'tsv-live-newpay'
		btn.title = 'Clear this result and set up another payment.'
		btn.addEventListener('click', onNewPayment)
		stepArea.append(btn)
		liveHost.setPrimary(btn)
	}

	/** One found-plan row: letter · hops · capacity · voters. */
	function pathRow(plan: PlanSummary): HTMLButtonElement {
		const row = document.createElement('button')
		row.className = 'tsv-live-path'
		const cap = plan.capacity === undefined ? '—' : String(plan.capacity)
		row.textContent = `${routeLetter(plan.index)} · ${plan.hops} hop${plan.hops === 1 ? '' : 's'} · cap ${cap} · ${plan.voters.length} voter${plan.voters.length === 1 ? '' : 's'}`
		row.title = `Isolate path ${routeLetter(plan.index)} on the graph.`
		return row
	}

	/**
	 * Memoised whole-network oracle comparison for the Paths area's no-path note. The form fields are the source
	 * of truth for the search just run (they are not mutated after a search — the `pick` handler is guarded to
	 * `phase === 'ready'`), so reading them here still reflects that search. The key (payment fields) plus the
	 * network reference are exactly what `checkNoRoute` depends on, so a cache hit skips re-running Edmonds–Karp
	 * (O(V·E²)) on every `onChange`/`renderStepArea` — only a real change to the payment or network re-runs it.
	 */
	function ensureNoRouteComparison(network: Network): string | undefined {
		const { from, to } = readPicked()
		if (from === undefined || to === undefined) {
			return undefined
		}
		const amount = readNum(amountField.input, 1)
		const depth = readNum(depthField.input, 6)
		const key = `${from}|${to}|${amount}|${depth}`
		if (key !== noRouteComparisonKey || network !== noRouteComparisonNetwork) {
			noRouteComparisonKey = key
			noRouteComparisonNetwork = network
			// NOTE: Edmonds–Karp max-flow (inside checkNoRoute) runs here only on a payment/network change — never per frame.
			noRouteComparison = checkNoRoute({ network, from, to, amount, searchedDepth: depth }).text
		}
		return noRouteComparison
	}

	function renderPaths(state: ServiceSessionState): void {
		if (state.index === undefined) {
			stepArea.append(sectionLabel('Paths'), noteLine('Nothing to animate — this network produced no search events.'))
			appendNewPayment('Start over')
			return
		}
		if (!state.payment.found) {
			stepArea.append(sectionLabel('Paths'), noteLine('No path found. The search is depth-limited — try a larger depth, more capacity, or a different pair.'))
			if (state.network !== undefined) {
				const comparison = ensureNoRouteComparison(state.network)
				if (comparison !== undefined) {
					stepArea.append(noteLine(comparison))
				}
			}
			appendNewPayment('Start over')
			return
		}
		stepArea.append(sectionLabel(`${state.plans.length} path${state.plans.length === 1 ? '' : 's'} found`))
		const list = document.createElement('div')
		list.className = 'tsv-live-paths'
		for (const plan of state.plans) {
			const row = pathRow(plan)
			if (plan.index === selectedPlanIndex) {
				row.classList.add('tsv-live-path-selected')
			}
			row.addEventListener('click', () => selectPath(plan.index))
			list.append(row)
		}
		stepArea.append(list)
		// The Proceed button itself lives in the pinned action row (`updateUi` drives its label/enablement/primary).
	}

	/** The plain outcome line from the payment answer (which path, commit/void/pending + reason). */
	function outcomeText(p: PaymentAnswer): string {
		// A post-fault re-run can shrink the plan set below the chosen index, leaving the attempt unsettled with a
		// distinct `settleError` (state-query.ts) rather than silently settling a different route — surface it plainly.
		if (p.settleError !== undefined) {
			return 'Unsettled — the fault removed the chosen path. Start a New payment to pick another.'
		}
		const which = p.chosenPlanIndex !== undefined ? ` (path ${routeLetter(p.chosenPlanIndex)})` : ''
		switch (p.outcome) {
			case 'commit': {
				return `Committed${which}.`
			}
			case 'void': {
				// `p.reason` is a VoidReason CODE (state-query.ts), not a sentence — put it in plain words.
				return `Voided${which} — ${voidReasonSentence(p.reason)}.`
			}
			case 'pending': {
				return `Unsettled${which} — ${voidReasonSentence(p.reason)}.`
			}
			default: {
				return 'Settling…'
			}
		}
	}

	function renderOutcome(state: ServiceSessionState): void {
		const p = state.payment
		const line = outcomeText(p)
		stepArea.append(sectionLabel('Outcome'), noteLine(line))
		setStatus(line)
		const m = state.metrics
		if (m?.query !== undefined) {
			stepArea.append(costRow('paths found', String(m.query.plansFound)))
			if (m.query.timeToFirstPlanMs !== undefined) {
				stepArea.append(costRow('time to first path', `${Math.round(m.query.timeToFirstPlanMs)} ms`))
			}
			stepArea.append(costRow('search sub-requests', String(m.query.messages)))
			stepArea.append(costRow('entities touched', String(m.query.nodesTouched)))
		}
		if (m?.lift !== undefined) {
			if (m.lift.timeToSettleMs !== undefined) {
				stepArea.append(costRow('time to settle', `${Math.round(m.lift.timeToSettleMs)} ms`))
			}
			stepArea.append(costRow('consensus messages', String(m.lift.messages)))
			// "members settled", NOT a per-tally records breakdown: this is the route-member completion count
			// (`cooperatingCommitted` of `cooperatingMembers`); the live answer carries no per-tally settled/pending
			// figure, so the label names members to avoid reading it as tallies.
			stepArea.append(costRow('members settled', `${m.lift.cooperatingCommitted} of ${m.lift.cooperatingMembers}`))
			if (m.lift.creditHeldMs !== undefined) {
				stepArea.append(costRow('credit held', `${Math.round(m.lift.creditHeldMs)} ms`))
			}
		}
		if (state.faults.length > 0) {
			appendHarmByHop(state)
		}
		appendNewPayment('New payment')
	}

	/**
	 * The step-5 "Harm by distance" block, shown only on a settled **faulted** run (ux.md § Step 5). It measures
	 * the chosen route's members by hop distance from the injected fault(s) and marks the lift-containment
	 * pass/fail. Harm is **outcome-aware**: it counts members whose settled state diverged from the lift's overall
	 * outcome (0 on a clean commit *or* a clean void), **not** a raw completion gap (which is non-zero for every
	 * member on a perfectly correct void — the false-alarm this block used to raise). It is **not** a per-entity
	 * value lost (the live answer carries none). Kept out of the no-fault path entirely.
	 */
	function appendHarmByHop(state: ServiceSessionState): void {
		const lift = state.metrics?.lift
		if (lift === undefined || state.network === undefined) {
			return // no settlement metrics (e.g. a fault removed the chosen path) ⇒ nothing to measure
		}
		const routeMembers = faultedRouteMembers(state)
		const faultSeeds = faultSeedsOf(state)
		if (routeMembers.length === 0 || faultSeeds.length === 0) {
			return // cannot place the route or the fault on the graph ⇒ do not fabricate a harm figure
		}
		// NOTE: hopsFromSources BFS runs once here, on the settled faulted path only — never per frame — so the
		// cost is fine even on the 2,000-entity sample (the step-2 oracle max-flow has the same once-per-end property).
		// The helper owns the outcome-aware harm decision; we just forward the settled lift's raw facts.
		const harm = harmByHop({
			network: state.network,
			faultSeeds,
			routeMembers,
			outcome: lift.outcome,
			cooperatingCommitted: lift.cooperatingCommitted,
			cooperatingMembers: lift.cooperatingMembers,
		})
		stepArea.append(sectionLabel('Harm by distance'))
		stepArea.append(noteLine('Route members by hops from the fault — showing how close to the fault the chosen route ran. Not a per-entity value lost.'))
		stepArea.append(costRow('at the fault (hop 0)', String(harm.buckets.hop0)))
		stepArea.append(costRow('direct partners (hop 1)', String(harm.buckets.hop1)))
		stepArea.append(costRow('two or more hops (hop 2+)', String(harm.buckets.hop2plus)))
		appendContainmentVerdict(lift.outcome, harm)
	}

	/**
	 * The outcome-aware containment verdict line(s) under the hop buckets. A clean void or pending reads as a
	 * success (the abort / hold is the correct behaviour, nobody harmed); the ✗ appears only on a genuinely torn
	 * outcome — a member whose settled state diverged from the lift's overall outcome beyond the fault's direct
	 * reach. `harm.harmed` is 0 under correct behaviour for all three outcomes (see {@link harmByHop}).
	 */
	// NOTE: this outcome→copy selection is browser-only (jest never renders it), so a wrong line is a silent lie
	// the way the pre-fix void branch was. If this grows a fourth case or the gating gets subtler, lift the pure
	// decision (outcome + harm → which lines) into core/outcome-detail.ts where it can be unit-tested.
	function appendContainmentVerdict(outcome: HarmByHopInput['outcome'], harm: HarmByHop): void {
		switch (outcome) {
			case 'void': {
				// A clean void is an abort, not harm: every hold is released and no ledger moved. A TORN void (any
				// member committed despite the overall void — broken atomicity) DID move a ledger, so the "no ledger
				// moved" line would be a lie there whether or not the tear stayed within the fault's direct reach.
				// Gate the success line on `harmed === 0` (no member committed at all), NOT on `contained` (no member
				// committed BEYOND hop 1) — a byzantine torn void lands its committed member at hop ≤ 1 (principle 5),
				// so it is `contained` yet still moved a ledger. On a torn void report the divergence + containment
				// honestly, mirroring the commit branch.
				if (harm.harmed === 0) {
					stepArea.append(noteLine('✓ Aborted — every hold released; no ledger moved.'))
				} else {
					stepArea.append(costRow('committed despite the void', String(harm.harmed)))
					stepArea.append(noteLine(`${harm.contained ? '✓' : '✗'} no divergence beyond the fault's direct partners (hop 2+)`))
				}
				break
			}
			case 'pending': {
				// Unsettled: a tally stays pending only when both of its partners are absent, and only those two are
				// affected — both within hop ≤ 1 of the cut by construction, so containment holds trivially.
				stepArea.append(noteLine('✓ Unsettled — credit held at the cut; only the cut tally\'s partners are affected (hop ≤ 1).'))
				break
			}
			default: {
				// commit: the "members settled N of M" row above carries the completion count; here the harm figure
				// is the diverged (un-committed) members. 0 on a clean commit ⇒ ✓.
				stepArea.append(costRow('diverged members', String(harm.harmed)))
				stepArea.append(noteLine(`${harm.contained ? '✓' : '✗'} no divergence beyond the fault's direct partners (hop 2+)`))
				break
			}
		}
	}

	// ── Save ▸ Output / Save ▸ Network (client-reconstructed from the accumulated run) ──

	/**
	 * Download the current run's recorded trace (Save ▸ Output). Reads `session.state()` at CLICK time — not a
	 * captured frame — so it always saves the live run as it stands (a re-generate / fresh search / fault re-run is
	 * picked up for free). The guard mirrors {@link updateSaveables}'s enablement: a run with no index/network yet is
	 * not offered, so this closure is only reachable once there is something to save.
	 */
	function saveableOutput(): void {
		const s = session?.state()
		if (s?.index === undefined || s.serializedNetwork === undefined) {
			return
		}
		downloadNdjson('tallysim-run.ndjson', reconstructTraceText(s.index, s.serializedNetwork))
	}

	/** Download the current drawn network as a one-line `network` NDJSON (Save ▸ Network); reads state at click time. */
	function saveableNetwork(): void {
		const s = session?.state()
		if (s?.serializedNetwork === undefined) {
			return
		}
		downloadNdjson('tallysim-network.ndjson', reconstructNetworkText(s.serializedNetwork))
	}

	/**
	 * Drive the top-bar Save enablement off the derived state, every frame: Save ▸ Network iff a network is drawn
	 * (`serializedNetwork` set), Save ▸ Output iff a run produced ≥ 1 event (an index with events — a degenerate
	 * zero-event run has no index, so Output stays disabled). Only reached when `buildActive` (via `onChange` /
	 * `handleSnapshot`), so a loaded trace's own Save ▸ Output (set by the shell after `invalidate()` cleared these)
	 * is never clobbered.
	 */
	function updateSaveables(state: ServiceSessionState): void {
		liveHost.setSaveableNetwork(state.serializedNetwork !== undefined ? saveableNetwork : undefined)
		const hasRun = state.index !== undefined && state.index.allEvents().length > 0
		liveHost.setSaveableOutput(hasRun ? saveableOutput : undefined)
	}

	// ── UI state (buttons / primary / connection-driven disable) ──

	function refreshUi(): void {
		const s = session?.state()
		if (s !== undefined) {
			updateUi(s)
		}
	}

	function updateUi(state: ServiceSessionState): void {
		const connected = state.connection === 'connected'
		const { from, to } = readPicked()
		const picksOk = from !== undefined && to !== undefined
		generateButton.disabled = !connected || phase === 'generating' || phase === 'searching' || phase === 'settling'
		generateButton.title = !connected ? SERVICE_DOWN_HINT : phase === 'generating' ? 'Generating the network…' : 'Generate a network to run a payment on.'
		searchButton.disabled = !connected || phase !== 'ready' || !picksOk
		searchButton.title = !connected
			? SERVICE_DOWN_HINT
			: phase === 'idle' || phase === 'generating'
				? 'Generate a network first.'
				: phase !== 'ready'
					? 'Finish or clear the current payment first (New payment).'
					: !picksOk
						? 'Pick a payer and a recipient (click two entities).'
						: from === to
							? 'Search for a self-payment loop.'
							: 'Search for payment paths.'
		const pathsFound = phase === 'paths' && state.payment.found && state.plans.length > 0
		proceedButton.style.display = pathsFound ? '' : 'none'
		if (pathsFound) {
			proceedButton.textContent = selectedPlanIndex === undefined ? 'Proceed' : `Proceed with ${routeLetter(selectedPlanIndex)}`
			proceedButton.disabled = selectedPlanIndex === undefined || !connected
			proceedButton.title = !connected
				? SERVICE_DOWN_HINT
				: selectedPlanIndex === undefined
					? 'Select a path to settle.'
					: `Settle path ${routeLetter(selectedPlanIndex)}.`
		}
		// Cancel abandons the current attempt and returns to step 1 (same reset `onNewPayment` does) — there is
		// nothing to cancel before a search starts, and once settled/no-path the step area's own button covers it.
		// NOTE: Cancel is enabled mid-flight (`searching`/`settling`) too, so a user can bail a hung/service-down
		// attempt. A mid-flight cancel returns the panel to `ready` while the dispatched payment may still be active
		// server-side; the next Search then issues a fresh `startPayment` over it — the same re-start the existing
		// "New payment → Search again" flow already relies on. If the service ever rejects a re-start over an
		// unfinished payment, gate Cancel on `paths`/`done` or add an explicit abort command.
		cancelButton.disabled = phase === 'idle' || phase === 'generating' || phase === 'ready'
		cancelButton.title = cancelButton.disabled ? 'Nothing to cancel yet.' : 'Cancel this payment attempt and return to step 1.'
		errorEl.textContent = state.stepError ?? ''
		// One primary for the form phases and Proceed; `renderStepArea` owns the primary for a no-path `paths` or `done`
		// outcome (its own "Start over" / "New payment" button).
		if (phase === 'idle' || phase === 'generating') {
			liveHost.setPrimary(generateButton)
		} else if (phase === 'ready' || phase === 'searching') {
			liveHost.setPrimary(searchButton)
		} else if (pathsFound) {
			liveHost.setPrimary(proceedButton)
		}
	}

	// ── Invalidation ──

	/** A structural-field change (generator/entities/seed/capacity/params): the drawn network no longer matches — re-Generate. */
	function invalidateGenerated(): void {
		if (phase === 'idle' || phase === 'generating') {
			return
		}
		liveHost.isolateRoute(undefined)
		clearStepArea()
		selectedPlanIndex = undefined
		phase = 'idle'
		setStatus('Network params changed — Generate again.')
		refreshUi()
	}

	/** A payment-field change after a search started: clear the attempt + isolate and fall back to `ready`. */
	function invalidateAttempt(): void {
		if (phase === 'searching' || phase === 'paths' || phase === 'settling' || phase === 'done') {
			liveHost.isolateRoute(undefined)
			clearStepArea()
			selectedPlanIndex = undefined
			phase = 'ready'
		}
	}

	/** The shell replaced the drawn view (a file/sample load): stop driving + clear our saveables. */
	function invalidate(): void {
		buildActive = false
		view = undefined
		liveHost.setSaveableOutput(undefined)
		liveHost.setSaveableNetwork(undefined)
		clearStepArea()
		selectedPlanIndex = undefined
		resetFollow() // the drawn view is gone — stop following; a re-reveal derives fresh state.
		pendingRebuild = undefined // a file/sample load over the build view cancels any deferred rebuild.
		phase = 'idle'
	}

	/** Lazily open the service socket + session, and make the build view the active one (the shell calls this). */
	function connect(): void {
		ensureSession()
		buildActive = true
		phase = 'idle'
		selectedPlanIndex = undefined
		resetFollow() // a fresh reveal: a snapshot (or the first frame) derives the follow state anew.
		clearStepArea()
		if (session !== undefined) {
			const s = session.state()
			seenActivity = s.activity.length
			renderActivity(s)
			renderFaults(s)
		}
		runDoneSearch = false
		runDoneSettle = false
		client?.connect()
		const st = client?.state ?? 'disconnected'
		liveHost.setConnection(st, connectionHint(st))
		setStatus(st === 'connected' ? 'Pick a size, then Generate.' : 'Connecting to the simulation service…')
		refreshUi()
	}

	/**
	 * Pre-fill the first recorded query's payer/recipient/amount/depth into the source-of-truth number inputs and
	 * reflect the picks; the user is left at step 1 to press Search. Called early (even while connecting) so the
	 * intended payment is visible straight away; `reflectPicks` re-applies it onto the graph once it draws.
	 */
	function prefillFirstQuery(setup: RecordedSetup): void {
		const q = setup.queries[0]
		if (q === undefined) {
			return
		}
		fromInput.value = String(q.from)
		toInput.value = String(q.to)
		amountField.input.value = String(q.amount)
		depthField.input.value = String(q.depth)
		// Reflect the recorded participant kind onto the Entity-model selector so the user sees (and can change) what a
		// Run-it-live rebuild will use; an older trace without one defaults to Real.
		entitySelect.value = entityKindOf(setup.scenario.entity) ?? 'real'
		reflectPicks()
	}

	/**
	 * Dispatch the world rebuild ({@link rebuildCommand}: `generate` for a bare generator recipe, else `load` the
	 * re-serialised network bytes). Reaction A then draws the network and reaches `ready`, exactly as a hand-driven
	 * Generate does.
	 */
	function startRebuild(setup: RecordedSetup): void {
		if (session === undefined) {
			return
		}
		phase = 'generating'
		selectedPlanIndex = undefined
		liveHost.isolateRoute(undefined)
		clearError()
		clearStepArea()
		setStatus('Rebuilding the recorded world…')
		// Rebuild on the recorded participant kind (the header stamps it) so a Fast-recorded run re-runs fast; an older
		// trace without one falls back to the service default. Pass the recorded scenario as the build source so the
		// rebuild re-applies the trace's conditions/conditionsSeed/budget (a conditioned sample Run-it-live re-spreads
		// and re-renders its sleeping/late nodes); a trace with none carries none, byte-identical to before.
		session.dispatch(rebuildCommand(setup.scenario.network, setup.serializedNetwork, entityKindOf(setup.scenario.entity), setup.scenario))
		refreshUi()
	}

	/**
	 * Rebuild a loaded recorded run as a live one (the shell calls this right after {@link connect}). The rebuild
	 * dispatch must wait for the attach snapshot (see {@link pendingRebuild}): while the socket is still connecting a
	 * `generate`/`load` would drop, and the fresh-world snapshot reset would stomp its phase. So defer unless the
	 * socket is already open (a prior build left it connected — no new snapshot will arrive to clobber the dispatch).
	 */
	function runItLive(setup: RecordedSetup): void {
		if (session === undefined) {
			return
		}
		buildActive = true // connect() set it, but onChange/handleSnapshot are gated on it — be explicit.
		prefillFirstQuery(setup)
		if ((client?.state ?? 'disconnected') === 'connected') {
			pendingRebuild = undefined
			startRebuild(setup)
		} else {
			pendingRebuild = setup
			setStatus('Connecting to the simulation service…')
		}
		refreshUi()
	}

	// ── Wiring ──
	genSelect.addEventListener('change', () => {
		rebuildGenParams()
		invalidateGenerated()
	})
	entityCountField.input.addEventListener('input', invalidateGenerated)
	seedField.input.addEventListener('input', invalidateGenerated)
	capSelect.addEventListener('change', () => {
		rebuildCapParams()
		invalidateGenerated()
	})
	// The participant kind is fixed at generate/load, so switching it invalidates the drawn network — re-Generate.
	entitySelect.addEventListener('change', invalidateGenerated)
	// Conditions + budget are setup-time state (the World stores them in `setup()`), so a change requires a re-Generate
	// before Search — mirror the generator/capacity param inputs.
	for (const input of [
		latencyField.input,
		dropFractionField.input,
		sleepingFractionField.input,
		lateFractionField.input,
		lateLatencyField.input,
		conditionsSeedField.input,
		initialBudgetField.input,
		perHopBudgetField.input,
	]) {
		input.addEventListener('input', invalidateGenerated)
	}
	amountField.input.addEventListener('input', syncPicked)
	depthField.input.addEventListener('input', syncPicked)
	fromInput.addEventListener('input', syncPicked)
	toInput.addEventListener('input', syncPicked)
	generateButton.addEventListener('click', onGenerate)
	searchButton.addEventListener('click', onSearch)
	proceedButton.addEventListener('click', onProceed)
	cancelButton.addEventListener('click', onNewPayment)

	// ── Init ──
	rebuildGenParams()
	rebuildCapParams()
	reflectPicks()

	return {
		connect,
		runItLive,
		invalidate,
		destroy(): void {
			client?.close()
			client = undefined
			session = undefined
			host.textContent = ''
		},
	}
}
