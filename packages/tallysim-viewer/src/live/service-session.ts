/**
 * The **live-service adapter** — the pure, jest-tested half of the viewer's live path. It consumes the frame
 * events a {@link import('./service-client.js').ServiceClient} produces (a one-shot `snapshot`, then an ordered
 * stream of `applied` command results) and produces exactly the pipeline the replay tier already mounts: a
 * {@link Network}, a {@link TraceIndexBuilder} fed the streamed `TraceEvent`s, a {@link Deanonymiser}, compiled
 * {@link CompiledConditions}, and a {@link ReplayRouteSource} for found-path isolate-on-select. It owns **no**
 * `WebSocket` and **no** DOM — the frame stream and the `send(command)` sink are injected — so 8.43 can drive the
 * DOM against a stable derived-state object without re-touching frames.
 *
 * ── Lazy header/index minting (the sessionCode gap) ──────────────────────────────────────────────────────────
 * The service protocol carries the trace's `sessionCode` on **no** metadata frame — not on `snapshot`, not on the
 * `discovered`/`plans`/`payment` payloads — it appears only on a {@link TraceEvent} inside a `step`/`run`
 * `cursor.crossed[]`. So the header + index are built **lazily** on the first event-bearing `applied` frame,
 * reading `crossed[0].sessionCode`. The nonces in `plans[].path` are `makeNonce(sessionCode, linkId)`, so the
 * de-anonymiser (and hence route reconstruction) also key off that same code. A **degenerate zero-event run**
 * (`from === to`, `< 2` entities, an edge-less net) emits no events, so its sessionCode is unknowable over this
 * protocol and the index/deanon stay `undefined` — 8.43 then shows the disabled replay panel. This is the one
 * genuine gap versus the retired in-browser worker (which learned the code from its `done` message).
 *
 * ── Following the world, whoever drives it ───────────────────────────────────────────────────────────────────
 * Agent, CLI and viewer may drive the SAME world (tallysim spec § Control / ux.md § live runs), so this adapter
 * follows EVERY applied frame, not only the viewer's own: a generate/load from any issuer re-queries the network
 * and resets the attempt to the fresh-world shape; a proceed from any issuer re-queries the authoritative payment
 * answer; and any issuer's successful inject/remove resets the run-derived index (the server re-runs the attempt,
 * a fresh trace) so a following `run` rebuilds a clean index rather than `addAll`-ing fresh events onto stale ones.
 *
 * ── Provenance: viewer-dispatched, or recovered by query for foreign commands ────────────────────────────────
 * A `generate` `applied` carries only `setup` counts; `startPayment` carries `{}`; `injectFault` carries only a
 * `faultId` — none of the recipe/target/params survives the round-trip. For the VIEWER's own commands,
 * {@link ServiceSession.dispatch} records what it needs **before** `send` (the generate recipe → the header
 * scenario; the startPayment params → the query entry + route from/to; a pending injectFault target/kind/fromTime
 * to pair with the returned id). For a FOREIGN `startPayment` the viewer has no dispatch record, so it issues
 * `query payment` and folds the answer's `from/to/amount/depth` (newly carried — see `state-query.ts`'s
 * `PaymentAnswer`) into `queryParams`, exactly the way it recovers the network via `query network`. Two kinds of
 * provenance stay un-recoverable and so carry their own fallbacks: a foreign `generate`'s generator recipe is on
 * no frame/query, so the header scenario falls back to the materialised network ({@link headerNetworkSource}); and
 * the injectFault FIFO holds only viewer entries, so a foreign fault row appears only on the next snapshot.
 *
 * ── Conditions / latency (captured from the build command) ───────────────────────────────────────────────────
 * Conditions now ride the `generate`/`load` command (the shared `BuildConditions` fragment). For THIS client's own
 * build, {@link ServiceSession.dispatch} captures the `conditions`/`conditionsSeed`/`budget` before `send` (they are
 * on no `applied` frame), so {@link buildHeader} records them and {@link ensureIndex} compiles THAT set — the replay
 * then animates the real spread and renders the sleeping/late nodes the run used. A FOREIGN (agent/cli) build carries
 * conditions on the wire but leaves no dispatch record here, so the adapter falls back to the empty/ideal set: the
 * latency-driven spread still animates (it lives in the event times the server streams), but a foreign run's
 * sleeping/late rendering may be absent — the same un-recoverable-provenance class as the generator recipe. Never
 * fake conditions client-side.
 */

import {
	buildTraceHeader,
	compileConditions,
	networkFromSerialized,
	serializeTraceLine,
	type CompiledConditions,
	type ConditionsSpec,
	type Command,
	type Issuer,
	type MetricsAnswer,
	type Network,
	type NetworkSource,
	type PaymentAnswer,
	type PlanSummary,
	type SerializedNetwork,
	type SimScenario,
	type SnapshotFault,
	type TraceHeader,
	type TraceQueryEntry,
	type WorkloadSpec,
	type WorldSnapshot,
} from 'tallysim'
import type { TraceEvent } from 'tallynet'
import { createDeanonymiser, type Deanonymiser } from '../core/deanonymise.js'
import { createTraceIndex, type TraceIndex, type TraceIndexBuilder } from '../core/trace-index.js'
import type { RouteInput } from '../replay/routes.js'
import type { ReplayRouteSource } from '../replay/controls.js'
import type { AppliedResult, ConnectionState } from './service-client.js'

/**
 * The viewer's bundled provenance versions, stamped into the trace header. Provenance only — `parseTrace`
 * validates the trace-format envelope, never these — so they record which viewer build produced the run. They
 * match the header shape a `tallysim trace` of the same seeds writes. Keep in step with the bundled
 * `tallysim`/`tallynet` versions if exact provenance is wanted.
 */
export const VIEWER_VERSIONS = { tallysimVersion: '0.1.0', tallynetVersion: '0.1.0' }

/** The run seed the live path always uses (the developer's seed lives in the network source). */
export const DEFAULT_RUN_SEED = 0

/** One issuer-tagged activity entry: the command-log line the event-log issuer lines render (own label → "you"). */
export interface ServiceActivity {
	seq: number
	issuer: Issuer
	cmd: Command['cmd']
}

/**
 * The issuer label a command line shows, **relative to this client's own label** (`myIssuer`, the `you` the attach
 * snapshot carried): a command whose issuer equals `myIssuer` reads as "you"; everyone else — an agent, the cli,
 * or **another** browser viewer (`viewer 2`, …) — keeps its own label verbatim. `myIssuer` is `undefined` only
 * before the first snapshot (never in practice — the server sends the snapshot before any applied frame), in which
 * case nothing matches and every label renders verbatim.
 */
export function issuerLabel(issuer: Issuer, myIssuer: Issuer | undefined): string {
	return issuer === myIssuer ? 'you' : issuer
}

/**
 * A readable, screen-word phrase for a command kind — ux.md's plain words (never the protocol's node / edge /
 * query / session vocabulary). A {@link ServiceActivity} entry carries only the command KIND (no params), so a
 * line names the action, not its ids ("search for paths", not "search 4 → 27").
 *
 * NOTE: `activity` entries carry only the command KIND, so a fault reads "inject fault", never "agent: entity 12
 * offline" (ux.md's example). To get the ids/fault detail, carry from/to + the fault target/kind into
 * {@link ServiceActivity} and widen `commandLabel` — natural to fold into 8.44 (live faults), where the fault
 * detail first has real data. Until then, the action name is the honest label.
 */
export function commandLabel(cmd: Command['cmd']): string {
	switch (cmd) {
		case 'generate':
			return 'generate network'
		case 'load':
			return 'load network'
		case 'startPayment':
			return 'start payment'
		case 'discover':
			return 'search for paths'
		case 'listPlans':
			return 'list paths'
		case 'proceed':
			return 'settle'
		case 'step':
			return 'step'
		case 'run':
			return 'run'
		case 'query':
			return 'query state'
		case 'save':
			return 'save'
		case 'injectFault':
			return 'inject fault'
		case 'removeFault':
			return 'remove fault'
	}
}

/**
 * One issuer-tagged command-log line: `"<issuer>: <command>"`, e.g. `"you: generate network"` (seq-ordered).
 * `myIssuer` is this client's own label (the snapshot's `you`), so its own commands read as "you" and every other
 * viewer's keep their label.
 */
export function activityLine(entry: ServiceActivity, myIssuer: Issuer | undefined): string {
	return `${issuerLabel(entry.issuer, myIssuer)}: ${commandLabel(entry.cmd)}`
}

/** The derived, UI-ready state 8.43 renders without re-touching frames. Rebuilt on every frame event. */
export interface ServiceSessionState {
	/** The transport's connection state (the top-bar indicator). */
	connection: ConnectionState
	/**
	 * This client's own issuer label — the `you` the attach snapshot carried (`'viewer'` for the first browser,
	 * `'viewer 2'`, … for later ones). A command whose issuer equals this is the viewer's own; everything else is
	 * foreign (an agent/cli, or another browser). `undefined` only before the first snapshot. Drives `activityLine`
	 * (own → "you") and the panel's own-vs-foreign logic (`drainActivity`, the foreign-line flash).
	 */
	you?: Issuer
	/** The installed network (decoded), or `undefined` before any `generate`/`load`/network-bearing snapshot. */
	network?: Network
	/** The installed network's serialised bytes (the Save ▸ Network source, 8.45), or `undefined`. */
	serializedNetwork?: SerializedNetwork
	/** `true` after a `generate`/`load` whose `query { what: 'network' }` has not yet answered — do not draw yet. */
	awaitingNetwork: boolean
	/** The run's session code, once recovered from the first event-bearing `applied` frame. */
	sessionCode?: string
	/** The streamed-trace index (built lazily on the first event), or `undefined` for a zero-event run. */
	index?: TraceIndexBuilder
	/** The de-anonymiser over {@link network} (built with the index), or `undefined`. */
	deanon?: Deanonymiser
	/** The compiled conditions for `mountReplay` (service generate ⇒ the empty/ideal set), or `undefined`. */
	conditions?: CompiledConditions
	/** The found-path route source — `routesForSession(code)` yields the live replacement for `plansToRoutes`. */
	routeSource: ReplayRouteSource
	/** The latest payment answer (found / chosen / outcome / reason). */
	payment: PaymentAnswer
	/** The latest `query { what: 'metrics' }` answer (the step-5 cost figures), or `undefined` before one is asked. */
	metrics?: MetricsAnswer
	/** The found plans, from the latest `listPlans`. */
	plans: PlanSummary[]
	/** The active faults (from the snapshot + viewer `injectFault`/`removeFault` applieds). */
	faults: SnapshotFault[]
	/** One entry per applied command, issuer-tagged, for the event-log issuer lines. */
	activity: ServiceActivity[]
	/** The last schema-valid-but-doomed command's error (proceed-before-discover, a bad route), or `undefined`. */
	stepError?: string
	/**
	 * The last **refused** viewer fault change's reason — a bad-actor fault (`refuse`/`vote-void`/`non-relay`)
	 * injected while the Fast participant is active, which the capability gate refuses. Kept **separate** from
	 * {@link stepError} on purpose: `redriveAfterFaultChange`'s synchronous follow-up dispatches clear `stepError`,
	 * so a refusal routed through it would flicker. This field is set only by a `!ok` viewer `injectFault`/
	 * `removeFault`, and cleared on a *successful* viewer fault change, a new `startPayment`, and a fresh snapshot —
	 * so the Faults row can show it steadily until the user fixes the choice. `undefined` when the last fault
	 * change was accepted (or none has been attempted).
	 */
	faultError?: string
}

/** {@link createServiceSession} injection points: the command sink and an optional derived-state change hook. */
export interface ServiceSessionOptions {
	/** Forward one command to the service (the `ServiceClient.send` in the app; a fake sink in tests). */
	send(command: Command): void
	/** Fired whenever the derived state changes — 8.43 re-renders off it. */
	onChange?(state: ServiceSessionState): void
}

/** The adapter surface: frame intake, the dispatch driver, and the derived-state reader. */
export interface ServiceSession {
	/**
	 * Intake the one-shot attach snapshot (or a reconnect's fresh snapshot ⇒ a full reset of derived state). `you`
	 * is this connection's own issuer label, carried on the snapshot frame — stored as {@link ServiceSessionState.you}
	 * so the session can tell its own commands from every other client's. A reconnect assigns a (possibly new) label.
	 */
	receiveSnapshot(snapshot: WorldSnapshot, you: Issuer): void
	/** Intake one `applied` command result (in `seq` order; any issuer's). */
	receiveApplied(result: AppliedResult): void
	/** Intake a server/transport error (surfaced as the step error; never thrown). */
	receiveError(error: string): void
	/** Report a transport connection-state transition (for the indicator + mid-run-disconnect tolerance). */
	setConnection(state: ConnectionState): void
	/** Drive one command: record its provenance (generate/load/startPayment/injectFault/removeFault), then `send`. */
	dispatch(command: Command): void
	/** The current derived state (a fresh snapshot each call). */
	state(): ServiceSessionState
}

/** The nominal single-query payment workload the header embeds (see `build-scenario.ts` on why it is nominal). */
function nominalWorkload(amount: number, depth: number): WorkloadSpec {
	return { kind: 'payment', queries: 1, amount: { dist: 'constant', params: { value: amount } }, depth, seed: 0 }
}

/**
 * Reconstruct a byte-compatible NDJSON trace (header + network snapshot + events) from an accumulated live run —
 * the Save ▸ Output source. The ws `applied` frame for a `save` strips the trace bytes to presence booleans, so
 * the browser cannot fetch the trace back; it rebuilds it from what the adapter already holds (the lazily-minted
 * {@link TraceIndex} and the authoritative {@link SerializedNetwork} bytes). The lines match the CLI's writer:
 * {@link TraceHeader}, then one `network` line (the kept snapshot **verbatim** — authoritative server bytes that
 * round-trip exactly, incl. the `Infinity ↔ null` encoding), then one `event` line per recorded event in time
 * order. Each line (the last too) ends with `\n`, as the CLI writes. Pure: no DOM, unit-testable.
 */
export function reconstructTraceText(index: TraceIndex, serializedNetwork: SerializedNetwork): string {
	const lines = [
		serializeTraceLine(index.header),
		serializeTraceLine({ kind: 'network', network: serializedNetwork }),
		...index.allEvents().map((event) => serializeTraceLine({ kind: 'event', event })),
	]
	return lines.map((line) => `${line}\n`).join('')
}

/** Reconstruct the one-line `network` NDJSON (Save ▸ Network) from the held snapshot bytes, verbatim. Pure. */
export function reconstructNetworkText(serializedNetwork: SerializedNetwork): string {
	return `${serializeTraceLine({ kind: 'network', network: serializedNetwork })}\n`
}

/**
 * Build a {@link ServiceSession}. The adapter holds the current network, mints the trace header + index lazily on
 * the first streamed event, builds the de-anonymiser + route source off the recovered session code, and exposes a
 * single derived-state object. Reset-all-derived-state happens on a new snapshot (reconnect) and on a new
 * `startPayment`/`generate` attempt (one run at a time — a fresh attempt resets the index/routes).
 */
export function createServiceSession(options: ServiceSessionOptions): ServiceSession {
	// ── Connection + network ──
	let connection: ConnectionState = 'disconnected'
	/** This client's own issuer label (the snapshot's `you`): its own commands match it; everyone else is foreign. */
	let myIssuer: Issuer | undefined
	let network: Network | undefined
	let serializedNetwork: SerializedNetwork | undefined
	let awaitingNetwork = false

	// ── Run-derived (reset per attempt / per snapshot) ──
	let sessionCode: string | undefined
	let index: TraceIndexBuilder | undefined
	let deanon: Deanonymiser | undefined
	let conditions: CompiledConditions | undefined
	let plans: PlanSummary[] = []
	let routeInputs: RouteInput[] = []
	let payment: PaymentAnswer = { what: 'payment', active: false, found: false }
	let metrics: MetricsAnswer | undefined
	let faults: SnapshotFault[] = []
	let activity: ServiceActivity[] = []
	let stepError: string | undefined
	let faultError: string | undefined

	// ── Provenance captured at dispatch (never recoverable from applied frames) ──
	/** The `generate` recipe → the header scenario's `NetworkSource`. `undefined` after a `load` (use materialized). */
	let generateSource: NetworkSource | undefined
	/**
	 * The conditions the active setup installed — captured from THIS client's own `generate`/`load` command (they are
	 * on no `applied` frame, which strips a build to `setup` counts). They drive two things: `ensureIndex` compiles
	 * THIS set so the replay renders the sleeping/late nodes the run actually used, and `buildHeader` records it so a
	 * Save ▸ Output of a conditioned live run carries the same conditions a recorded `tallysim trace` would. A FOREIGN
	 * (agent/cli) generate/load carries conditions on the wire but leaves no dispatch record here, so these stay
	 * `undefined` ⇒ the empty/ideal set — the same un-recoverable-provenance fallback as {@link headerNetworkSource}.
	 */
	let capturedConditions: ConditionsSpec | undefined
	let capturedConditionsSeed: number | undefined
	let capturedBudget: SimScenario['budget']
	/** The `startPayment` params → the header query entry + the route from/to. */
	let queryParams: { from: number; to: number; amount: number; depth: number } | undefined
	/** Pending viewer `injectFault` provenance, paired FIFO with the returned `faultId`s. */
	const pendingInjects: { target: SnapshotFault['target']; kind: SnapshotFault['kind']; fromTime: number }[] = []
	/** Pending viewer `removeFault` ids, popped FIFO on the matching `applied`. */
	const pendingRemovals: string[] = []

	/** The route source: the exact seam `controls.ts` uses — routes only for the recovered session code. */
	const routeSource: ReplayRouteSource = {
		routesForSession: (code: string): readonly RouteInput[] | undefined =>
			sessionCode !== undefined && code === sessionCode ? routeInputs : undefined,
	}

	function notify(): void {
		options.onChange?.(snapshotState())
	}

	function snapshotState(): ServiceSessionState {
		return {
			connection,
			you: myIssuer,
			network,
			serializedNetwork,
			awaitingNetwork,
			sessionCode,
			index,
			deanon,
			conditions,
			routeSource,
			payment,
			metrics,
			plans,
			faults,
			activity,
			stepError,
			faultError,
		}
	}

	/**
	 * Reset every run-derived field (a new attempt, a post-fault re-run, or a fresh snapshot). Does NOT touch the
	 * network, the accumulated fault set, or the active payment, and — crucially — does NOT clear the provenance FIFOs:
	 * a post-fault re-run (injectFault/removeFault applied) calls this to rebuild the index, and must keep a still-queued
	 * inject/remove's provenance alive. Only a reconnect (receiveSnapshot) genuinely abandons in-flight commands.
	 */
	function resetAttempt(): void {
		sessionCode = undefined
		index = undefined
		deanon = undefined
		conditions = undefined
		plans = []
		routeInputs = []
		metrics = undefined
		stepError = undefined
	}

	/** The header scenario's network source: the captured `generate` recipe, else the materialised network (`load`). */
	function headerNetworkSource(): NetworkSource {
		if (generateSource !== undefined) {
			return generateSource
		}
		// NOTE: a `load`ed/attached world — AND a FOREIGN (agent/cli) `generate`, whose recipe is on no frame/query —
		// has no generator recipe here, so the header embeds the materialised network; unlimited (Infinity) credit
		// limits serialise lossily to null in this header copy — harmless, as the index's own network (decoded from the
		// authoritative snapshot/query bytes) is what replay reads. So a foreign-driven generate's `scenario.network`
		// is the materialised net where a viewer-driven one would carry the recipe — the one derived-state field that
		// legitimately differs between viewer- and foreign-driven runs. `load`/foreign-generate provenance is deferred:
		// if a consumer ever rebuilds a net from the header scenario, carry the generate recipe through the frame.
		return { materialized: network as Network }
	}

	/** Build the trace header for a recovered session code from the captured generate/startPayment provenance. */
	function buildHeader(code: string): TraceHeader {
		const q = queryParams ?? { from: 0, to: 0, amount: 0, depth: 0 }
		const queryEntry: TraceQueryEntry = { sessionCode: code, from: q.from, to: q.to, amount: q.amount, depth: q.depth }
		// Conditions now ride the `generate`/`load` command: a viewer-driven run stamps the CAPTURED conditions/seed/budget
		// into the header (so a Save ▸ Output records them, exactly as a recorded `tallysim trace` would), while a foreign
		// generate/load — whose conditions we never saw — carries none (the same un-recoverable-provenance class as the
		// materialised-network fallback in `headerNetworkSource`). Each field is added only when present, so an
		// unconditioned run's header stays byte-identical to before this field existed.
		const scenario: SimScenario = { network: headerNetworkSource(), workload: nominalWorkload(q.amount, q.depth) }
		if (capturedConditions !== undefined) {
			scenario.conditions = capturedConditions
		}
		if (capturedConditionsSeed !== undefined) {
			scenario.conditionsSeed = capturedConditionsSeed
		}
		if (capturedBudget !== undefined) {
			scenario.budget = capturedBudget
		}
		const lifts = payment.lift !== undefined && payment.lift.sessionCode === code ? [payment.lift] : undefined
		return buildTraceHeader({ ...VIEWER_VERSIONS, scenario, runSeed: DEFAULT_RUN_SEED, queries: [queryEntry], lifts })
	}

	/** Rebuild the found-route inputs from the latest plans + the startPayment from/to (needs both, order-independent). */
	function refreshRouteInputs(): void {
		if (queryParams === undefined) {
			routeInputs = []
			return
		}
		const { from, to } = queryParams
		routeInputs = plans.map((plan) => ({ from, to, linkNonces: plan.path, terms: plan.terms }))
	}

	/**
	 * Ensure the index/deanon/conditions exist, building them on the first event-bearing frame from the recovered
	 * `sessionCode`. A no-network state (should not happen — the network is queried before any run) leaves them
	 * unbuilt rather than throwing.
	 */
	function ensureIndex(code: string): void {
		if (index !== undefined || network === undefined) {
			return
		}
		sessionCode = code
		index = createTraceIndex(buildHeader(code), network)
		deanon = createDeanonymiser(network)
		// Compile the CAPTURED conditions (a viewer generate/load carries them; see `captureConditions`) so `mountReplay`
		// renders the sleeping/late nodes (`.sleeping`/`.late`) the run actually used. A foreign generate/load left them
		// unknown ⇒ the empty/ideal set — the same un-recoverable-provenance fallback as `headerNetworkSource`.
		// NOTE: the World offsets the conditions seed by its `RUN_SEED` (world.ts), and this compile uses the raw seed;
		// the two agree only because both `RUN_SEED` and this trace's `DEFAULT_RUN_SEED` are 0. If either becomes
		// non-zero, add the same offset here or the rendered sleeping/late selection will diverge from what the run ran.
		conditions = compileConditions(network, capturedConditions ?? {}, capturedConditionsSeed ?? 0)
		refreshRouteInputs()
	}

	/** Feed a `cursor.crossed` event run into the index (building it lazily on the first event). */
	function streamEvents(crossed: readonly TraceEvent[]): void {
		if (crossed.length === 0) {
			return
		}
		ensureIndex(crossed[0].sessionCode)
		index?.addAll(crossed)
	}

	// ── Frame intake ──

	function receiveSnapshot(snapshot: WorldSnapshot, you: Issuer): void {
		// A snapshot (attach OR reconnect) is a full reset: render from it, never assume an empty world.
		// Record this connection's own label first — every "is this command mine?" check below keys off it, and a
		// reconnect assigns a (possibly new) label the server minted, so refresh it on every snapshot.
		// NOTE: the server's label counter is monotonic and never reused, and a client has no identity across
		// reconnects, so a reconnect (even for the only browser) mints a FRESH label. The reconnect snapshot's log
		// still carries this client's PRE-reconnect commands under the OLD label, so those historical Activity lines
		// then render verbatim ("viewer") rather than "you" — cosmetic only (provenance keys off the current label,
		// and the FIFOs are cleared just below). A real fix needs session-resumption identity (the unbuilt
		// "who is in control" work); don't paper over it by reusing labels, which would collide with a still-open client.
		myIssuer = you
		resetAttempt()
		// A reconnect genuinely abandons any in-flight viewer inject/remove, so clear the provenance FIFOs HERE (not in
		// resetAttempt, which a post-fault re-run also calls — a re-run must keep a still-queued command's provenance).
		pendingInjects.length = 0
		pendingRemovals.length = 0
		generateSource = undefined
		clearCapturedConditions()
		queryParams = undefined
		awaitingNetwork = false
		faultError = undefined // a fresh snapshot abandons any in-flight (possibly refused) viewer fault change.
		if (snapshot.network !== undefined) {
			serializedNetwork = snapshot.network
			network = networkFromSerialized(snapshot.network)
		} else {
			network = undefined
			serializedNetwork = undefined
		}
		faults = [...snapshot.faults]
		payment = snapshot.payment
		activity = snapshot.log.map((entry) => ({ seq: entry.seq, issuer: entry.issuer, cmd: entry.cmd }))
		notify()
	}

	function receiveApplied(result: AppliedResult): void {
		// NOTE: every applied command is logged here, including a doomed one (`!result.ok`, e.g. proceed-before-discover).
		// The Activity strip is a record of commands *issued*, not outcomes — a failed `proceed` reads "you: settle" like
		// a successful one (outcomes live in the step-area Outcome line + the bottom-bar protocol log). Fine while the
		// viewer auto-drives its own sequence (failures are rare); if ad-hoc failing commands become common, tag the line.
		activity = [...activity, { seq: result.seq, issuer: result.issuer, cmd: result.cmd }]
		if (!result.ok) {
			// A schema-valid but doomed command (proceed-before-discover, a bad route) — a step error, never a hang.
			stepError = result.error
			// A doomed viewer inject/remove still consumed its dispatch slot: unwind the paired provenance so the FIFO
			// stays aligned with the applied stream — a later success must not inherit this failed command's target/id.
			// A refused fault change also routes its reason to the dedicated `faultError` (the Faults row surfaces it
			// steadily — `stepError` would flicker when `redriveAfterFaultChange`'s follow-up dispatches clear it).
			// `=== myIssuer`, not the literal `'viewer'`: only THIS client's own inject/remove has a pending-provenance
			// slot to unwind — another browser's doomed fault change is foreign and must not shift our FIFO.
			if (result.issuer === myIssuer) {
				if (result.cmd === 'injectFault') {
					pendingInjects.shift()
					faultError = result.error
				} else if (result.cmd === 'removeFault') {
					pendingRemovals.shift()
					faultError = result.error
				}
			}
			notify()
			return
		}
		switch (result.cmd) {
			case 'generate':
			case 'load': {
				// A generate/load from ANY issuer installs a NEW world — follow it. The applied carries only `setup`
				// counts (generate) / nothing (load), so ask for the network before drawing. A new world also discards
				// the prior attempt (mirror the World's `setup`, which clears payment + faults + history): reset the
				// run-derived state and the payment/plans/faults to the fresh-world shape so a live generate and a later
				// reconnect snapshot converge on the same derived state. A FOREIGN generate carries no recipe, so drop
				// any captured `generateSource` (the header then falls back to the materialised network).
				resetAttempt()
				payment = { what: 'payment', active: false, found: false }
				queryParams = undefined
				faults = []
				faultError = undefined
				if (result.issuer !== myIssuer) {
					generateSource = undefined
					// A foreign generate/load carries conditions on the wire but leaves no dispatch record here, so drop
					// any captured set ⇒ `ensureIndex` falls back to the empty/ideal conditions (see `captureConditions`).
					clearCapturedConditions()
				}
				// NOTE: this auto `query network` (and the `query payment` on a foreign startPayment / any proceed below)
				// go out as VIEWER commands, so an agent-driven world gains extra `viewer: query state` lines in everyone's
				// Activity strip / command log. Acceptable — the viewer is pulling state to follow the world.
				awaitingNetwork = true
				options.send({ cmd: 'query', what: 'network' })
				break
			}
			case 'startPayment': {
				// A new attempt from ANY issuer: reset the index/routes/sessionCode and the payment state (one run at a
				// time). A fresh attempt also clears a stale fault-refusal message — nothing is faulted yet.
				resetAttempt()
				faultError = undefined
				payment = { what: 'payment', active: true, found: false }
				if (result.issuer !== myIssuer) {
					// A foreign startPayment leaves the adapter without dispatch-captured `queryParams`. Pull them from
					// `query payment` (which now echoes from/to/amount/depth) so route reconstruction + the header query
					// work for a foreign-driven run too. See the auto-query NOTE in the generate/load case.
					queryParams = undefined
					options.send({ cmd: 'query', what: 'payment' })
				}
				break
			}
			case 'discover': {
				const found = result.discovered?.found ?? payment.found
				payment = { ...payment, active: true, found }
				// A FOREIGN discover that found a route has no viewer-side reaction to ask for the plan list (the panel's
				// `listPlans` reaction is gated on the viewer's OWN `searching` phase, which a foreign-driven payment never
				// enters). Auto-issue `listPlans` here — mirroring the auto `query network` / `query payment` catch-ups —
				// so `state.plans` populates for a foreign-driven search too (the viewer's step-3 paths mount needs it).
				// Gate on foreign only: the viewer's own discover already triggers `listPlans` through the panel, so
				// issuing it here for its own command would double-send. Foreign = any issuer that is not `myIssuer`
				// (an agent/cli, or another browser driving the shared world).
				if (found && result.issuer !== myIssuer) {
					options.send({ cmd: 'listPlans' })
				}
				break
			}
			case 'listPlans': {
				plans = result.plans ?? []
				refreshRouteInputs()
				break
			}
			case 'proceed': {
				// The authoritative payment answer (incl. the void reason) is a `query { what: 'payment' }` — ask for it
				// for ANY issuer, so a foreign-driven proceed refreshes this viewer's outcome/reason too.
				options.send({ cmd: 'query', what: 'payment' })
				break
			}
			case 'step':
			case 'run': {
				streamEvents(result.cursor?.crossed ?? [])
				break
			}
			case 'query': {
				applyAnswer(result)
				break
			}
			case 'injectFault': {
				// A successful inject (from ANY issuer) makes the service re-run the attempt (a NEW trace, usually the
				// same sessionCode), so reset the run-derived index/deanon/routes for any issuer — a following `run`
				// then rebuilds a CLEAN index rather than `addAll`-ing the fresh events on top of the stale ones. The
				// accumulated fault set + active payment survive (resetAttempt touches neither). The live panel owns the
				// phase-branched re-drive that re-pulls the fresh trace (paths ⇒ discover+run; done ⇒ run+query).
				// Only THIS client's OWN inject carries local provenance (the FIFO), so only an `=== myIssuer` inject
				// adds to the local `faults` set — a foreign (agent/cli, or another browser) fault row appears only on
				// the next snapshot (reconnect/attach).
				if (result.issuer === myIssuer && result.faultId !== undefined) {
					const prov = pendingInjects.shift()
					if (prov !== undefined) {
						faults = [...faults, { id: result.faultId, target: prov.target, kind: prov.kind, fromTime: prov.fromTime }]
					}
					faultError = undefined // an accepted inject clears any prior refusal message.
				}
				resetAttempt()
				break
			}
			case 'removeFault': {
				// A successful remove (from ANY issuer) also re-runs the attempt — reset the run-derived index for any
				// issuer so the follow-up `run` rebuilds it (same reasoning as injectFault above). Only this client's
				// OWN remove has local provenance to drop from the `faults` set; a foreign remove (agent/cli, or
				// another browser) is reflected on the next snapshot.
				if (result.issuer === myIssuer) {
					const id = pendingRemovals.shift()
					if (id !== undefined) {
						faults = faults.filter((fault) => fault.id !== id)
					}
					faultError = undefined // an accepted remove clears any prior refusal message.
				}
				resetAttempt()
				break
			}
			default: {
				break
			}
		}
		notify()
	}

	/**
	 * Hand the settled lift's header entry (on the payment answer once `proceed` ran) to the streaming index, so the
	 * replay binds its consensus events — without it the settlement (promised/committed/released edges, votes, the
	 * Settle and Outcome steps) cannot be placed, since consensus events carry member keys only. The settle remount
	 * (`controls.ts` `finishSettle`) fires on the same notify, after this has run.
	 */
	function bindSettledLift(answer: PaymentAnswer): void {
		if (answer.lift !== undefined && index !== undefined && answer.lift.sessionCode === sessionCode) {
			index.addLift(answer.lift)
		}
	}

	/** Fold a `query` answer into derived state — network clears "awaiting network"; payment and metrics just set. */
	function applyAnswer(result: AppliedResult): void {
		const answer = result.answer
		if (answer === undefined) {
			return
		}
		if (answer.what === 'network') {
			if (answer.network !== undefined) {
				serializedNetwork = answer.network
				network = networkFromSerialized(answer.network)
			}
			awaitingNetwork = false
			return
		}
		if (answer.what === 'payment') {
			payment = answer
			bindSettledLift(answer)
			// A foreign `startPayment` left `queryParams` unset (the viewer never dispatched it, so it has no record of
			// the payer/recipient). The payment answer now echoes from/to/amount/depth, so fold them in and rebuild the
			// found-route inputs — route reconstruction + the header query entry then work for a foreign-driven run.
			if (
				queryParams === undefined &&
				answer.from !== undefined &&
				answer.to !== undefined &&
				answer.amount !== undefined &&
				answer.depth !== undefined
			) {
				queryParams = { from: answer.from, to: answer.to, amount: answer.amount, depth: answer.depth }
				refreshRouteInputs()
			}
		}
		if (answer.what === 'metrics') {
			metrics = answer
		}
	}

	function receiveError(error: string): void {
		stepError = error
		notify()
	}

	function setConnection(state: ConnectionState): void {
		connection = state
		// A mid-run disconnect must stop feeding the index, not throw — simply surfacing the state is enough; the
		// index/routes already built stay valid and a later reconnect delivers a fresh snapshot that resets them.
		notify()
	}

	// ── Dispatch (provenance capture, then send) ──

	/** Capture the {@link ConditionsSpec}/seed/budget a viewer `generate`/`load` carries (cleared for a foreign one). */
	function captureConditions(command: Extract<Command, { cmd: 'generate' | 'load' }>): void {
		capturedConditions = command.conditions
		capturedConditionsSeed = command.conditionsSeed
		capturedBudget = command.budget
	}

	/** Drop any captured conditions provenance (a reconnect, or a foreign generate/load whose conditions we never saw). */
	function clearCapturedConditions(): void {
		capturedConditions = undefined
		capturedConditionsSeed = undefined
		capturedBudget = undefined
	}

	function dispatch(command: Command): void {
		// A new user action clears any stale step error from a prior doomed command (a doomed command re-sets it in
		// receiveApplied). Auto-issued queries go through options.send directly, never here, so they never clear it.
		stepError = undefined
		switch (command.cmd) {
			case 'generate': {
				// Two generate variants (a generator recipe, a profiled population) — discriminate before reading
				// recipe-only fields. Both map straight onto a `NetworkSource`, so the header round-trips either one
				// and a Run-it-live rebuilds the same network; the shared `BuildConditions` fragment rides `conditions`,
				// captured separately (just below), not this network-source provenance.
				generateSource =
					'generator' in command
						? { generator: command.generator, params: command.params, capacity: command.capacity, seed: command.seed }
						: { population: command.population, profiles: command.profiles, seed: command.seed }
				captureConditions(command)
				break
			}
			case 'load': {
				generateSource = undefined
				// A `load` (a Run-it-live rebuild of a recorded trace) can carry conditions too — capture them so the
				// rebuild's replay renders the recorded sleeping/late nodes and a re-save records them.
				captureConditions(command)
				break
			}
			case 'startPayment': {
				// A circular attempt routes back to the origin, so the World sets `to = from` — mirror that here.
				const shape = command.shape === 'circular' ? 'circular' : 'linear'
				const to = shape === 'circular' ? command.from : command.to
				queryParams = { from: command.from, to, amount: command.amount, depth: command.depth }
				break
			}
			case 'injectFault': {
				// `fromTime: 'atCursor'` is resolved server-side and not echoed on the applied frame; record 0 as a
				// best-effort display time for the live inject (the authoritative value lands on the next snapshot).
				const fromTime = typeof command.fromTime === 'number' ? command.fromTime : 0
				pendingInjects.push({ target: command.target, kind: command.kind, fromTime })
				break
			}
			case 'removeFault': {
				pendingRemovals.push(command.faultId)
				break
			}
			default: {
				break
			}
		}
		options.send(command)
	}

	return { receiveSnapshot, receiveApplied, receiveError, setConnection, dispatch, state: snapshotState }
}
