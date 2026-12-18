/**
 * The **websocket transport** over a {@link WorldHost} — the second consumer of the one shared world + dispatch
 * queue the MCP server (`mcp-server.ts`) is the first of. A browser viewer (or any number of clients) attaches
 * over a websocket, receives a one-shot {@link WorldSnapshot} to render the current state, and then a live
 * ordered stream of every applied command — whoever drove it, agent or viewer. A client's own commands come
 * **in** over the same socket and are tagged with that connection's own {@link Issuer} label. See
 * `docs/design.md` § Control / the host.
 *
 * ── Per-connection issuer labels ───────────────────────────────────────────────────────────────────────────
 * Each accepted connection gets a **distinct** viewer label from a monotonic counter: the first connection keeps
 * the bare `'viewer'`, every later one gets `` `viewer 2` ``, `` `viewer 3` ``, … (never reused within a process,
 * so a reconnect never collides with a still-open client). Its own commands dispatch under that label, and its
 * snapshot frame carries it as `you`, so the browser can render its own actions as "you" and every other viewer's
 * verbatim — two browsers on one world can tell their actions apart. See {@link viewerLabel}.
 *
 * ── The frame protocol ─────────────────────────────────────────────────────────────────────────────────────
 * Every frame is a JSON object with a `type` discriminant.
 *
 * - **Client → server:** `{ type: 'command', command: <Command> }` — a raw camelCase {@link Command}, validated
 *   against {@link commandSchema}, dispatched under that connection's own viewer label (see above). A malformed
 *   frame gets an `error` reply to that client **only**; the world and the other clients are untouched. (A
 *   schema-valid but doomed command — proceed-before-discover — IS dispatched and comes back as an `applied`
 *   frame with `ok: false`.)
 * - **Server → client:**
 *   - `{ type: 'snapshot', snapshot, you }` — sent once, immediately on attach, to that client only; `you` is the
 *     connection's own assigned issuer label (the client renders a command whose issuer equals `you` as "you").
 *   - `{ type: 'applied', result }` — broadcast to **all** clients, one per dispatched command, in strict `seq`
 *     order (the host emits inside the dispatch lane). A client's own command returns here too — there is no
 *     separate direct reply — which is exactly why all clients observe commands in the same order.
 *   - `{ type: 'error', error }` — a malformed/invalid frame, to the offending client only.
 *
 * ── Two deliberate shapes ──────────────────────────────────────────────────────────────────────────────────
 * - **Save bytes are stripped from `applied`.** A `save` result's bytes can be many megabytes; broadcasting them
 *   to every viewer would flood the transport, so an `applied` frame for a `save` carries presence booleans
 *   ({@link AppliedResult}), not the bytes. Viewers learn "a save happened at seq N by issuer X"; a browser's own
 *   save affordance is the parked live-viewer service's job.
 * - **Snapshot-then-stream, buffered.** The listener registers inside {@link WorldHost.attach}'s atomic lane, so
 *   the snapshot captures every command up to seq N and the listener only ever sees seq ≥ N+1 — no gap, no
 *   duplicate. But a command applied in the microtask window between `attach` resolving and the snapshot being
 *   written to the socket must not reach the client *before* the snapshot, so the sender **buffers** applied
 *   frames until the snapshot has been sent, then flushes them in order.
 */

import { type Command, type CommandResult, type Issuer, type WorldSnapshot } from 'tallysim'
import { WebSocketServer, type WebSocket } from 'ws'
import { z } from 'zod'
import { commandSchema } from './schemas.js'
import type { WorldHost } from './world-host.js'

/** The OPEN `readyState` value (ws's `WebSocket.OPEN`), inlined to keep the ambient `ws` surface minimal. */
const WS_OPEN = 1

/**
 * The per-client send-buffer cap (bytes). A client whose un-flushed `bufferedAmount` exceeds this has fallen too
 * far behind, so it is terminated and dropped rather than allowed to stall the world — the dispatch lane calls
 * the broadcast listener synchronously, so a slow client must never be waited on.
 */
export const MAX_BUFFERED_BYTES = 4 * 1024 * 1024

/** An `applied` frame's result: a {@link CommandResult} with `save` **bytes** reduced to presence booleans. */
export type AppliedResult = Omit<CommandResult, 'saved'> & { saved?: { trace: boolean; metrics: boolean } }

/** A server → client frame (JSON on the wire), discriminated by `type`. */
export type ServerFrame =
	| { type: 'snapshot'; snapshot: WorldSnapshot; you: Issuer }
	| { type: 'applied'; result: AppliedResult }
	| { type: 'error'; error: string }

/** A client → server frame: a raw {@link Command}, dispatched under the connection's own viewer label. */
export type ClientFrame = { type: 'command'; command: Command }

/** A running websocket transport: the **actual** bound port and a `close` that terminates clients + stops listening. */
export interface WsServerHandle {
	/** The port the server is listening on (the resolved ephemeral port when constructed with `port: 0`). */
	port: number
	/** Terminate every client and stop listening; resolves once the server has closed. */
	close(): Promise<void>
}

/** {@link buildWsServer} options: the TCP `port` (0 ⇒ ephemeral) and an optional bind `host`. */
export interface WsServerOptions {
	port: number
	host?: string
}

/** The client → server frame schema: a `command` frame carrying a validated {@link Command}. */
const clientFrameSchema = z.object({ type: z.literal('command'), command: commandSchema })

/**
 * The {@link Issuer} label for the `n`-th accepted connection (1-based, from the server's monotonic counter). The
 * first connection keeps the bare `'viewer'` — so a single browser (and the existing single-client tests) are
 * unchanged — and every later one gets `` `viewer 2` ``, `` `viewer 3` ``, … The counter never repeats a number
 * within a process, so a reconnecting client gets a fresh label rather than colliding with a still-open client.
 */
function viewerLabel(n: number): Issuer {
	return n === 1 ? 'viewer' : `viewer ${n}`
}

/**
 * Reduce a {@link CommandResult} to its broadcast form: strip the `save` bytes down to presence booleans (so a
 * megabyte trace never floods every viewer) and leave every other field as-is. `saved` is only ever set for a
 * `save` command, so the strip is a no-op for every other command.
 */
function toAppliedResult(result: CommandResult): AppliedResult {
	const { saved, ...rest } = result
	if (saved === undefined) {
		return rest
	}
	return { ...rest, saved: { trace: saved.trace !== undefined, metrics: saved.metrics !== undefined } }
}

/** Normalise a ws `'message'` payload (ws delivers a `Buffer` for a text frame; be robust to the array/AB forms). */
function toText(data: Buffer | ArrayBuffer | Buffer[]): string {
	if (Array.isArray(data)) {
		return Buffer.concat(data).toString('utf8')
	}
	if (data instanceof ArrayBuffer) {
		return Buffer.from(data).toString('utf8')
	}
	return data.toString('utf8')
}

/**
 * One connected client's outbound half: a bounded, non-blocking sender that buffers `applied` frames until the
 * snapshot has gone out, applies per-frame backpressure, and detaches the host listener once on drop. Every send
 * is wrapped so it can never throw back into the host's dispatch lane (the lane calls `onApplied` synchronously).
 */
class ClientSender {
	/** `true` once the snapshot has been sent; before that, `applied` frames are buffered, not sent. */
	private ready = false
	/** `true` once this client has been dropped (socket closed, backpressure, or a send error): no further sends. */
	private dropped = false
	/** The host-listener unsubscribe, bound after {@link WorldHost.attach} resolves (see {@link bindDetach}). */
	private detachFn: (() => void) | undefined
	/** Applied results that arrived before the snapshot was sent, flushed in order by {@link start}. */
	private readonly pending: CommandResult[] = []

	/** `socket` is this client's outbound half; `issuer` is its assigned per-connection viewer label (sent as `you`). */
	constructor(
		private readonly socket: WebSocket,
		private readonly issuer: Issuer,
	) {}

	/** Install the host-listener unsubscribe. If the client already dropped during attach, detach immediately. */
	bindDetach(detach: () => void): void {
		this.detachFn = detach
		if (this.dropped) {
			detach()
		}
	}

	/** The host "world changed" listener (called in-lane): buffer until ready, then send in `seq` order. */
	onApplied(result: CommandResult): void {
		if (this.dropped) {
			return
		}
		if (!this.ready) {
			// NOTE: the pre-snapshot buffer is bounded only in practice — the window between `attach` resolving and
			// `start()` running is a single microtask turn, so at most the already-queued commands land here. If that
			// window ever widens (e.g. an async step inserted before `start`), cap `pending` and drop the client.
			this.pending.push(result)
			return
		}
		this.send({ type: 'applied', result: toAppliedResult(result) })
	}

	/** Send the one-shot snapshot (carrying this connection's own `you` label), then flush buffered applieds in order. */
	start(snapshot: WorldSnapshot): void {
		if (this.dropped) {
			return
		}
		this.send({ type: 'snapshot', snapshot, you: this.issuer })
		this.ready = true
		for (const result of this.pending.splice(0)) {
			if (this.dropped) {
				break
			}
			this.send({ type: 'applied', result: toAppliedResult(result) })
		}
	}

	/** Send an error frame to this client only (a malformed/invalid inbound frame). */
	sendError(message: string): void {
		if (this.dropped) {
			return
		}
		this.send({ type: 'error', error: message })
	}

	/** Drop this client exactly once: mark it closed and unsubscribe its host listener (if already bound). */
	drop(): void {
		if (this.dropped) {
			return
		}
		this.dropped = true
		if (this.detachFn !== undefined) {
			this.detachFn()
		}
	}

	/** One outbound frame with backpressure: drop a closed or too-far-behind client; never block, never throw out. */
	private send(frame: ServerFrame): void {
		try {
			if (this.socket.readyState !== WS_OPEN) {
				this.drop()
				return
			}
			if (this.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
				// Too far behind to keep up: drop it rather than let a slow client stall the shared world.
				this.socket.terminate()
				this.drop()
				return
			}
			this.socket.send(JSON.stringify(frame))
		} catch (error) {
			process.stderr.write(`tallysim-server ws: dropping a client after a send error: ${(error as Error).message}\n`)
			this.drop()
		}
	}
}

/**
 * Validate and dispatch one inbound frame under `issuer` (this connection's own viewer label); a malformed frame
 * is an `error` reply, never a throw or a world touch.
 */
function handleMessage(host: WorldHost, sender: ClientSender, issuer: Issuer, data: Buffer | ArrayBuffer | Buffer[]): void {
	let text: string
	try {
		text = toText(data)
	} catch (error) {
		sender.sendError(`could not read the message frame: ${(error as Error).message}`)
		return
	}
	let json: unknown
	try {
		json = JSON.parse(text)
	} catch {
		sender.sendError('frame was not valid JSON')
		return
	}
	const parsed = clientFrameSchema.safeParse(json)
	if (!parsed.success) {
		sender.sendError(`invalid command frame: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
		return
	}
	// Fire-and-forget: the result is broadcast to every client (including this one) as an `applied` frame by the
	// host's in-lane emit, so there is no direct reply to await here. `host.dispatch` never rejects (the core
	// turns a reachable failure into an `ok:false` result). It dispatches under this connection's own label, so
	// every other browser sees this client's commands tagged distinctly (not all as a shared `'viewer'`).
	void host.dispatch(parsed.data.command, issuer)
}

/**
 * Wire one accepted connection: register the broadcast listener + capture the snapshot atomically, then send the
 * snapshot and start streaming. A `close`/`error` on the socket detaches the listener (a reconnecting client
 * calls `attach` again and gets a **fresh** snapshot, not a replay of what it missed).
 *
 * The `close`/`error` handlers are registered **before** awaiting {@link WorldHost.attach}: if a command is in
 * flight, attach waits behind it in the dispatch lane, and a client that drops during that wait would otherwise
 * fire its `close` with no handler installed — leaving the listener attach registered live on a dead socket
 * until some later command's send noticed the closed socket. Dropping early sets the sender's dropped flag, and
 * {@link ClientSender.bindDetach} then unsubscribes the moment attach hands back its `detach`.
 */
async function onConnection(host: WorldHost, socket: WebSocket, issuer: Issuer): Promise<void> {
	const sender = new ClientSender(socket, issuer)
	socket.on('close', () => {
		sender.drop()
	})
	socket.on('error', () => {
		sender.drop()
	})
	const { snapshot, detach } = await host.attach((result) => {
		sender.onApplied(result)
	})
	sender.bindDetach(detach)
	socket.on('message', (data) => {
		handleMessage(host, sender, issuer, data)
	})
	sender.start(snapshot)
}

/** Terminate every connected client and close the server, resolving once it has stopped listening. */
function closeServer(wss: WebSocketServer): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		for (const socket of wss.clients) {
			socket.terminate()
		}
		wss.close((error) => {
			if (error !== undefined) {
				reject(error)
				return
			}
			resolve()
		})
	})
}

/**
 * Start the websocket transport for one {@link WorldHost}. Resolves once the server is **listening** (so a taken
 * port fails fast — the promise rejects on the server's `'error'`, e.g. `EADDRINUSE`), carrying the actual bound
 * port (read from `address()` so `port: 0` yields the resolved ephemeral port a test can attach to) and a
 * `close`. The same host (and its one dispatch queue) also backs the MCP server, so the two transports can never
 * interleave a re-run.
 */
export function buildWsServer(host: WorldHost, options: WsServerOptions): Promise<WsServerHandle> {
	return new Promise<WsServerHandle>((resolve, reject) => {
		let settled = false
		// A monotonic per-process connection counter: the n-th accepted socket's viewer label (see `viewerLabel`).
		let acceptedConnections = 0
		const wss = new WebSocketServer({ port: options.port, host: options.host })
		wss.on('error', (error) => {
			if (!settled) {
				settled = true
				reject(error)
				return
			}
			process.stderr.write(`tallysim-server ws: server error after listening: ${error.message}\n`)
		})
		wss.on('listening', () => {
			settled = true
			const address = wss.address()
			const port = typeof address === 'object' ? address.port : options.port
			resolve({ port, close: () => closeServer(wss) })
		})
		wss.on('connection', (socket) => {
			const issuer = viewerLabel(++acceptedConnections)
			onConnection(host, socket, issuer).catch((error: unknown) => {
				process.stderr.write(`tallysim-server ws: connection setup failed: ${(error as Error).message}\n`)
				socket.terminate()
			})
		})
	})
}
