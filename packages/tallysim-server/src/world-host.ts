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
 *   the startup setup tags `'cli'`; 8.24's websocket tags `'viewer'`). The core logs it; the host never infers it.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Command, type CommandLogEntry, type CommandResult, type Issuer, type SerializedNetwork, World, type WorldVersions } from 'tallysim'
import { DispatchQueue } from './dispatch-queue.js'
import { resolveWithinRoot } from './paths.js'
import { setupCommandFromJson } from './setup-file.js'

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

/** A `load` tool input: either an inline serialised network or a disk `path` (not both). */
export interface LoadInput {
	network?: SerializedNetwork
	path?: string
}

/** A command rejected by the host **before** it entered the command log (bad path, unreadable file): `seq -1`. */
function rejected(cmd: Command['cmd'], issuer: Issuer, error: string): CommandResult {
	return { ok: false, seq: -1, issuer, cmd, error }
}

/** One running simulation plus the host's disk + dispatch plumbing. Construct once per server process. */
export class WorldHost {
	private readonly world: World
	private readonly queue = new DispatchQueue()

	constructor(private readonly options: WorldHostOptions) {
		this.world = new World(options.versions)
		// The out dir is host-controlled (resolved within the root by the caller); create it up front so a first
		// `save` never fails for a missing directory.
		mkdirSync(options.outDir, { recursive: true })
	}

	/** Dispatch a plain command through the serialising queue (the core tags it with `issuer` + a `seq` and logs it). */
	dispatch(command: Command, issuer: Issuer): Promise<CommandResult> {
		return this.queue.run(() => this.world.dispatch(command, issuer))
	}

	/** The command log so far (seq + issuer + cmd). The 8.24 snapshot/event-log tail reads this. */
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
		return this.dispatch({ cmd: 'load', network }, issuer)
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
	 * the root), classifies it ({@link setupCommandFromJson}), and dispatches the one install command. Throws on
	 * a bad path / unreadable file / unrecognised shape, so the server fails fast at boot with a clear message.
	 */
	async setupFromFile(path: string): Promise<CommandResult> {
		const abs = resolveWithinRoot(this.options.root, path)
		const command = setupCommandFromJson(JSON.parse(readFileSync(abs, 'utf8')))
		return this.dispatch(command, 'cli')
	}
}
