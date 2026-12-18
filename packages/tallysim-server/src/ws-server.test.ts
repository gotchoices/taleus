/**
 * The websocket transport, exercised over a **real loopback socket** on an ephemeral port (`buildWsServer` with
 * `port: 0`), with the browser-side client being Node's built-in global `WebSocket` — no `ws` client dependency,
 * no child process. The host is imported from source (same authoritative-logic stance as `mcp-server.test.ts`).
 *
 * Covers the ticket's named crossings: two ws clients on one world get **distinct** per-connection issuer labels
 * (the first `'viewer'`, the second `'viewer 2'`), each carried on that client's snapshot as `you`, and see each
 * other's commands land in the shared log under those distinct labels in `seq` order while converging on the same
 * attempt; a client attaching mid-run gets a snapshot that answers identically to one that watched from the start
 * (and a single-client attach still gets the bare `'viewer'`); an **agent (MCP) + viewer (ws)** pair drive the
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
import type { Command, CommandResult, PaymentAnswer, SerializedNetwork } from 'tallysim'
import { buildMcpServer } from './mcp-server.js'
import type { AppliedResult, ClientFrame, ServerFrame, WsServerHandle } from './ws-server.js'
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
	it('gives two clients distinct per-connection labels (you) and tags each one\'s commands with its own, in seq order', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		const b = await openClient(port)
		// Both attach to an empty world: each gets one snapshot, no applied frames yet.
		await a.waitFor(hasSnapshot)
		await b.waitFor(hasSnapshot)

		// Each connection's snapshot carries its OWN assigned label as `you`: the first `'viewer'`, the second
		// `'viewer 2'`. This is what lets each browser render its own actions as "you" and the other's verbatim.
		expect(snapshotOf(a.frames).you).toBe('viewer')
		expect(snapshotOf(b.frames).you).toBe('viewer 2')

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
		// Both clients saw the SAME ordered stream — and each command is tagged with the label of the client that
		// drove it: a's commands as `'viewer'`, b's (the discover + its own query) as `'viewer 2'`.
		expect(aApplied).toEqual(bApplied)
		expect(aApplied).toEqual([
			{ seq: 0, issuer: 'viewer', cmd: 'load' },
			{ seq: 1, issuer: 'viewer', cmd: 'startPayment' },
			{ seq: 2, issuer: 'viewer 2', cmd: 'discover' },
			{ seq: 3, issuer: 'viewer', cmd: 'proceed' },
			{ seq: 4, issuer: 'viewer', cmd: 'query' },
			{ seq: 5, issuer: 'viewer 2', cmd: 'query' },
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
		// No regression for a single browser: the first (here only) connection keeps the bare `'viewer'` label.
		expect(snapshotOf(a.frames).you).toBe('viewer')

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
		// `discover`'s default auto-play (9.65) dispatches a follow-up `run` through the same host, so the viewer
		// sees a fourth applied frame for it, also tagged 'agent'.
		expect(((await callTool(agent, 'load', { network: diamond() })) as CommandResult).ok).toBe(true)
		await callTool(agent, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		expect(((await callTool(agent, 'discover')) as CommandResult).discovered?.found).toBe(true)
		await viewer.waitFor((f) => applied(f).length >= 4)
		expect(applied(viewer.frames).map((frame) => frame.result.issuer)).toEqual(['agent', 'agent', 'agent', 'agent'])
		expect(applied(viewer.frames).map((frame) => frame.result.cmd)).toEqual(['load', 'startPayment', 'discover', 'run'])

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

	it('validates and installs a load carrying a conditions block + conditionsSeed', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		await a.waitFor(hasSnapshot)
		// A full Command with a conditions block rides the ws frame unchanged and installs through the same host.dispatch.
		a.send({ type: 'command', command: { cmd: 'load', network: diamond(), conditions: { latency: { kind: 'uniform', min: 100, max: 400 } }, conditionsSeed: 2 } })
		await a.waitFor((f) => applied(f).length >= 1)
		const frame = applied(a.frames)[0]
		expect(frame.result.ok).toBe(true)
		expect(frame.result.cmd).toBe('load')
		expect(frame.result.setup?.entityCount).toBe(4)
	})

	it('rejects a malformed conditions block with an error frame and leaves the world untouched', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const a = await openClient(port)
		await a.waitFor(hasSnapshot)
		// A bad latency kind fails the conditions sub-schema at the protocol boundary → an error frame to A only, not a throw.
		a.send({ type: 'command', command: { cmd: 'load', network: diamond(), conditions: { latency: { kind: 'bogus' } } } } as unknown as ClientFrame)
		await a.waitFor((f) => f.some((frame) => frame.type === 'error'))
		expect(applied(a.frames)).toHaveLength(0)
		// A valid command still works afterward — the bad frame did not wedge the socket.
		a.send({ type: 'command', command: { cmd: 'load', network: diamond() } })
		await a.waitFor((f) => applied(f).length >= 1)
		expect(applied(a.frames)[0].result.cmd).toBe('load')
	})

	it('fails fast when the requested port is already in use', async () => {
		const host = makeHost()
		const first = await startWs(host) // an ephemeral port
		// A second server on the SAME concrete port must reject (EADDRINUSE), not hang.
		await expect(buildWsServer(host, { port: first.port })).rejects.toThrow()
	})
})

// ── The viewer flow end to end (the frame contract `tallysim-viewer/src/live/service-session.ts` reads) ──────────
//
// Drives one WorldHost over the real ws transport through the EXACT command sequence the viewer's live panel
// (`tallysim-viewer/src/live/controls.ts`) sends, and asserts the applied/snapshot frames carry every field the
// viewer's adapter (`service-session.ts`) reads back off them. It is a contract guard: the viewer's live path has no
// jest gate of its own (its gate is `vite build` + a hand check), so if the server ever stopped carrying one of these
// fields the live path would break silently — this is the automated floor under that. The simulation OUTCOMES are
// tallysim/tallynet's own tests; here we assert the frames' SHAPE, not specific numbers (bar the one found/outcome
// each leg needs so there is something to carry).

/** Send one command frame and resolve with the single `applied` frame it produced (one driver, in `seq` order). */
async function drive(client: TestClient, command: Command): Promise<AppliedResult> {
	const before = applied(client.frames).length
	client.send({ type: 'command', command })
	await client.waitFor((frames) => applied(frames).length > before)
	return applied(client.frames)[before].result
}

/**
 * The small seeded generator recipe the viewer's `generate` path produces, verified (by driving the live server)
 * to route {@link GENERATED_FROM} → {@link GENERATED_TO} to a settled commit. The assertions below are shape-only,
 * so a generator change that still routes keeps the test green; one that stops routing fails loudly at the
 * `discovered.found` assertion — re-pick the recipe/pair then (do NOT relax the assertion to paper over it).
 */
const GENERATED: Extract<Command, { cmd: 'generate' }> = {
	cmd: 'generate',
	generator: 'uniform',
	params: { entityCount: 12, meanDegree: 4 },
	capacity: { kind: 'constant', limit: 100 },
	seed: 1,
}
const GENERATED_FROM = 0
const GENERATED_TO = 11

describe('the viewer flow end to end over the ws transport (the service-session.ts frame contract)', () => {
	it('carries network bytes, plan paths, crossed events + the settled outcome, and the payment/metrics answers', async () => {
		const host = makeHost()
		const { port } = await startWs(host)
		const viewer = await openClient(port)
		await viewer.waitFor(hasSnapshot)

		// generate → the viewer then auto-asks `query { what: 'network' }` before drawing (service-session.ts reaction A).
		const generated = await drive(viewer, GENERATED)
		expect(generated.setup?.entityCount).toBe(12)
		const networkAnswer = await drive(viewer, { cmd: 'query', what: 'network' })
		// The adapter decodes `answer.network` into the drawn Network, so it must carry the serialised bytes.
		expect(networkAnswer.answer?.what).toBe('network')
		const serialized = networkAnswer.answer?.what === 'network' ? networkAnswer.answer.network : undefined
		expect(serialized).toBeDefined()
		expect(serialized?.entityCount).toBe(12)

		// A SECOND client attaching now must get a snapshot carrying the SAME network bytes — the attach-snapshot path
		// the adapter's `receiveSnapshot` decodes (a reconnect, or a viewer attaching after the world was built).
		const late = await openClient(port)
		await late.waitFor(hasSnapshot)
		expect(snapshotOf(late.frames).snapshot.network).toEqual(serialized)

		// startPayment → discover → listPlans: each plan carries the link-nonce `path[]` the viewer walks through the
		// de-anonymiser to reconstruct the route (service-session.ts `refreshRouteInputs`).
		await drive(viewer, { cmd: 'startPayment', from: GENERATED_FROM, to: GENERATED_TO, amount: 10, depth: 8 })
		const discovered = await drive(viewer, { cmd: 'discover' })
		expect(discovered.discovered?.found).toBe(true)
		const listed = await drive(viewer, { cmd: 'listPlans' })
		expect(listed.plans?.length).toBeGreaterThan(0)
		for (const plan of listed.plans ?? []) {
			expect(plan.path).toHaveLength(plan.hops)
			expect(plan.path.every((nonce) => typeof nonce === 'string')).toBe(true)
		}

		// proceed → run: the run's applied carries the recorded trace's `cursor.crossed[]` — each a TraceEvent with a
		// `sessionCode` (the viewer mints its index lazily from `crossed[0].sessionCode`), and the stream includes the
		// consensus `settled` outcome for the chosen route.
		const proceeded = await drive(viewer, { cmd: 'proceed', planIndex: 0 })
		expect(proceeded.settled?.outcome).toBe('commit')
		const ran = await drive(viewer, { cmd: 'run' })
		const crossed = ran.cursor?.crossed ?? []
		expect(crossed.length).toBeGreaterThan(0)
		expect(crossed.every((event) => typeof event.sessionCode === 'string' && event.sessionCode.length > 0)).toBe(true)
		expect(crossed.some((event) => event.type === 'settled' && event.decision === 'commit')).toBe(true)

		// The final payment + metrics answers the live panel's step-5 outcome/cost block reads.
		const payment = await drive(viewer, { cmd: 'query', what: 'payment' })
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit')
		const metrics = await drive(viewer, { cmd: 'query', what: 'metrics' })
		expect(metrics.answer?.what).toBe('metrics')
		if (metrics.answer?.what !== 'metrics') {
			throw new Error('expected a metrics answer')
		}
		expect(metrics.answer.query).toBeDefined()
		expect(metrics.answer.lift?.outcome).toBe('commit')
	})

	it('drives the fault re-run leg: injectFault returns a faultId and the re-run reflects the fault', async () => {
		// The diamond (A→D two disjoint ways) gives a deterministic topology for the one thing a generated net can't
		// guarantee: that taking a known interior entity offline changes the discovered plan set. This mirrors the
		// viewer's `paths`-phase fault re-drive (controls.ts `redriveAfterFaultChange` dispatches discover → run; the
		// listPlans is re-issued by reaction B on the discover applied), then removeFault. The fault SEMANTICS are
		// tallysim/tallynet's own tests; this is a frame-contract guard only.
		const host = makeHost()
		const { port } = await startWs(host)
		const viewer = await openClient(port)
		await viewer.waitFor(hasSnapshot)

		await drive(viewer, { cmd: 'load', network: diamond() })
		await drive(viewer, { cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 })
		expect((await drive(viewer, { cmd: 'discover' })).discovered?.planCount).toBe(2)
		expect((await drive(viewer, { cmd: 'listPlans' })).plans).toHaveLength(2)

		// injectFault on interior entity 1 (offline from t=0, exactly as the inspector's fault group sends it): the
		// applied frame must carry the `faultId` the adapter pairs with its pending inject (service-session.ts).
		const injected = await drive(viewer, { cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		expect(injected.faultId).toBeDefined()

		// The re-run reflects the fault: entity 1's plan (A→B→D) drops, so discovery now finds one plan, and the
		// re-run's `cursor.crossed` is a fresh event stream under the recovered session code.
		expect((await drive(viewer, { cmd: 'discover' })).discovered?.planCount).toBe(1)
		expect((await drive(viewer, { cmd: 'listPlans' })).plans).toHaveLength(1)
		expect(((await drive(viewer, { cmd: 'run' })).cursor?.crossed ?? []).length).toBeGreaterThan(0)

		// removeFault (the adapter + the build-panel list's ✕) re-runs the attempt without it: the dropped plan returns.
		const removed = await drive(viewer, { cmd: 'removeFault', faultId: injected.faultId as string })
		expect(removed.ok).toBe(true)
		expect((await drive(viewer, { cmd: 'discover' })).discovered?.planCount).toBe(2)
	})
})
