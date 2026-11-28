#!/usr/bin/env node
/**
 * The `tallysim-server` executable: an always-on MCP server over stdio that lets an AI agent drive one
 * {@link WorldHost} simulation by tool calls. It wires the Node-specific pieces the host and the tool surface
 * deliberately avoid — argv, path resolution, the stdio transport, and process-signal shutdown — and nothing
 * else. See `README.md` and `docs/design.md` § Control / the host.
 *
 * Flow: parse flags → resolve the root (absolute) and the out dir (within the root) → build the host with the
 * resolved package versions → install the optional `--setup` world (fail-fast at boot on a bad file) → build
 * the MCP server and connect it to stdio. The stdio transport ends the process on stdin EOF (a client's clean
 * close), and a SIGTERM/SIGINT handler closes the server for the same clean exit.
 */

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { parseServerArgs, USAGE } from './cli-args.js'
import { buildMcpServer } from './mcp-server.js'
import { resolveWithinRoot } from './paths.js'
import { packageVersions } from './versions.js'
import { WorldHost } from './world-host.js'

/** Parse flags, build the host + server, and connect stdio. Resolves once the server is connected and running. */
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
		await host.setupFromFile(args.setupPath)
	}
	const server = buildMcpServer(host)
	const transport = new StdioServerTransport()
	// A clean shutdown on a terminating signal: close the server (which closes the transport → the process ends).
	const shutdown = (): void => {
		void server.close()
	}
	process.once('SIGTERM', shutdown)
	process.once('SIGINT', shutdown)
	await server.connect(transport)
}

/** Run `main` only when executed as the entry script (not when imported by a test). */
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
	void main().catch((error: unknown) => {
		process.stderr.write(`tallysim-server: ${(error as Error).message}\n${USAGE}\n`)
		process.exit(1)
	})
}
