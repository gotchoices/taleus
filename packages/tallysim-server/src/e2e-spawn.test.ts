/**
 * The named end-to-end test: a real child process running the BUILT `dist/bin.js`, driven over real stdio by
 * an MCP {@link Client}. This is the fidelity check — it exercises the actual executable, the stdio transport,
 * JSON-over-the-wire argument/result passing, and process shutdown — where the in-memory suite
 * (`mcp-server.test.ts`) is the fast, authoritative logic check against source.
 *
 * ── Stale-build caveat (also in the README) ──────────────────────────────────────────────────────────────
 * `beforeAll` rebuilds THIS package (`tsc -p tsconfig.build.json`) so `dist/bin.js` is fresh against the
 * current server source. It does NOT rebuild `tallysim`/`tallynet`: the spawned child resolves those via their
 * built `dist/` (package `exports`), so after any change to `tallysim` source you must `yarn build`
 * (topological) before this suite, or the child runs a stale engine. `yarn build && yarn test` (the package's
 * and the root's validation path) does exactly that.
 *
 * Three cases: (1) the happy path to a committed payment over real stdio; (2) determinism — the same tool
 * sequence (with an injected fault) run twice in two separately spawned servers yields byte-identical saved
 * trace + metrics content; (3) clean shutdown — `client.close()` (stdin EOF) exits the child promptly, no leak.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { CommandResult, PaymentAnswer, SerializedNetwork } from 'tallysim'
import type { SaveToolResult } from './world-host.js'

const requireFromHere = createRequire(import.meta.url)
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const binPath = join(packageRoot, 'dist', 'bin.js')
const buildTsconfig = join(packageRoot, 'tsconfig.build.json')

/** Tmp roots created per test (each spawn gets its own), removed in afterEach. */
const tmpDirs: string[] = []
/** Live transports to tear down if a test throws mid-way (a clean test closes its own client). */
const openClients: Client[] = []

/** Rebuild `dist/bin.js` from the current source so the spawned child is never stale against this suite. */
beforeAll(() => {
	execFileSync(process.execPath, [requireFromHere.resolve('typescript/bin/tsc'), '-p', buildTsconfig], { stdio: 'inherit' })
}, 120000)

afterEach(async () => {
	for (const client of openClients.splice(0)) {
		await client.close()
	}
	for (const dir of tmpDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true })
	}
})

/** A square tally with equal credit limits in both directions. */
function tally(stock: number, foil: number, limit = 100): SerializedNetwork['tallies'][number] {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** The diamond: A(0)→D(3) routes two disjoint ways; plan 0 A→B→D (interior entity 1). */
function diamond(): SerializedNetwork {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

/**
 * Spawn `dist/bin.js` as a child over stdio, its root + out under a fresh tmp dir. Returns the connected
 * client + transport. When `setupNetwork` is given, it is written as a serialised-network file inside the root
 * and passed as `--setup`, so the child comes up with that world already loaded (the boot path).
 */
async function spawnServer(setupNetwork?: SerializedNetwork): Promise<{ client: Client; transport: StdioClientTransport }> {
	const root = mkdtempSync(join(tmpdir(), 'tallysim-server-e2e-'))
	tmpDirs.push(root)
	const extraArgs: string[] = []
	if (setupNetwork !== undefined) {
		const setupPath = join(root, 'setup.json')
		writeFileSync(setupPath, JSON.stringify(setupNetwork))
		extraArgs.push('--setup', setupPath)
	}
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [binPath, '--root', root, '--out', join(root, 'out'), ...extraArgs],
		stderr: 'pipe',
	})
	const client = new Client({ name: 'tallysim-server-e2e', version: '0.0.0-test' })
	await client.connect(transport)
	openClients.push(client)
	return { client, transport }
}

/** Call a tool over the wire and parse its single text result block. */
async function call(client: Client, name: string, args?: Record<string, unknown>): Promise<unknown> {
	const res = await client.callTool(args === undefined ? { name } : { name, arguments: args })
	const content = res.content as CallToolResult['content']
	const block = content[0]
	if (block.type !== 'text') {
		throw new Error(`expected a text result block, got "${block.type}"`)
	}
	return JSON.parse(block.text)
}

/**
 * Drive one deterministic fault sequence on a freshly-spawned server and return the saved trace + metrics
 * content: load the diamond → pay 0→3 → discover → cut the taken route's final tally at `fromTime:0` →
 * proceed (plan 0, the cut route) → save both. The attempt settles identically every run, so two runs' saved
 * bytes must match. Closes its own client (the clean-shutdown teardown path) before returning.
 */
async function runFaultSequence(): Promise<{ trace: string; metrics: string }> {
	const { client } = await spawnServer()
	await call(client, 'load', { network: diamond() })
	await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
	await call(client, 'discover')
	await call(client, 'inject_fault', { target: { tally: 1 }, kind: 'cut-link', fromTime: 0 })
	const settled = (await call(client, 'proceed')) as CommandResult
	expect(settled.settled?.outcome).not.toBe('commit')
	const saved = (await call(client, 'save', { what: 'both' })) as SaveToolResult
	await client.close()
	openClients.splice(openClients.indexOf(client), 1)
	const trace = saved.saved?.trace?.content
	const metrics = saved.saved?.metrics?.content
	if (trace === undefined || metrics === undefined) {
		throw new Error('expected inline trace + metrics content for the tiny net')
	}
	return { trace, metrics }
}

describe('MCP server end-to-end (spawned child over stdio)', () => {
	it('drives a committed payment over real stdio', async () => {
		const { client } = await spawnServer()
		expect((await call(client, 'load', { network: diamond() }) as CommandResult).ok).toBe(true)
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		const discovered = (await call(client, 'discover')) as CommandResult
		expect(discovered.discovered?.found).toBe(true)

		const settled = (await call(client, 'proceed')) as CommandResult
		expect(settled.settled?.outcome).toBe('commit')

		const payment = (await call(client, 'query', { what: 'payment' })) as CommandResult
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit')
	})

	it('boots with a --setup world already loaded: a payment routes without an explicit load', async () => {
		// The boot path: bin.ts reads the --setup file, classifies it, and dispatches the install before the
		// client attaches. So start_payment/discover work immediately, with no load tool call.
		const { client } = await spawnServer(diamond())
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		const discovered = (await call(client, 'discover')) as CommandResult
		expect(discovered.discovered?.found).toBe(true)
		expect(((await call(client, 'proceed')) as CommandResult).settled?.outcome).toBe('commit')
	})

	it('is deterministic across two separately spawned servers: byte-identical saved trace + metrics', async () => {
		const first = await runFaultSequence()
		const second = await runFaultSequence()
		expect(first.trace).toBe(second.trace)
		expect(first.metrics).toBe(second.metrics)
	})

	it('the repo-root .mcp.json points tallysim-server at the freshly-built bin', () => {
		// The wiring an agent relies on: `.mcp.json`'s tallysim-server entry must launch exactly the bin this
		// suite's beforeAll just built. Catches a broken path (renamed bin, wrong package dir) before an agent hits it.
		const mcpConfigPath = join(packageRoot, '..', '..', '.mcp.json')
		const config = JSON.parse(readFileSync(mcpConfigPath, 'utf8')) as {
			mcpServers?: Record<string, { command?: string; args?: string[] }>
		}
		const entry = config.mcpServers?.['tallysim-server']
		expect(entry).toBeDefined()
		expect(entry?.command).toBe('node')
		expect(entry?.args).toHaveLength(1)
		// The single arg is repo-root-relative; resolved against the repo root it must be this suite's built bin.
		const repoRoot = join(packageRoot, '..', '..')
		expect(join(repoRoot, entry?.args?.[0] ?? '')).toBe(binPath)
		expect(existsSync(binPath)).toBe(true) // fresh from beforeAll's build
	})

	it('shuts down cleanly on client.close(): the child exits via stdin EOF, no leak', async () => {
		const { client, transport } = await spawnServer()
		await call(client, 'discover') // a live round-trip, proving the child is serving before we close it.
		const pid = transport.pid
		expect(pid).not.toBeNull()

		const start = Date.now()
		await client.close()
		openClients.splice(openClients.indexOf(client), 1)
		// A clean stdin-EOF exit resolves close() in well under the transport's 2s SIGTERM window.
		expect(Date.now() - start).toBeLessThan(1900)
		// The child process is gone (kill(pid, 0) throws ESRCH when the pid no longer exists).
		expect(() => process.kill(pid as number, 0)).toThrow()
	})
})
