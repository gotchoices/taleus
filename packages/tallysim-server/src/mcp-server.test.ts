/**
 * The MCP tool surface, exercised over an in-memory client/server pair (no build, no child process). The host
 * is imported directly from source, so this suite is the **authoritative** check of the tool logic regardless
 * of whether `tallysim`'s `dist/` is fresh (the spawn suite, `e2e-spawn.test.ts`, drives the built binary and
 * needs a rebuild after any source change). It covers: the happy path to a committed payment with balances
 * moved; a bad-actor fault and a real-entity load refused (the diamond topology from `tallysim`'s `world.test.ts`);
 * the ordering edges returning a clean result (never a crash); schema-invalid input rejected at the boundary;
 * a `save` that returns a path reference plus inline content for a tiny net; and a `load` path escape confined
 * to the root. See `docs/design.md` § Control / the command set.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { CommandResult, NetworkAnswer, PaymentAnswer, SerializedNetwork, TallyAnswer } from 'tallysim'
import { buildMcpServer } from './mcp-server.js'
import type { SaveToolResult } from './world-host.js'
import { SAVE_INLINE_MAX_BYTES, WorldHost } from './world-host.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

/** Tmp dirs created per test, torn down in afterEach; clients closed so the in-memory transport cleans up. */
const tmpDirs: string[] = []
const openClients: Client[] = []

afterEach(async () => {
	for (const client of openClients.splice(0)) {
		await client.close()
	}
	for (const dir of tmpDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true })
	}
})

/** A host over a fresh tmp root (its out dir under the root). The dir is tracked for teardown. */
function makeHost(): WorldHost {
	const dir = mkdtempSync(join(tmpdir(), 'tallysim-server-mem-'))
	tmpDirs.push(dir)
	return new WorldHost({ root: dir, outDir: join(dir, 'out'), versions: VERSIONS })
}

/** Connect a real MCP client to a server backing `host` over an in-memory transport pair. */
async function connect(host: WorldHost): Promise<Client> {
	const server = buildMcpServer(host, '0.0.0-test')
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
	await server.connect(serverTransport)
	const client = new Client({ name: 'tallysim-server-test', version: '0.0.0-test' })
	await client.connect(clientTransport)
	openClients.push(client)
	return client
}

/** Call a tool and parse its single text result block into the tool's JSON payload. */
async function call(client: Client, name: string, args?: Record<string, unknown>): Promise<unknown> {
	const res = await client.callTool(args === undefined ? { name } : { name, arguments: args })
	const content = res.content as CallToolResult['content']
	const block = content[0]
	if (block.type !== 'text') {
		throw new Error(`expected a text result block, got "${block.type}"`)
	}
	return JSON.parse(block.text)
}

/** A square tally between two entities with equal credit limits in both directions. */
function tally(stock: number, foil: number, limit = 100): SerializedNetwork['tallies'][number] {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** The diamond from `world.test.ts`: A(0)→D(3) routes two disjoint ways — plan 0 A→B→D (entity 1), plan 1 A→C→D (entity 2). */
function diamond(): SerializedNetwork {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

/** Two disjoint edges 0–1 and 2–3, so 0→3 has no route. */
function split(): SerializedNetwork {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

describe('MCP tool surface (in-memory)', () => {
	it('drives load → start_payment → discover → proceed to a committed payment with balances moved', async () => {
		const client = await connect(makeHost())
		expect((await call(client, 'load', { network: diamond() }) as CommandResult).ok).toBe(true)
		expect((await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 }) as CommandResult).ok).toBe(true)

		const discovered = (await call(client, 'discover')) as CommandResult
		expect(discovered.discovered?.found).toBe(true)
		expect(discovered.discovered?.planCount).toBe(2)

		const settled = (await call(client, 'proceed')) as CommandResult
		expect(settled.settled?.outcome).toBe('commit')

		const payment = (await call(client, 'query', { what: 'payment' })) as CommandResult
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit')

		// Exactly the chosen route's two hops moved off square (balance 0).
		let moved = 0
		for (let i = 0; i < 4; i++) {
			const t = (await call(client, 'query', { what: 'tally', id: i })) as CommandResult
			if ((t.answer as TallyAnswer).balance !== 0) {
				moved++
			}
		}
		expect(moved).toBe(2)
	})

	it('generate installs a network and reports its materialised size', async () => {
		const client = await connect(makeHost())
		const result = (await call(client, 'generate', {
			generator: 'uniform',
			params: { entityCount: 8, meanDegree: 4 },
			capacity: { kind: 'constant', limit: 100 },
			seed: 1,
		})) as CommandResult
		expect(result.ok).toBe(true)
		expect(result.setup?.entityCount).toBe(8)
		expect(result.setup?.tallyCount).toBeGreaterThan(0)
	})

	it('generate accepts a conditions block + conditionsSeed and installs a conditioned world that still reaches discovery', async () => {
		const client = await connect(makeHost())
		const result = (await call(client, 'generate', {
			generator: 'uniform',
			params: { entityCount: 12, meanDegree: 4 },
			capacity: { kind: 'constant', limit: 100 },
			seed: 1,
			conditions: { latency: { kind: 'uniform', min: 100, max: 500 }, sleepingFraction: 0.1 },
			conditionsSeed: 3,
		})) as CommandResult
		expect(result.ok).toBe(true)
		expect(result.setup?.entityCount).toBe(12)
		// The host default entity is 'fast', which declares network-conditions, so a sleepingFraction run is NOT refused.
		await call(client, 'start_payment', { from: 0, to: 11, amount: 10, depth: 8 })
		const discovered = (await call(client, 'discover')) as CommandResult
		expect(discovered.ok).toBe(true)
		expect(discovered.discovered).toBeDefined()
	})

	it('rejects a malformed conditions block on generate at the protocol boundary (the SDK, before the handler)', async () => {
		const client = await connect(makeHost())
		// A bad latency kind fails the conditions sub-schema in the tool inputSchema, so the SDK surfaces an isError
		// result and the handler never runs — no world is installed.
		const res = await client.callTool({
			name: 'generate',
			arguments: { generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1, conditions: { latency: { kind: 'bogus' } } },
		})
		expect(res.isError).toBe(true)
		const content = res.content as CallToolResult['content']
		const block = content[0]
		expect(block.type).toBe('text')
		expect(block.type === 'text' ? block.text : '').toMatch(/validation/i)
	})

	it('refuses a bad-actor fault with the capability-gate message (names the entity + bad-actors)', async () => {
		// The World runs the fast entity, which declares no `bad-actors` capability, so a `refuse` fault is refused
		// at inject time (ok:false) rather than silently injected.
		const client = await connect(makeHost())
		expect((await call(client, 'load', { network: diamond() }) as CommandResult).ok).toBe(true)
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		await call(client, 'discover')

		const refused = (await call(client, 'inject_fault', { target: { entity: 2 }, kind: 'refuse', fromTime: 0 })) as CommandResult
		expect(refused.ok).toBe(false)
		expect(refused.faultId).toBeUndefined()
		expect(refused.error).toMatch(/fast/)
		expect(refused.error).toMatch(/bad-actors/)
	})

	it('drives a record-medium run one tool call at a time: a refuser on the only remaining route leaves the payment undecided', async () => {
		const client = await connect(makeHost())
		expect((await call(client, 'load', { network: diamond(), medium: 'record' }) as CommandResult).ok).toBe(true)
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		expect(((await call(client, 'discover')) as CommandResult).discovered).toEqual({ found: true, planCount: 2 })
		expect(((await call(client, 'proceed', { planIndex: 0 })) as CommandResult).settled?.outcome).toBe('commit')
		await call(client, 'inject_fault', { target: { entity: 1 }, kind: 'refuse', fromTime: 0 })
		const injected = (await call(client, 'inject_fault', { target: { entity: 2 }, kind: 'refuse', fromTime: 0 })) as CommandResult
		expect(injected.ok).toBe(true)
		const payment = (await call(client, 'query', { what: 'payment' })) as CommandResult
		expect((payment.answer as PaymentAnswer).outcome).toBe('pending')
	})

	it('refuses a message-medium load naming the real entity, which runs on the record medium only', async () => {
		const client = await connect(makeHost())
		const loaded = (await call(client, 'load', { network: diamond(), entity: 'real' })) as CommandResult
		expect(loaded.ok).toBe(false)
		expect(loaded.error).toMatch(/'real' runs on the record medium only — set medium: 'record'/)
	})

	it('returns clean results (never a crash) for out-of-order and degenerate commands', async () => {
		const client = await connect(makeHost())

		// query before any generate/load: a zeroed answer, ok:true, not a throw.
		const earlyQuery = (await call(client, 'query', { what: 'payment' })) as CommandResult
		expect(earlyQuery.ok).toBe(true)
		expect((earlyQuery.answer as PaymentAnswer).active).toBe(false)

		// proceed before discover: ok:false with a reason.
		await call(client, 'load', { network: diamond() })
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		const prematureProceed = (await call(client, 'proceed')) as CommandResult
		expect(prematureProceed.ok).toBe(false)
		expect(prematureProceed.error).toBeDefined()

		// list_plans after a discovery that found no route: ok:false "no route".
		const client2 = await connect(makeHost())
		await call(client2, 'load', { network: split() })
		await call(client2, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		const noRoute = (await call(client2, 'discover')) as CommandResult
		expect(noRoute.discovered?.found).toBe(false)
		const listed = (await call(client2, 'list_plans')) as CommandResult
		expect(listed.ok).toBe(false)
		expect(listed.error).toMatch(/no route/i)
	})

	it('list_plans surfaces each plan\'s path (ordered link nonces) and per-hop terms', async () => {
		const client = await connect(makeHost())
		await call(client, 'load', { network: diamond() })
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		await call(client, 'discover')

		const listed = (await call(client, 'list_plans')) as CommandResult
		expect(listed.plans).toHaveLength(2)
		for (const plan of listed.plans ?? []) {
			// The path/terms flow through the MCP JSON result unchanged (PlanSummary verbatim).
			expect(plan.path).toHaveLength(plan.hops)
			expect(plan.terms).toHaveLength(plan.hops)
			expect(plan.path.every((nonce) => typeof nonce === 'string' && nonce.length > 0)).toBe(true)
		}
	})

	it('query network returns the installed network (absent before load, present after)', async () => {
		const client = await connect(makeHost())

		// Before any load: the network is absent, ok:true (a degenerate read, not an error).
		const early = (await call(client, 'query', { what: 'network' })) as CommandResult
		expect(early.ok).toBe(true)
		expect((early.answer as NetworkAnswer).network).toBeUndefined()

		await call(client, 'load', { network: diamond() })
		const after = (await call(client, 'query', { what: 'network' })) as CommandResult
		const serialized = (after.answer as NetworkAnswer).network
		expect(serialized?.entityCount).toBe(4)
		expect(serialized?.tallies).toHaveLength(4)
	})

	it('rejects schema-invalid input at the protocol boundary (the SDK, before the handler)', async () => {
		const client = await connect(makeHost())
		// The SDK validates the input shape and surfaces a failure as an isError result (not a thrown reject),
		// so a bad enum value never reaches our handler — no command is dispatched.
		const res = await client.callTool({ name: 'step', arguments: { by: 'sideways' } })
		expect(res.isError).toBe(true)
		const content = res.content as CallToolResult['content']
		const block = content[0]
		expect(block.type).toBe('text')
		expect(block.type === 'text' ? block.text : '').toMatch(/validation/i)
	})

	it('save returns an on-disk path reference plus inline content for a tiny net', async () => {
		const client = await connect(makeHost())
		await call(client, 'load', { network: diamond() })
		await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
		await call(client, 'discover')
		await call(client, 'proceed', { planIndex: 0 })

		const saved = (await call(client, 'save', { what: 'both' })) as SaveToolResult
		expect(saved.ok).toBe(true)
		expect(saved.saved?.trace?.path).toBeDefined()
		expect(saved.saved?.metrics?.path).toBeDefined()
		// The file was actually written to disk at the reported path.
		expect(existsSync(saved.saved?.trace?.path ?? '')).toBe(true)
		// A tiny diamond trace is well under the inline cap, so its bytes come back inline too.
		expect(saved.saved?.trace?.bytes).toBeLessThanOrEqual(SAVE_INLINE_MAX_BYTES)
		expect(saved.saved?.trace?.content).toBeDefined()
		expect(saved.saved?.metrics?.content).toBeDefined()
	})

	it('generate\'s tool description lists each generator\'s param names, so an agent need not discover them by trial and error', async () => {
		const client = await connect(makeHost())
		const { tools } = await client.listTools()
		const generate = tools.find((tool) => tool.name === 'generate')
		expect(generate?.description).toBeDefined()
		const description = generate?.description ?? ''
		// One representative required param per generator (entityCount is common to all, so not distinguishing).
		expect(description).toMatch(/meanDegree/) // uniform
		expect(description).toMatch(/edgesPerNode/) // scale-free
		expect(description).toMatch(/communityCount/) // clustered
		expect(description).toMatch(/meanIntraDegree/) // clustered
		expect(description).toMatch(/bridgeCount/) // clustered
		expect(description).toMatch(/neighbors/) // small-world
		expect(description).toMatch(/rewireProbability/) // small-world
	})

	it('start_payment fails cleanly with no network installed', async () => {
		const client = await connect(makeHost())
		const result = (await call(client, 'start_payment', { from: 0, to: 1, amount: 10, depth: 4 })) as CommandResult
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/no network/i)
	})

	it('start_payment fails cleanly with from/to out of the installed network\'s entity range', async () => {
		const client = await connect(makeHost())
		await call(client, 'load', { network: diamond() }) // entityCount: 4, ids 0..3

		const badFrom = (await call(client, 'start_payment', { from: 9, to: 3, amount: 10, depth: 4 })) as CommandResult
		expect(badFrom.ok).toBe(false)
		expect(badFrom.error).toMatch(/out of range/i)

		const badTo = (await call(client, 'start_payment', { from: 0, to: 9, amount: 10, depth: 4 })) as CommandResult
		expect(badTo.ok).toBe(false)
		expect(badTo.error).toMatch(/out of range/i)
	})

	it('confines a load path to the server root: a ../ escape is a clean ok:false, not disk access', async () => {
		const client = await connect(makeHost())
		const escaped = (await call(client, 'load', { path: '../outside.json' })) as CommandResult
		expect(escaped.ok).toBe(false)
		expect(escaped.seq).toBe(-1)
		expect(escaped.error).toMatch(/escapes the configured root/i)
	})

	describe('discover/proceed auto-play', () => {
		/** Collect every `run`-cmd applied frame the host emits for the life of `client`'s host. */
		function collectRunFrames(host: WorldHost): CommandResult[] {
			const frames: CommandResult[] = []
			host.onChange((result) => {
				if (result.cmd === 'run') {
					frames.push(result)
				}
			})
			return frames
		}

		it('discover with default play advances the cursor to the end and broadcasts a run frame with the crossed events', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })

			const discovered = (await call(client, 'discover')) as CommandResult
			expect(discovered.discovered?.found).toBe(true)
			expect(discovered.cursor?.position).toBe(discovered.cursor?.total)
			expect(discovered.cursor?.total).toBeGreaterThan(0)

			expect(runFrames).toHaveLength(1)
			expect(runFrames[0].cursor?.crossed.length).toBeGreaterThan(0)
		})

		it('discover with play:false leaves the cursor at 0 and emits no run frame', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })

			const discovered = (await call(client, 'discover', { play: false })) as CommandResult
			expect(discovered.discovered?.found).toBe(true)
			expect(discovered.cursor).toBeUndefined()
			expect(runFrames).toHaveLength(0)
		})

		it('a failing discover does not issue the follow-up run', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			// No generate/load/startPayment yet: discover fails ("no payment to discover").
			const discovered = (await call(client, 'discover')) as CommandResult
			expect(discovered.ok).toBe(false)
			expect(runFrames).toHaveLength(0)
		})

		it('a failing proceed does not issue the follow-up run', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			// No discover yet: proceed fails ("discover first (nothing to settle)") — the `!result.ok` guard
			// in dispatchAndPlay must skip the auto-run just as it does for a failing discover.
			const settled = (await call(client, 'proceed')) as CommandResult
			expect(settled.ok).toBe(false)
			expect(runFrames).toHaveLength(0)
		})

		it('proceed with default play plays the newly-appended settle events past discovery\'s end', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			const discovered = (await call(client, 'discover')) as CommandResult
			const discoveryEnd = discovered.cursor?.total ?? 0
			expect(runFrames).toHaveLength(1)

			const settled = (await call(client, 'proceed')) as CommandResult
			expect(settled.settled?.outcome).toBe('commit')
			expect(settled.cursor?.position).toBe(settled.cursor?.total)
			expect(settled.cursor?.total).toBeGreaterThan(discoveryEnd)

			// Second run frame carries only the newly-appended settle events (not discovery's, already played).
			expect(runFrames).toHaveLength(2)
			expect(runFrames[1].cursor?.crossed.length).toBeGreaterThan(0)
		})

		it('proceed with play:false leaves the cursor at discovery\'s end and emits no further run frame', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			expect(runFrames).toHaveLength(1)

			const settled = (await call(client, 'proceed', { play: false })) as CommandResult
			expect(settled.settled?.outcome).toBe('commit')
			expect(settled.cursor).toBeUndefined()
			expect(runFrames).toHaveLength(1)
		})

		it('inject_fault with default play advances the cursor to the end of the re-run\'s trace and broadcasts a run frame with non-empty crossed', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			const settled = (await call(client, 'proceed')) as CommandResult
			expect(settled.settled?.outcome).toBe('commit')
			expect(runFrames).toHaveLength(2)

			// tally 2 (A–C) is on plan 1, not the committed route (plan 0, A→B→D) — the re-run still commits.
			const injected = (await call(client, 'inject_fault', { target: { tally: 2 }, kind: 'cut-link', fromTime: 0 })) as CommandResult
			expect(injected.ok).toBe(true)
			expect(injected.cursor?.position).toBe(injected.cursor?.total)
			expect(injected.cursor?.total).toBeGreaterThan(0)

			expect(runFrames).toHaveLength(3)
			expect(runFrames[2].cursor?.crossed.length).toBeGreaterThan(0)
		})

		it('inject_fault with play:false leaves the cursor at 0 and emits no run frame', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			await call(client, 'proceed')
			expect(runFrames).toHaveLength(2)

			const injected = (await call(client, 'inject_fault', { target: { tally: 2 }, kind: 'cut-link', fromTime: 0, play: false })) as CommandResult
			expect(injected.ok).toBe(true)
			expect(injected.cursor).toBeUndefined()
			expect(runFrames).toHaveLength(2)
		})

		it('a failing inject_fault (the fast entity refuses a bad-actor fault) does not issue the follow-up run', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			expect(runFrames).toHaveLength(1)

			const refused = (await call(client, 'inject_fault', { target: { entity: 2 }, kind: 'refuse', fromTime: 0 })) as CommandResult
			expect(refused.ok).toBe(false)
			expect(runFrames).toHaveLength(1)
		})

		it('remove_fault with default play advances the cursor to the end of the re-run\'s trace and broadcasts a run frame with non-empty crossed', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			await call(client, 'proceed')
			const injected = (await call(client, 'inject_fault', { target: { tally: 2 }, kind: 'cut-link', fromTime: 0 })) as CommandResult
			expect(injected.ok).toBe(true)
			expect(runFrames).toHaveLength(3)

			const removed = (await call(client, 'remove_fault', { faultId: injected.faultId })) as CommandResult
			expect(removed.ok).toBe(true)
			expect(removed.cursor?.position).toBe(removed.cursor?.total)
			expect(removed.cursor?.total).toBeGreaterThan(0)

			expect(runFrames).toHaveLength(4)
			expect(runFrames[3].cursor?.crossed.length).toBeGreaterThan(0)
		})

		it('remove_fault with play:false leaves the cursor at 0 and emits no run frame', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			await call(client, 'proceed')
			const injected = (await call(client, 'inject_fault', { target: { tally: 2 }, kind: 'cut-link', fromTime: 0 })) as CommandResult
			expect(runFrames).toHaveLength(3)

			const removed = (await call(client, 'remove_fault', { faultId: injected.faultId, play: false })) as CommandResult
			expect(removed.ok).toBe(true)
			expect(removed.cursor).toBeUndefined()
			expect(runFrames).toHaveLength(3)
		})

		it('a failing remove_fault (unknown faultId) does not issue the follow-up run', async () => {
			const host = makeHost()
			const runFrames = collectRunFrames(host)
			const client = await connect(host)
			await call(client, 'load', { network: diamond() })
			await call(client, 'start_payment', { from: 0, to: 3, amount: 10, depth: 4 })
			await call(client, 'discover')
			expect(runFrames).toHaveLength(1)

			const removed = (await call(client, 'remove_fault', { faultId: 'no-such-fault' })) as CommandResult
			expect(removed.ok).toBe(false)
			expect(runFrames).toHaveLength(1)
		})
	})
})
