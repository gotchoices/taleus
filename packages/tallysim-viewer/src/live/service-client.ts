/**
 * The browser side of the **live simulation service** transport — a thin, typed wrapper over the platform
 * `WebSocket` that speaks the `tallysim-server` frame protocol (one JSON frame per message). It does **no**
 * interpretation of the simulation: it opens one socket to a running `tallysim-server --ws-port <n>`, forwards
 * raw {@link Command}s as `command` frames, parses each inbound frame to the {@link ServerFrame} union, and hands
 * the typed frame to a callback. The headless {@link import('./service-session.js').ServiceSession} turns those
 * frames into the viewer's replay pipeline; this file only owns the wire.
 *
 * ── The frame protocol (mirrors `tallysim-server/src/ws-server.ts`) ──────────────────────────────────────────
 * - **client → server:** `{ type: 'command', command: <Command> }` — a raw camelCase {@link Command}, dispatched
 *   by the server under this connection's own viewer label (the first browser keeps `'viewer'`, later ones get
 *   `viewer 2`, …).
 * - **server → client:** `{ type: 'snapshot', snapshot, you }` once on attach (`you` is this connection's own
 *   assigned issuer label, so the session can render its own actions as "you"); `{ type: 'applied', result }` per
 *   dispatched command (every client's, in strict `seq` order — a client's own command comes back here too, there
 *   is no separate reply); `{ type: 'error', error }` for a malformed frame, to the offending client only.
 * A reconnect gets a **fresh** snapshot (the server does not replay missed frames), so a new snapshot is a full
 * reset of the session's derived state — see {@link ServiceSession}.
 *
 * ── Connection state machine ─────────────────────────────────────────────────────────────────────────────────
 * `disconnected → connecting → connected → disconnected`. The UI top-bar indicator (8.43) reads {@link state}. An
 * unexpected drop retries the connection automatically every {@link RECONNECT_INTERVAL_MS}, indefinitely, so the
 * viewer goes live on its own once `tallysim-server` appears — no page reload. A manual {@link close} is final
 * (no reconnect).
 *
 * ── Service URL ──────────────────────────────────────────────────────────────────────────────────────────────
 * The server port is operator-chosen (`--ws-port <n>`, nothing is baked in), so the viewer resolves its target in
 * order: a `?service=ws://host:port` query param, else a `localStorage` override, else the documented default
 * `ws://localhost:${DEFAULT_SERVICE_PORT}`. A live run therefore needs `tallysim-server --ws-port <that port>`
 * running; with no service the viewer stays replay-only (open a saved output). See `docs/design.md` § Live-run tier.
 *
 * Browser-only (it touches `WebSocket`/`window`/`localStorage`): its gate is `vite build` + a manual check, not
 * jest. The frame-to-pipeline mapping that *is* jest-tested lives in `service-session.ts`.
 */

import type { Command, CommandResult, Issuer, WorldSnapshot } from 'tallysim'

/**
 * An `applied` frame's result — a {@link CommandResult} with the `save` **bytes** reduced to presence booleans
 * (the server never broadcasts megabyte traces). Mirrors `tallysim-server/src/ws-server.ts`'s `AppliedResult`;
 * kept here so the viewer never depends on the node-only server package — keep the two in lock-step.
 */
export type AppliedResult = Omit<CommandResult, 'saved'> & { saved?: { trace: boolean; metrics: boolean } }

/** A server → client frame (JSON on the wire), discriminated by `type`. Mirrors `tallysim-server/src/ws-server.ts`. */
export type ServerFrame =
	| { type: 'snapshot'; snapshot: WorldSnapshot; you: Issuer }
	| { type: 'applied'; result: AppliedResult }
	| { type: 'error'; error: string }

/** A client → server frame: a raw {@link Command} the server dispatches under this connection's own viewer label. */
export type ClientFrame = { type: 'command'; command: Command }

/** The connection state the UI top-bar indicator reads. */
export type ConnectionState = 'disconnected' | 'connecting' | 'connected'

/**
 * The default service port, used when neither a `?service=` query param nor a `localStorage` override is set. The
 * **single source of truth** for the default — `design.md` documents that a live run needs
 * `tallysim-server --ws-port 8787` (or this value, if changed here).
 */
export const DEFAULT_SERVICE_PORT = 8787

/** The `localStorage` key an operator may set to override the resolved service URL (dev convenience). */
export const SERVICE_URL_KEY = 'tallysim-viewer:service-url'

/**
 * The generic `onError` string fired on a transport-level socket error (see {@link createServiceClient}'s
 * `ws.onerror`). Consumers key off it by equality to swap in an actionable hint, so it is a shared constant
 * rather than a bare literal duplicated across the module boundary.
 */
export const SERVICE_SOCKET_ERROR = 'service socket error'

/** The retry interval (ms) between reconnect attempts after an unexpected drop. Retried indefinitely. */
const RECONNECT_INTERVAL_MS = 3000

/** The typed callbacks a {@link ServiceClient} fires; all optional, none ever receives a thrown parse error. */
export interface ServiceClientCallbacks {
	/** A one-shot attach snapshot; `you` is this connection's own issuer label (the session renders it as "you"). */
	onSnapshot?(snapshot: WorldSnapshot, you: Issuer): void
	onApplied?(result: AppliedResult): void
	/** A server `error` frame, or a locally-detected malformed inbound frame (surfaced, never thrown). */
	onError?(error: string): void
	onOpen?(): void
	onClose?(): void
	/** Fired on every connection-state transition (the top-bar indicator reads it). */
	onState?(state: ConnectionState): void
}

/** The thin websocket wrapper's surface: connect, send one command, close, and read the live connection state. */
export interface ServiceClient {
	connect(): void
	send(command: Command): void
	/** Close the socket and suppress any pending/automatic reconnect — a manual close is final. */
	close(): void
	/** The current connection state (the UI reads this for the indicator). */
	readonly state: ConnectionState
}

/**
 * Resolve the live-service URL: a `?service=ws://host:port` query param wins, else a `localStorage` override, else
 * the documented default. Every lookup is guarded so a missing/disabled `window`/`localStorage` falls through to
 * the default rather than throwing (the function is pure of side effects, so it is safe to call eagerly).
 */
export function resolveServiceUrl(): string {
	try {
		const fromQuery = new URLSearchParams(window.location.search).get('service')
		if (fromQuery !== null && fromQuery !== '') {
			return fromQuery
		}
	} catch {
		// No window / unparsable location: fall through to the override, then the default.
	}
	try {
		const override = localStorage.getItem(SERVICE_URL_KEY)
		if (override !== null && override !== '') {
			return override
		}
	} catch {
		// localStorage can be disabled/unavailable; the default is always valid.
	}
	return `ws://localhost:${DEFAULT_SERVICE_PORT}`
}

/**
 * Narrow one parsed JSON value to a {@link ServerFrame}, or `undefined` for anything that fails the shape check (a
 * malformed frame the caller surfaces through `onError`, never throws). Only the discriminant + the one payload
 * field each frame carries is checked — the deep shape is the session's concern.
 */
function parseServerFrame(value: unknown): ServerFrame | undefined {
	if (typeof value !== 'object' || value === null) {
		return undefined
	}
	const frame = value as { type?: unknown; snapshot?: unknown; you?: unknown; result?: unknown; error?: unknown }
	switch (frame.type) {
		case 'snapshot': {
			// Both the snapshot payload AND the connection's own `you` label must be present — the session keys its
			// "is this command mine?" logic off `you`, so a snapshot without it is malformed, not a usable frame.
			const ok = typeof frame.snapshot === 'object' && frame.snapshot !== null && typeof frame.you === 'string'
			return ok ? (frame as ServerFrame) : undefined
		}
		case 'applied': {
			return typeof frame.result === 'object' && frame.result !== null ? (frame as ServerFrame) : undefined
		}
		case 'error': {
			return typeof frame.error === 'string' ? (frame as ServerFrame) : undefined
		}
		default: {
			return undefined
		}
	}
}

/**
 * Build a {@link ServiceClient} over `url` (default {@link resolveServiceUrl}), wiring the browser `WebSocket` to
 * the typed callbacks. One socket at a time; {@link ServiceClient.connect} on an already-open client is a no-op.
 */
export function createServiceClient(callbacks: ServiceClientCallbacks, url: string = resolveServiceUrl()): ServiceClient {
	let socket: WebSocket | undefined
	let connectionState: ConnectionState = 'disconnected'
	/** `true` after a manual {@link close}: suppress the automatic reconnect for good. */
	let closedByUser = false
	let reconnectTimer: ReturnType<typeof setTimeout> | undefined

	function setState(next: ConnectionState): void {
		if (next === connectionState) {
			return
		}
		connectionState = next
		callbacks.onState?.(next)
	}

	function clearReconnectTimer(): void {
		if (reconnectTimer !== undefined) {
			clearTimeout(reconnectTimer)
			reconnectTimer = undefined
		}
	}

	function onMessage(data: string): void {
		let json: unknown
		try {
			json = JSON.parse(data)
		} catch {
			callbacks.onError?.('service frame was not valid JSON')
			return
		}
		const frame = parseServerFrame(json)
		if (frame === undefined) {
			callbacks.onError?.('service frame failed the shape check (unknown type or missing payload)')
			return
		}
		switch (frame.type) {
			case 'snapshot': {
				callbacks.onSnapshot?.(frame.snapshot, frame.you)
				break
			}
			case 'applied': {
				callbacks.onApplied?.(frame.result)
				break
			}
			case 'error': {
				callbacks.onError?.(frame.error)
				break
			}
		}
	}

	function connect(): void {
		if (socket !== undefined && (connectionState === 'connecting' || connectionState === 'connected')) {
			return
		}
		closedByUser = false
		clearReconnectTimer()
		setState('connecting')
		let ws: WebSocket
		try {
			ws = new WebSocket(url)
		} catch (error) {
			// A bad URL throws synchronously on construction — surface it and stay disconnected.
			callbacks.onError?.(`could not open the service socket: ${(error as Error).message}`)
			setState('disconnected')
			return
		}
		socket = ws
		ws.onopen = (): void => {
			setState('connected')
			callbacks.onOpen?.()
		}
		ws.onmessage = (event: MessageEvent): void => {
			onMessage(typeof event.data === 'string' ? event.data : String(event.data))
		}
		ws.onerror = (): void => {
			// `onerror` is always followed by `onclose`; surface it but let `onclose` own the state transition.
			callbacks.onError?.(SERVICE_SOCKET_ERROR)
		}
		ws.onclose = (): void => {
			socket = undefined
			setState('disconnected')
			callbacks.onClose?.()
			// Retry indefinitely after an UNEXPECTED drop (not a manual close) — the service may still be down or
			// not yet started. A reconnect yields a fresh snapshot, which the session treats as a full reset of
			// derived state.
			if (!closedByUser) {
				reconnectTimer = setTimeout(() => {
					reconnectTimer = undefined
					connect()
				}, RECONNECT_INTERVAL_MS)
			}
		}
	}

	function send(command: Command): void {
		if (socket === undefined || connectionState !== 'connected') {
			callbacks.onError?.('cannot send a command: the service is not connected')
			return
		}
		const frame: ClientFrame = { type: 'command', command }
		try {
			socket.send(JSON.stringify(frame))
		} catch (error) {
			callbacks.onError?.(`could not send a command: ${(error as Error).message}`)
		}
	}

	function close(): void {
		closedByUser = true
		clearReconnectTimer()
		const ws = socket
		socket = undefined
		if (ws !== undefined) {
			try {
				ws.close()
			} catch {
				// A socket already closing/closed throws on close(); the onclose handler (if any) still runs.
			}
		}
		setState('disconnected')
	}

	return {
		connect,
		send,
		close,
		get state(): ConnectionState {
			return connectionState
		},
	}
}
