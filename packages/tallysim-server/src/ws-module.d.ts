/**
 * A **local ambient declaration** for the subset of the `ws` package this server uses. `ws` ships no types and
 * `@types/ws` is not available in this environment (offline), so rather than reach for `any`, we declare exactly
 * the members `ws-server.ts` touches — precise enough that the type-checked lint stays clean. The file sits under
 * `src/` so the `tsconfig.build.json` source glob picks it up; it declares no runtime and is never emitted.
 *
 * Deliberately minimal: only the websocket **server** (we create one) and the per-connection **socket** (we send
 * frames to it and read its messages) appear, and only the methods/properties actually called. The `'message'`
 * payload is typed as `Buffer | ArrayBuffer | Buffer[]` — ws delivers a `Buffer` for a non-fragmented text frame,
 * but we normalise all three forms to a string (`ws-server.ts`'s `toText`) rather than assume one.
 */
declare module 'ws' {
	/** What `WebSocketServer.address()` returns once the server is listening on a TCP port. */
	interface WsAddressInfo {
		address: string
		family: string
		port: number
	}

	/** The construction options we pass: a TCP `port` (0 ⇒ an ephemeral port) and an optional bind `host`. */
	interface WebSocketServerOptions {
		port?: number
		host?: string
	}

	/** One accepted client connection. Only the members the per-client sender + message reader use are declared. */
	class WebSocket {
		/** The connection's readiness; `1` is OPEN (compared against a local `WS_OPEN` in `ws-server.ts`). */
		readonly readyState: number
		/** Bytes queued but not yet flushed to the socket — the backpressure signal the per-client cap watches. */
		readonly bufferedAmount: number
		/** Send one text frame (ws buffers internally; this returns without blocking). */
		send(data: string): void
		/** Begin a normal close handshake. */
		close(): void
		/** Forcibly destroy the socket (used to drop a client that has fallen too far behind). */
		terminate(): void
		on(event: 'message', listener: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void): this
		on(event: 'close', listener: (code: number, reason: Buffer) => void): this
		on(event: 'error', listener: (error: Error) => void): this
	}

	/** The listening server. We create one per `--ws-port`, broadcast to its `clients`, and `close()` it on shutdown. */
	class WebSocketServer {
		constructor(options: WebSocketServerOptions, callback?: () => void)
		/** Every currently-connected client. `close()`/shutdown iterates this to terminate stragglers. */
		readonly clients: Set<WebSocket>
		/** The bound address once listening (a `WsAddressInfo` for a TCP port; a string for a unix socket). */
		address(): WsAddressInfo | string
		/** Stop accepting connections and close the underlying server; the callback fires once closed. */
		close(callback?: (error?: Error) => void): void
		on(event: 'connection', listener: (socket: WebSocket) => void): this
		on(event: 'listening', listener: () => void): this
		on(event: 'error', listener: (error: Error) => void): this
	}
}
