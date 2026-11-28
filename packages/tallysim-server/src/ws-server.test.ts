/**
 * The websocket transport, exercised over a **real loopback socket** on an ephemeral port (`buildWsServer` with
 * `port: 0`), with the browser-side client being Node's built-in global `WebSocket` — no `ws` client dependency,
 * no child process. The host is imported from source (same authoritative-logic stance as `mcp-server.test.ts`).
 *
 * Covers the ticket's named crossings: two ws clients on one world see each other's commands tagged
 * `issuer: 'viewer'` in `seq` order and converge on the same attempt; a client attaching mid-run gets a snapshot
 * that answers identically to one that watched from the start; an **agent (MCP) + viewer (ws)** pair drive the
 * **one** host and issuers are preserved end to end; a dropped client is removed cleanly and a reconnecting one
 * gets a fresh snapshot (not a replay); a malformed frame is an error reply that leaves the world untouched; and
 * a taken explicit port fails fast.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandResult, PaymentAnswer, SerializedNetwork } from 'tallysim'
import { buildMcpServer } from './mcp-server.js'
import type { ClientFrame, ServerFrame, WsServerHandle } from './ws-server.js'
import { buildWsServer } from './ws-server.js'
import { WorldHost } from './world-host.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

/** Resources torn down after each test: tmp dirs, ws server handles, ws clients, MCP clients. */
const tmpDirs: string[] = []
const wsHandles: WsServerHandle[] = []
const wsClients: TestClient[] = []
const mcpClients: Client[] = []

afterEach(async () => {
	for (const client of wsClients.splice(0)) {
		client.close()
	}
	for (const client of mcpClients.splice(0)) {
		await client.close()
	}
	for (const handle of wsHandles.splice(0)) {
		await handle.close()
	}
	for (const dir of tmpDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true })
	}
})

/** A host over a fresh tmp root (out dir under the root), tracked for teardown. */
function makeHost(): WorldHost {
	const dir = mkdtempSync(join(tmpdir(), 'tallysim-server-ws-'))
	tmpDirs.push(dir)
	return new WorldHost({ root: dir, outDir: join(dir, 'out'), versions: VERSIONS })
}

/** Start a ws transport for `host` on an ephemeral port, tracked for teardown. Returns the live handle. */
async function startWs(host: WorldHost): Promise<WsServerHandle> {
	const handle = await buildWsServer(host, { port: 0 })
	wsHandles.push(handle)
	return handle
}

/** A square tally between two entities with equal credit limits both directions. */
function tally(stock: number, foil: number, limit = 100): SerializedNetwork['tallies'][number] {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** The diamond: A(0)→D(3) routes two disjoint ways; plan 0 is A→B→D (interior entity 1). */
function diamond(): SerializedNetwork {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

/** A browser-side test client over the global WebSocket: collects every server frame; waits on predicates. */
class TestClient {
	/** Every frame received so far, in arrival order. */
	readonly frames: ServerFrame[] = []
	private readonly socket: WebSocket
	/** Hooks run on every inbound frame; a `waitFor` registers one and removes it on resolve/timeout. */
	private readonly hooks = new Set<() => void>()

	constructor(port: number) {
		this.socket = new WebSocket(`ws://127.0.0.1:${port}`)
		this.socket.addEventListener('message', (event) => {
			if (typeof event.data !== 'string') {
				return
			}
			this.frames.push(JSON.parse(event.data) as ServerFrame)
			for (const hook of [...this.hooks]) {
				hook()
			}
		})
	}

	/** Resolve once the socket is open (or reject on a connection error). */
	open(): Promise<void> {
		return new Promise((resolve, reject) => {
			this.socket.addEventListener('open', () => {
				resolve()
			}, { once: true })
			this.socket.addEventListener('error', () => {
				reject(new Error('ws client connection error'))
			}, { once: true })
		})
	}

	/** Send one client frame. */
	send(frame: ClientFrame): void {
		this.socket.send(JSON.stringify(frame))
	}

	/** Resolve once `predicate` over the collected frames holds (rejects after `timeoutMs`). */
	waitFor(predicate: (frames: ServerFrame[]) => boolean, timeoutMs = 2000): Promise<void> {
		return new Promise((resolve, reject) => {
			const hook = (): void => {
				if (!predicate(this.frames)) {
					return
				}
				this.hooks.delete(hook)
				clearTimeout(timer)
				resolve()
			}
			const timer = setTimeout(() => {
				this.hooks.delete(hook)
				reject(new Error(`timed out; frames so far: ${this.frames.map((frame) => frame.type).join(',')}`))
			}, timeoutMs)
			this.hooks.add(hook)
			hook()
		})
	}

	/** Close the underlying socket. */
	close(): void {
		this.socket.close()
	}
}

/** Open and connect a tracked test client to the given port. */
async function openClient(port: number): Promise<TestClient> {
	const client = new TestClient(port)
	wsClients.push(client)
	await client.open()
	return client
}

/** The applied-command frames a client collected, in order. */
function applied(frames: ServerFrame[]): Extract<ServerFrame, { type: 'applied' }>[] {
	return frames.filter((frame): frame is Extract<ServerFrame, { type: 'applied' }> => frame.type === 'applied')
}

/** A non-throwing `waitFor` predicate: has a snapshot frame arrived yet? */
function hasSnapshot(frames: ServerFrame[]): boolean {
	return frames.some((frame) => frame.type === 'snapshot')
}

/** The single snapshot frame a client received first (throws if absent). */
function snapshotOf(frames: ServerFrame[]): Extract<ServerFrame, { type: 'snapshot' }> {
	const frame = frames.find((f): f is Extract<ServerFrame, { type: 'snapshot' }> => f.type === 'snapshot')
	if (frame === undefined) {
		throw new Error('expected a snapshot frame')
	}
	return frame
}

/** Connect a real MCP client to a server over `host` via an in-memory transport pair (tracked for teardown). */
async function connectMcp(host: WorldHost): Promise<Client> {
	const server = buildMcpServer(host, '0.0.0-test')
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
	await server.connect(serverTransport)
	const client = new Client({ name: 'tallysim-server-ws-test', version: '0.0.0-test' })
	await client.connect(clientTransport)
	mcpClients.push(client)
	return client
}

/** Call an MCP tool and parse its single text result block. */
async function callTool(client: Client, name: string, args?: Record<string, unknown>): Promise<unknown> {
	const res = await client.callTool(args === undefined ? { name } : { name, arguments: args })
	const content = res.content as CallToolResult['content']
	const block = content[0]
	if (block.type !== 'text') {
		throw new Error(`expected a text result block, got "${block.type}"`)
	}
	return JSON.parse(block.text)
}

describe('websocket transport over one shared WorldHost', () => {
	it('lets two clients on one world see each other\'s commands tagged viewer, in seq order, and converge', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		const b = await openClient(port)
		// Both attach to an empty world: each gets one snapshot, no applied frames yet.
		await a.waitFor(hasSnapshot)
		await b.waitFor(hasSnapshot)

		// Drive the attempt across the two clients; await each broadcast on BOTH so the seq order is deterministic.
		const step = async (sender: TestClient, frame: ClientFrame, count: number): Promise<void> => {
			sender.send(frame)
			await a.waitFor((f) => applied(f).length >= count)
			await b.waitFor((f) => applied(f).length >= count)
		}
		await step(a, { type: 'command', command: { cmd: 'load', network: diamond() } }, 1)
		await step(a, { type: 'command', command: { cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 } }, 2)
		await step(b, { type: 'command', command: { cmd: 'discover' } }, 3)
		await step(a, { type: 'command', command: { cmd: 'proceed' } }, 4)
		await step(a, { type: 'command', command: { cmd: 'query', what: 'payment' } }, 5)
		await step(b, { type: 'command', command: { cmd: 'query', what: 'payment' } }, 6)

		const aApplied = applied(a.frames).map((frame) => ({ seq: frame.result.seq, issuer: frame.result.issuer, cmd: frame.result.cmd }))
		const bApplied = applied(b.frames).map((frame) => ({ seq: frame.result.seq, issuer: frame.result.issuer, cmd: frame.result.cmd }))
		// Both clients saw the same ordered stream, all tagged 'viewer'.
		expect(aApplied).toEqual(bApplied)
		expect(aApplied).toEqual([
			{ seq: 0, issuer: 'viewer', cmd: 'load' },
			{ seq: 1, issuer: 'viewer', cmd: 'startPayment' },
			{ seq: 2, issuer: 'viewer', cmd: 'discover' },
			{ seq: 3, issuer: 'viewer', cmd: 'proceed' },
			{ seq: 4, issuer: 'viewer', cmd: 'query' },
			{ seq: 5, issuer: 'viewer', cmd: 'query' },
		])
		// One shared world ⇒ the two final payment queries answer identically, both a committed attempt.
		const answers = applied(a.frames).filter((frame) => frame.result.cmd === 'query').map((frame) => frame.result.answer as PaymentAnswer)
		expect(answers[0]).toEqual(answers[1])
		expect(answers[0].outcome).toBe('commit')
	})

	it('hands a client attaching mid-run a snapshot that answers identically to one that watched from the start', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		await a.waitFor(hasSnapshot)

		const step = async (frame: ClientFrame, count: number): Promise<void> => {
			a.send(frame)
			await a.waitFor((f) => applied(f).length >= count)
		}
		await step({ type: 'command', command: { cmd: 'load', network: diamond() } }, 1)
		await step({ type: 'command', command: { cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 } }, 2)
		await step({ type: 'command', command: { cmd: 'discover' } }, 3)
		await step({ type: 'command', command: { cmd: 'query', what: 'payment' } }, 4)

		// A's live view of the attempt: the answer from its own `query payment` broadcast.
		const watchedAnswer = applied(a.frames).find((frame) => frame.result.cmd === 'query')?.result.answer as PaymentAnswer

		// B attaches now, mid-run: its snapshot must carry the same payment answer and the command log tail.
		const b = await openClient(port)
		await b.waitFor(hasSnapshot)
		const snapshot = snapshotOf(b.frames).snapshot
		expect(snapshot.network).toBeDefined()
		expect(snapshot.payment).toEqual(watchedAnswer)
		expect(snapshot.log.map((entry) => entry.cmd)).toEqual(['load', 'startPayment', 'discover', 'query'])
		expect(snapshot.log.every((entry) => entry.issuer === 'viewer')).toBe(true)
	})

	it('shares one world between an MCP agent and a ws viewer, preserving issuers end to end', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const agent = await connectMcp(host)
		const viewer = await openClient(port)
		await viewer.waitFor(hasSnapshot)

		// The agent drives setup + discovery over MCP (issuer 'agent'); the viewer sees each in its broadcast.
		expect(((await callTool(agent, 'load', { network: diamond() })) as CommandResult).ok).toBe(true)
		await callTool(agent, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		expect(((await callTool(agent, 'discover')) as CommandResult).discovered?.found).toBe(true)
		await viewer.waitFor((f) => applied(f).length >= 3)
		expect(applied(viewer.frames).map((frame) => frame.result.issuer)).toEqual(['agent', 'agent', 'agent'])
		expect(applied(viewer.frames).map((frame) => frame.result.cmd)).toEqual(['load', 'startPayment', 'discover'])

		// The viewer drives `proceed` (issuer 'viewer'); an MCP query reflects the committed attempt on the same world.
		viewer.send({ type: 'command', command: { cmd: 'proceed' } })
		await viewer.waitFor((f) => applied(f).some((frame) => frame.result.cmd === 'proceed'))
		const proceedFrame = applied(viewer.frames).find((frame) => frame.result.cmd === 'proceed')
		expect(proceedFrame?.result.issuer).toBe('viewer')

		const payment = (await callTool(agent, 'query', { what: 'payment' })) as CommandResult
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit')
	})

	it('removes a dropped client cleanly and gives a reconnecting one a fresh snapshot, not a replay', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		await a.waitFor(hasSnapshot)
		a.send({ type: 'command', command: { cmd: 'load', network: diamond() } })
		await a.waitFor((f) => applied(f).length >= 1)

		// A second client attaches, then drops — the world must keep serving the first client.
		const b = await openClient(port)
		await b.waitFor(hasSnapshot)
		b.close()
		await new Promise((resolve) => setTimeout(resolve, 50)) // let the server observe the close

		// A drives more; the dropped client's closed socket never disturbs the broadcast.
		a.send({ type: 'command', command: { cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 } })
		a.send({ type: 'command', command: { cmd: 'discover' } })
		await a.waitFor((f) => applied(f).length >= 3)

		// A reconnecting client gets a FRESH snapshot of the current state (network + found attempt), not a replay.
		const c = await openClient(port)
		await c.waitFor(hasSnapshot)
		const snapshot = snapshotOf(c.frames).snapshot
		expect(snapshot.network).toBeDefined()
		expect(snapshot.payment.found).toBe(true)
		expect(snapshot.log.map((entry) => entry.cmd)).toEqual(['load', 'startPayment', 'discover'])
		// A fresh client only ever receives the one snapshot up front, never a stream of the commands it missed.
		expect(applied(c.frames)).toHaveLength(0)
	})

	it('rejects a malformed frame with an error reply and leaves the world and other clients untouched', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		const b = await openClient(port)
		await a.waitFor(hasSnapshot)
		await b.waitFor(hasSnapshot)

		// An unknown command discriminant fails schema validation → an error frame to A only.
		a.send({ type: 'command', command: { cmd: 'frobnicate' } } as unknown as ClientFrame)
		await a.waitFor((f) => f.some((frame) => frame.type === 'error'))
		// The world was untouched: no applied frame reached either client from the bad frame.
		expect(applied(a.frames)).toHaveLength(0)
		expect(applied(b.frames)).toHaveLength(0)

		// A valid command still works afterward, and both clients see it — the bad frame did not wedge anything.
		a.send({ type: 'command', command: { cmd: 'load', network: diamond() } })
		await a.waitFor((f) => applied(f).length >= 1)
		await b.waitFor((f) => applied(f).length >= 1)
		expect(applied(a.frames)[0].result.cmd).toBe('load')
		expect(applied(b.frames)[0].result.cmd).toBe('load')
	})

	it('fails fast when the requested port is already in use', async () => {
		const host = makeHost()
		const first = await startWs(host) // an ephemeral port
		// A second server on the SAME concrete port must reject (EADDRINUSE), not hang.
		await expect(buildWsServer(host, { port: first.port })).rejects.toThrow()
	})
})
