#!/usr/bin/env node
/**
 * The `tallysim-server` executable: an always-on MCP server over stdio that lets an AI agent drive one
 * {@link WorldHost} simulation by tool calls, plus — with `--ws-port` — a websocket transport over the **same**
 * host so a browser viewer (or any number of clients) can watch and drive that one world live. It wires the
 * Node-specific pieces the host and the tool surface deliberately avoid — argv, path resolution, the transports,
 * and process-signal shutdown — and nothing else. See `README.md` and `docs/design.md` § Control / the host.
 *
 * Flow: parse flags → resolve the root (absolute) and the out dir (within the root) → build the host with the
 * resolved package versions → install the optional `--setup` world (fail-fast at boot on a bad file) → open the
 * optional `--ws-port` websocket transport (fail-fast on a taken port, **before** stdio) → build the MCP server
 * and connect it to stdio. The stdio transport ends the process on stdin EOF (a client's clean close) — and when
 * a ws listener is holding the event loop open, the server's `onclose` closes it too so the process still exits.
 * A SIGTERM/SIGINT handler closes **both** transports for the same clean exit. Omitting `--ws-port` is MCP-only.
 *
 * `--no-stdio` (requires `--ws-port`, enforced in `cli-args.ts`) skips the MCP/stdio transport entirely — a bare
 * terminal run (`yarn sim:server`) has no MCP client on the other end of stdin, so the stdio transport must never
 * be attached to it; the websocket listener alone then keeps the process alive, and SIGTERM/SIGINT closes it.
 */

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { CommandResult } from 'tallysim'
import { parseServerArgs, USAGE } from './cli-args.js'
import { buildMcpServer } from './mcp-server.js'
import { resolveWithinRoot } from './paths.js'
import { packageVersions } from './versions.js'
import { WorldHost } from './world-host.js'
import { buildWsServer } from './ws-server.js'

/** Parse flags, build the host + server, and connect stdio (plus the optional websocket). Resolves once running. */
async function main(): Promise<void> {
	const args = parseServerArgs(process.argv.slice(2))
	if (args.help) {
		// Help is the one thing printed to stdout; the server itself speaks MCP on stdout, so nothing else does.
		process.stdout.write(`${USAGE}\n`)
		return
	}
	const root = resolve(args.root)
	const outDir = resolveWithinRoot(root, args.outDir)
	const host = new WorldHost({ root, outDir, versions: packageVersions() })
	if (args.setupPath !== undefined) {
		// Fail-fast at boot: a bad setup file throws here (before any client attaches) with a clear message.
		const result = await host.setupFromFile(args.setupPath)
		reportSetupHealth(result)
	}
	// Open the websocket transport first (if requested) so a taken port fails fast at boot with a clear message,
	// before the MCP stdio transport attaches. Omitting --ws-port keeps the byte-for-byte MCP-only behaviour.
	const wsHandle = args.wsPort !== undefined ? await buildWsServer(host, { port: args.wsPort }) : undefined

	if (args.noStdio && wsHandle !== undefined) {
		// ws-only: no MCP server, no stdio transport. The ws listener alone keeps the process alive.
		const shutdown = (): void => {
			void wsHandle.close()
		}
		process.once('SIGTERM', shutdown)
		process.once('SIGINT', shutdown)
		return
	}

	const server = buildMcpServer(host)
	const transport = new StdioServerTransport()
	// A clean shutdown on a terminating signal: close BOTH transports. Closing the MCP server ends stdio (→ the
	// process can exit); closing the ws handle frees the listener that would otherwise hold the event loop open.
	const shutdown = (): void => {
		void server.close()
		if (wsHandle !== undefined) {
			void wsHandle.close()
		}
	}
	process.once('SIGTERM', shutdown)
	process.once('SIGINT', shutdown)
	await server.connect(transport)
	// stdin EOF (a client's clean MCP close) fires the server's onclose; with a ws listener holding the event
	// loop open, the process would otherwise never exit, so close the ws handle on that path too. Set after
	// connect, which replaces any callbacks already on the transport.
	if (wsHandle !== undefined) {
		server.server.onclose = (): void => {
			void wsHandle.close()
		}
	}
}

/**
 * Write the profiled generator's health report (a population `--setup`) to **stderr** — stdout is the MCP
 * channel, so a diagnostic must never go there. A population whose preferences could not all be wired, or whose
 * money flows do not close into a circle, is still a valid, loadable world (the generator proceeds and reports),
 * so this is a *notice*, not a failure: a human running the server sees "mix does not close: …" without it
 * blocking boot. The other setup shapes carry no report and print nothing. Surfacing the report into a live
 * event stream / metrics is the trading run's concern; this exposes it, it does not swallow it.
 */
function reportSetupHealth(result: CommandResult): void {
	const report = result.setup?.report
	if (report === undefined) {
		return
	}
	if (report.unmetPreferences.length > 0) {
		const lines = report.unmetPreferences.map((p) => `  ${p.profile} → ${p.withProfile} (${p.direction}): wired ${p.wired}/${p.requested}`)
		process.stderr.write(`tallysim-server: population setup has unmet partner preferences:\n${lines.join('\n')}\n`)
	}
	if (!report.flowClosure.closes) {
		process.stderr.write(`tallysim-server: population setup's money flows do not close: ${report.flowClosure.drainingProfiles.join(', ')} drain (no return path)\n`)
	}
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`tallysim-server: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	})
}
