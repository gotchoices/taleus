/**
 * The host around one platform-neutral {@link World}. It is a **thin shell**: it owns disk and the command
 * dispatch queue, and forwards every command into the `World` command set — no simulation logic lives here
 * (`spec.md` § Control: "a Node package providing MCP and the viewer connection"). One process holds **one**
 * world; the MCP transport (this ticket) and the 8.24 websocket both drive it through the **same**
 * {@link DispatchQueue}, so two in-flight commands can never interleave a re-run.
 *
 * ── What the host adds over the core `World` ──────────────────────────────────────────────────────────────
 * - **Disk resolution.** The core `World` never touches the filesystem: `generate`/`load` take data and
 *   `save` returns bytes. The host resolves a `load` path (or the startup `--setup` file) against a configured
 *   root, reads it, and writes `save`'s bytes to the out dir — every path confined to the root
 *   ({@link resolveWithinRoot}), so a tool call can never read or write arbitrary disk.
 * - **Serialised dispatch.** Every command runs through {@link DispatchQueue} in enqueue order.
 * - **Issuer tagging.** The caller passes the {@link Issuer} per transport (the MCP server tags `'agent'`;
 *   the startup setup tags `'cli'`; the websocket tags each connection its own per-connection viewer label —
 *   the first `'viewer'`, later ones `` `viewer 2` ``, …). The core logs it; the host never infers it.
 * - **A "world changed" signal.** The host is the single fan-in/fan-out point: every applied command emits to
 *   the registered listeners **inside** the dispatch lane (before the next command runs), so a websocket viewer
 *   sees every command — whoever drove it — in strict `seq` order. {@link attach} hands a newly-connecting
 *   client an atomic {@link WorldSnapshot}-plus-live-stream so it renders the current state without replaying
 *   from zero and never misses or double-counts the command that straddles its connection. See `ws-server.ts`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Command, type CommandLogEntry, type CommandResult, type Issuer, type Medium, type SearchScenario, type SerializedNetwork, World, type WorldSnapshot, type WorldVersions } from 'tallysim'
// Node-only subpath: registers the taleus-core-backed real entity so a setup naming `'real'` is refused with its
// reason (it runs on the record medium only; the World runs the message medium) rather than as an unknown name.
// Called as a module-load side effect below so it runs for BOTH the spawned bin (bin.ts imports this module) and
// the in-memory test (which imports `WorldHost` from source).
import { registerRealEntity } from 'tallysim/node'
import { DispatchQueue } from './dispatch-queue.js'
import { resolveWithinRoot } from './paths.js'
import { setupCommandFromJson } from './setup-file.js'

// Register the real entity at module load (idempotent — re-registers the same instance).
registerRealEntity()

/**
 * Largest `save` artifact returned **inline** in a tool result (bytes). A trace can grow to many megabytes, so
 * anything above this is written to disk and comes back as a path reference only — never inlined — so one tool
 * result can never flood the transport. Metrics and a tiny trace (the usual agent-driven case) stay inline.
 */
export const SAVE_INLINE_MAX_BYTES = 64 * 1024

/** Host configuration: the disk root, the out dir `save` writes to (within the root), and the trace versions. */
export interface WorldHostOptions {
	/** Absolute path; every disk path a tool resolves must stay under this root. */
	root: string
	/** Absolute path under `root`; `save` writes its files here (created if absent). */
	outDir: string
	/** Package versions stamped into a saved trace header. */
	versions: WorldVersions
}

/** One `save`d artifact the host wrote to disk. `content` is present only for artifacts up to {@link SAVE_INLINE_MAX_BYTES}. */
export interface SavedArtifact {
	/** Absolute path the host wrote the bytes to. */
	path: string
	/** Byte length written. */
	bytes: number
	/** The bytes inline — present only when `bytes <= SAVE_INLINE_MAX_BYTES`. */
	content?: string
}

/** The host's `save` result: the command header plus on-disk path references (and inline content when small). */
export interface SaveToolResult {
	ok: boolean
	/** The command's log position, or `-1` if the command was rejected before entering the log. */
	seq: number
	issuer: Issuer
	cmd: 'save'
	error?: string
	saved?: { trace?: SavedArtifact; metrics?: SavedArtifact }
}

/** A `load` tool input: either an inline serialised network or a disk `path` (not both), plus the participant kind. */
export interface LoadInput {
	network?: SerializedNetwork
	path?: string
	/** The participant implementation this setup runs on; omitted ⇒ the World's default `'fast'`. */
	entity?: 'real' | 'fast'
	/** How the parties reach each other; omitted ⇒ the message medium. */
	medium?: Medium
	/** How a search runs on the record medium. */
	search?: SearchScenario
}

/** A command rejected by the host **before** it entered the command log (bad path, unreadable file): `seq -1`. */
function rejected(cmd: Command['cmd'], issuer: Issuer, error: string): CommandResult {
	return { ok: false, seq: -1, issuer, cmd, error }
}

/** One running simulation plus the host's disk + dispatch plumbing. Construct once per server process. */
export class WorldHost {
	private readonly world: World
	private readonly queue = new DispatchQueue()
	/** The "world changed" listeners (the websocket's per-client broadcast). Fired in-lane by {@link emit}. */
	private readonly listeners = new Set<(result: CommandResult) => void>()

	constructor(private readonly options: WorldHostOptions) {
		// The fast entity: the World runs the message medium, which the record-only real entity does not.
		this.world = new World(options.versions, 'fast')
		// The out dir is host-controlled (resolved within the root by the caller); create it up front so a first
		// `save` never fails for a missing directory.
		mkdirSync(options.outDir, { recursive: true })
	}

	/**
	 * Dispatch a plain command through the serialising queue (the core tags it with `issuer` + a `seq` and logs
	 * it), then {@link emit} the result **inside the same queue lane**, before the lane settles. Emitting in-lane
	 * — not after `await dispatch(...)` resolves — is what guarantees the broadcast for `seq N` reaches every
	 * listener before the dispatch of `seq N+1` begins, so all websocket clients observe commands in strict `seq`
	 * order. `load`/`save`/`setupFromFile` route through here too, so an MCP-driven command broadcasts to viewers.
	 */
	dispatch(command: Command, issuer: Issuer): Promise<CommandResult> {
		return this.queue.run(async () => {
			const result = await this.world.dispatch(command, issuer)
			this.emit(result)
			return result
		})
	}

	/** Notify every registered listener of one applied command, synchronously, inside the dispatch lane. */
	private emit(result: CommandResult): void {
		for (const listener of this.listeners) {
			listener(result)
		}
	}

	/**
	 * Register a "world changed" listener, returning an unsubscribe. The listener fires once per applied command,
	 * in `seq` order, **inside** the dispatch lane — so it must be **non-blocking** and must **never dispatch**
	 * (dispatching from a listener would deadlock the single-lane queue). The websocket server uses {@link attach}
	 * (which also captures a snapshot atomically); this plain subscribe stays exposed for other observers.
	 */
	onChange(listener: (result: CommandResult) => void): () => void {
		this.listeners.add(listener)
		return () => {
			this.listeners.delete(listener)
		}
	}

	/**
	 * A read-only {@link WorldSnapshot} captured **through the queue**, so it reflects a *settled* state — never
	 * an interleaved half of an in-flight re-run. (A non-async arrow returning an already-resolved promise, to
	 * keep the `require-await` lint clean — the capture itself is synchronous.)
	 */
	snapshot(): Promise<WorldSnapshot> {
		return this.queue.run(() => Promise.resolve(this.world.snapshot()))
	}

	/**
	 * Atomically capture a snapshot **and** register a live listener in **one** queue lane — the combo the
	 * websocket server uses on connect. Because the lane is exclusive, every command either completes before the
	 * capture (and is in the snapshot, so the new listener won't re-receive it) or runs after registration (not
	 * in the snapshot, delivered as the next applied event). No gap, no duplicate: that is what makes
	 * "snapshot + live stream" consistent for a client attaching mid-run. Returns the snapshot and a `detach`.
	 */
	attach(listener: (result: CommandResult) => void): Promise<{ snapshot: WorldSnapshot; detach: () => void }> {
		return this.queue.run(() => {
			const snapshot = this.world.snapshot()
			this.listeners.add(listener)
			return Promise.resolve({
				snapshot,
				detach: () => {
					this.listeners.delete(listener)
				},
			})
		})
	}

	/** The command log so far (seq + issuer + cmd). The snapshot/event-log tail reads this. */
	log(): CommandLogEntry[] {
		return this.world.log()
	}

	/**
	 * Install a network from a `load` tool input: an inline serialised network, or a `path` the host reads from
	 * disk (confined to the root). A bad path, an unreadable file, or malformed JSON comes back as an `ok:false`
	 * result (seq `-1`), not a throw, so an agent can recover.
	 */
	async load(input: LoadInput, issuer: Issuer): Promise<CommandResult> {
		let network: SerializedNetwork
		try {
			network = this.resolveNetwork(input)
		} catch (error) {
			return rejected('load', issuer, (error as Error).message)
		}
		return this.dispatch({ cmd: 'load', network, entity: input.entity, medium: input.medium, search: input.search }, issuer)
	}

	/** Resolve a {@link LoadInput} to the serialised network to load (throws on a bad/ambiguous input). */
	private resolveNetwork(input: LoadInput): SerializedNetwork {
		if (input.network !== undefined && input.path !== undefined) {
			throw new Error('load takes either `network` (inline) or `path` (a file), not both')
		}
		if (input.network !== undefined) {
			return input.network
		}
		if (input.path !== undefined) {
			const abs = resolveWithinRoot(this.options.root, input.path)
			return JSON.parse(readFileSync(abs, 'utf8')) as SerializedNetwork
		}
		throw new Error('load needs either `network` (inline) or `path` (a file)')
	}

	/**
	 * Run a `save` command and persist its bytes to the out dir, returning path references (plus inline content
	 * for artifacts up to {@link SAVE_INLINE_MAX_BYTES}). The core returns the bytes; only the host writes disk.
	 * A `save` the core refuses (nothing discovered yet) comes back as the core's `ok:false` + reason.
	 */
	async save(what: 'trace' | 'metrics' | 'both', issuer: Issuer): Promise<SaveToolResult> {
		const result = await this.dispatch({ cmd: 'save', what }, issuer)
		if (!result.ok || result.saved === undefined) {
			return { ok: result.ok, seq: result.seq, issuer: result.issuer, cmd: 'save', error: result.error }
		}
		try {
			const saved: { trace?: SavedArtifact; metrics?: SavedArtifact } = {}
			if (result.saved.trace !== undefined) {
				saved.trace = this.writeArtifact(`trace-seq${result.seq}.ndjson`, result.saved.trace)
			}
			if (result.saved.metrics !== undefined) {
				saved.metrics = this.writeArtifact(`metrics-seq${result.seq}.json`, result.saved.metrics)
			}
			return { ok: true, seq: result.seq, issuer: result.issuer, cmd: 'save', saved }
		} catch (error) {
			return { ok: false, seq: result.seq, issuer: result.issuer, cmd: 'save', error: `save wrote no file: ${(error as Error).message}` }
		}
	}

	/** Write one save artifact to the out dir; inline its content only when it is at most {@link SAVE_INLINE_MAX_BYTES}. */
	private writeArtifact(name: string, content: string): SavedArtifact {
		const path = join(this.options.outDir, name)
		writeFileSync(path, content)
		const bytes = Buffer.byteLength(content, 'utf8')
		const artifact: SavedArtifact = { path, bytes }
		if (bytes <= SAVE_INLINE_MAX_BYTES) {
			artifact.content = content
		}
		return artifact
	}

	/**
	 * Install the startup `--setup <path>` world (host-initiated ⇒ issuer `'cli'`). Reads the file (confined to
	 * the root), classifies it ({@link setupCommandFromJson}), and dispatches the one install command. A population
	 * recipe additionally reads its `populations/` + `profiles/` files through the injected {@link readJson} (all
	 * confined to the root) and is validated before any world is built. Throws on a bad path / unreadable file /
	 * unrecognised shape / invalid population, so the server fails fast at boot with a clear message.
	 */
	async setupFromFile(path: string): Promise<CommandResult> {
		const abs = resolveWithinRoot(this.options.root, path)
		const command = setupCommandFromJson(this.readJson(abs), { root: this.options.root, readJson: (p) => this.readJson(p) })
		return this.dispatch(command, 'cli')
	}

	/** Read and JSON-parse a file at an already-root-confined absolute path (the population resolver's disk access). */
	private readJson(absPath: string): unknown {
		return JSON.parse(readFileSync(absPath, 'utf8'))
	}
}
