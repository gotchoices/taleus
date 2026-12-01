/**
 * `world` — a Node CLI that drives ONE tallysim {@link World} through a **command script**, tagging every
 * command `issuer: 'cli'`. It is the single-world scriptable **client** on the command set: the same
 * {@link Command} vocabulary the MCP host (`tallysim-server`) and the viewer's future live worker drive, but
 * fed from a script file instead of a live transport. So a scripted run here and the same commands over MCP
 * exercise the identical engine — only the logged issuer tag differs (`'cli'` vs `'agent'`); the saved trace
 * bytes are identical.
 *
 * ── It owns disk, the way the host does ───────────────────────────────────────────────────────────────────
 * The core `World` never touches the filesystem (`generate`/`load` take data, `save` returns bytes). This CLI
 * is the host here: it reads any `load { path }`'s serialised-network file and writes each `save`'s bytes to
 * the out dir, using the host's artifact naming (`trace-seq<seq>.ndjson` / `metrics-seq<seq>.json`), printing
 * the written path(s) in place of the inline bytes so a multi-megabyte trace never floods stdout.
 *
 * ── One attempt — NOT a batch recorder ────────────────────────────────────────────────────────────────────
 * This drives exactly ONE payment attempt at a time (the `World`'s core). Multi-query batch recording — many
 * queries over one shared sim, with full scenario provenance and whole-origin self-voting — is `cli/trace.ts`'s
 * job, not this. `trace` sits with the many-worlds batch CLIs (`sweep`/`simulate`/`consensus`); this CLI, the
 * MCP host and the live viewer all sit on the single-`World` command set. See `docs/design.md` § Control.
 *
 * ── Script format ─────────────────────────────────────────────────────────────────────────────────────────
 * The script file is either a JSON **array** of command objects (trimmed content starts with `[`) or **NDJSON**
 * (one command object per non-blank line) — parsed with full `JSON.parse` throughout, never a hand-rolled
 * parser. Each element is a {@link Command}, plus one CLI-only convenience shape `{ cmd: 'load', path: <file> }`:
 * the CLI reads that serialised-network JSON and dispatches the inline `{ cmd: 'load', network }` (the core
 * `load` takes an inline {@link SerializedNetwork}, not a path — the host/CLI owns disk, mirroring the host's
 * `load`).
 *
 * **Fail-fast:** on the first `ok: false` the CLI prints that result, writes a `world: <error>` line to stderr,
 * and exits 1 — a cascading `proceed`-after-failed-`discover` is noise, so the run stops at the first failure.
 *
 * Like `cli/trace.ts` / `cli/sweep.ts`, it is the Node-only area: excluded from the neutral build
 * (`tsconfig.build.json`) and the `no-node-globals` guard, and compiled with node types by `tsconfig.cli.json`.
 *
 * Usage:
 *   node dist/cli/world.js <script.(nd)json> [--out <dir>]
 *   yarn workspace tallysim world <script.(nd)json> [--out <dir>]
 *
 * With no `--out`, `save` artifacts land in the current working directory.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type Command, type CommandResult, type SerializedNetwork, World } from '../index.js'
// DIRECT import (not via the neutral `../index.js` barrel): this Node-only CLI registers the real entity so a
// World built on `'real'` resolves it, emitting `register-real.ts` → `real-entity.ts` → `real-strand.ts` into the
// CLI build. The barrel must NOT re-export these, or taleus-core would leak into the browser bundle.
import { registerRealEntity } from '../sim/register-real.js'
import { packageVersions } from './trace.js'

// Register the real entity at module load so the default `new World(packageVersions(), 'real')` below resolves it
// (idempotent — re-registers the same instance). A script's `generate`/`load` may still name `entity: 'fast'`.
registerRealEntity()

/** A script element: any {@link Command}, plus the CLI-only `load { path }` convenience (the CLI reads the file). */
export type ScriptCommand = Command | { cmd: 'load'; path: string }

export interface CliArgs {
	scriptPath: string
	/** Where `save` artifacts are written (default: the process cwd). */
	outDir: string
}

export const USAGE = 'usage: world <script.(nd)json> [--out <dir>]'

/** Parse `argv` (without the leading `node script` entries). Throws with a usage message on bad input. */
export function parseArgs(argv: string[]): CliArgs {
	let scriptPath: string | undefined
	let outDir: string | undefined
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--out') {
			const value = argv[++i]
			if (value === undefined) {
				throw new Error('--out needs a directory')
			}
			outDir = value
		} else if (arg.startsWith('--')) {
			throw new Error(`unknown flag "${arg}"`)
		} else if (scriptPath === undefined) {
			scriptPath = arg
		} else {
			throw new Error(`unexpected argument "${arg}"`)
		}
	}
	if (scriptPath === undefined) {
		throw new Error('missing <script.(nd)json>')
	}
	return { scriptPath, outDir: outDir ?? process.cwd() }
}

/**
 * Parse a script's text into its command list. Trimmed content starting with `[` is parsed as one JSON array;
 * anything else is NDJSON — one `JSON.parse` per non-blank line, with the line number added to a syntax error.
 * Full `JSON.parse` throughout (no hand-rolled parser). An empty/whitespace-only script is an empty list.
 */
export function parseScript(text: string): ScriptCommand[] {
	const trimmed = text.trim()
	if (trimmed === '') {
		return []
	}
	if (trimmed.startsWith('[')) {
		const parsed = JSON.parse(trimmed) as unknown
		if (!Array.isArray(parsed)) {
			throw new Error('script: top-level JSON is not an array of commands')
		}
		return parsed as ScriptCommand[]
	}
	const commands: ScriptCommand[] = []
	const lines = text.split('\n')
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim()
		if (line === '') {
			continue
		}
		try {
			commands.push(JSON.parse(line) as ScriptCommand)
		} catch (error) {
			throw new Error(`script: malformed JSON on line ${i + 1}: ${(error as Error).message}`, { cause: error })
		}
	}
	return commands
}

/** The disk the CLI owns: reading a `load { path }`'s network, writing a `save`'s bytes. Injected so `runScript` unit-tests with an in-memory io. */
export interface ScriptIo {
	/** Read + parse a serialised-network JSON file (for the `load { path }` convenience). */
	readNetwork(path: string): SerializedNetwork
	/** Write one save artifact under the out dir and return the path it was written at. */
	writeArtifact(name: string, content: string): string
}

/** One dispatched command's record: its {@link CommandResult}, plus the paths a `save` wrote (absent otherwise). */
export interface ScriptStep {
	result: CommandResult
	written?: { trace?: string; metrics?: string }
}

/** Resolve a {@link ScriptCommand} into the core {@link Command} to dispatch (reading a `load { path }`'s file via `io`). */
function resolveCommand(command: ScriptCommand, io: ScriptIo): Command {
	if (command.cmd === 'load' && 'path' in command) {
		return { cmd: 'load', network: io.readNetwork(command.path) }
	}
	return command
}

/** Write a `save` result's bytes to the out dir with the host's naming, returning the written path(s). */
function writeSaved(saved: { trace?: string; metrics?: string }, seq: number, io: ScriptIo): { trace?: string; metrics?: string } {
	const written: { trace?: string; metrics?: string } = {}
	if (saved.trace !== undefined) {
		written.trace = io.writeArtifact(`trace-seq${seq}.ndjson`, saved.trace)
	}
	if (saved.metrics !== undefined) {
		written.metrics = io.writeArtifact(`metrics-seq${seq}.json`, saved.metrics)
	}
	return written
}

/**
 * Drive `commands` through `world`, tagging every command `issuer: 'cli'`, resolving `load { path }` and
 * writing `save` bytes through `io`. Returns one {@link ScriptStep} per command actually dispatched. Fail-fast:
 * stops at (and includes) the first `ok: false` step — the caller decides the exit code. A `load { path }`
 * whose file cannot be read stops the run too, reported as an `ok: false` step at `seq: -1` (never dispatched).
 */
export async function runScript(world: World, commands: readonly ScriptCommand[], io: ScriptIo): Promise<ScriptStep[]> {
	const steps: ScriptStep[] = []
	for (const command of commands) {
		let dispatchCommand: Command
		try {
			dispatchCommand = resolveCommand(command, io)
		} catch (error) {
			steps.push({ result: { ok: false, seq: -1, issuer: 'cli', cmd: command.cmd, error: (error as Error).message } })
			break
		}
		const result = await world.dispatch(dispatchCommand, 'cli')
		const step: ScriptStep = { result }
		if (result.ok && result.cmd === 'save' && result.saved !== undefined) {
			step.written = writeSaved(result.saved, result.seq, io)
		}
		steps.push(step)
		if (!result.ok) {
			break
		}
	}
	return steps
}

/** The JSON line printed for one step: the result, but with a `save`'s inline bytes replaced by the written path(s). */
function printable(step: ScriptStep): unknown {
	if (step.written === undefined) {
		return step.result
	}
	const { saved: _saved, ...rest } = step.result
	return { ...rest, saved: step.written }
}

async function main(): Promise<void> {
	let args: CliArgs
	try {
		args = parseArgs(process.argv.slice(2))
	} catch (error) {
		process.stderr.write(`world: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	}
	let commands: ScriptCommand[]
	try {
		commands = parseScript(readFileSync(args.scriptPath, 'utf8'))
	} catch (error) {
		process.stderr.write(`world: ${(error as Error).message}\n`)
		process.exit(1)
	}
	mkdirSync(args.outDir, { recursive: true })
	const io: ScriptIo = {
		readNetwork: (path) => JSON.parse(readFileSync(path, 'utf8')) as SerializedNetwork,
		writeArtifact: (name, content) => {
			const dest = join(args.outDir, name)
			writeFileSync(dest, content)
			return dest
		},
	}
	// Default to the real (taleus-core) participant — correctness first; a script's `generate`/`load` may name
	// `entity: 'fast'` for a large network that cannot answer bad-actor faults.
	const world = new World(packageVersions(), 'real')
	const steps = await runScript(world, commands, io)
	for (const step of steps) {
		process.stdout.write(`${JSON.stringify(printable(step))}\n`)
	}
	const last = steps[steps.length - 1]
	if (last !== undefined && !last.result.ok) {
		process.stderr.write(`world: ${last.result.error ?? 'command failed'}\n`)
		process.exit(1)
	}
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`world: ${(error as Error).message}\n`)
		process.exit(1)
	})
}
