/**
 * Parse the `tallysim-server` command-line flags into a plain {@link ServerArgs}. This is pure string parsing
 * — it does **no** disk work and resolves no paths (that is `bin.ts`'s job, via `resolveWithinRoot`), so it is
 * unit-testable with a plain `argv` array. The flags:
 *
 * - `--root <dir>`  — the disk root every tool path is confined to (default: the process cwd).
 * - `--out <dir>`   — where `save` writes its files (default: the root; resolved within the root by `bin.ts`).
 * - `--setup <path>` — a startup world to install before any client attaches (a serialised network, a scenario,
 *   or a generator recipe — see `setup-file.ts`).
 * - `--ws-port <n>` — also open a websocket transport on this TCP port (alongside MCP/stdio) so a browser viewer
 *   — or any number of clients — can attach to the one running world live (see `ws-server.ts`). Omitted ⇒
 *   MCP-only (headless). `0` binds an ephemeral port (used by tests).
 * - `--help` / `-h` — print usage and exit without starting the server.
 */

/** The parsed server flags. `root`/`outDir` are the raw strings (relative or absolute); `bin.ts` resolves them. */
export interface ServerArgs {
	/** The disk root (raw, default cwd); `bin.ts` resolves it to an absolute path. */
	root: string
	/** Where `save` writes (raw, default = `root`); `bin.ts` resolves it within the root. */
	outDir: string
	/** An optional startup `--setup` world file (raw path, resolved within the root at boot). */
	setupPath?: string
	/** The optional websocket port (`--ws-port`); when set, `bin.ts` also opens the websocket transport. */
	wsPort?: number
	/** `true` when `--help`/`-h` was passed: print usage and do not start the server. */
	help: boolean
}

/** The usage line printed by `--help` and on a parse error. */
export const USAGE = 'usage: tallysim-server [--root <dir>] [--out <dir>] [--setup <path>] [--ws-port <n>] [--help]'

/** Take the value following a flag, throwing a clear error when it is missing. */
function takeValue(flag: string, value: string | undefined): string {
	if (value === undefined) {
		throw new Error(`${flag} needs a value`)
	}
	return value
}

/** Take the value following a flag and parse it as a port number, rejecting a non-numeric value clearly. */
function takePort(flag: string, value: string | undefined): number {
	const port = Number(takeValue(flag, value))
	if (Number.isNaN(port)) {
		throw new Error(`${flag} needs a numeric port`)
	}
	return port
}

/** Parse `argv` (already stripped of the leading `node script` entries). Throws with a clear message on bad input. */
export function parseServerArgs(argv: string[]): ServerArgs {
	let root: string | undefined
	let outDir: string | undefined
	let setupPath: string | undefined
	let wsPort: number | undefined
	let help = false
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		switch (arg) {
			case '--root': {
				root = takeValue(arg, argv[++i])
				break
			}
			case '--out': {
				outDir = takeValue(arg, argv[++i])
				break
			}
			case '--setup': {
				setupPath = takeValue(arg, argv[++i])
				break
			}
			case '--ws-port': {
				wsPort = takePort(arg, argv[++i])
				break
			}
			case '--help':
			case '-h': {
				help = true
				break
			}
			default: {
				throw new Error(`unknown argument "${arg}"`)
			}
		}
	}
	const resolvedRoot = root ?? process.cwd()
	return { root: resolvedRoot, outDir: outDir ?? resolvedRoot, setupPath, wsPort, help }
}
