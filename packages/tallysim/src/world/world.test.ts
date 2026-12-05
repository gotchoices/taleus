/**
 * The command-set / {@link World} tests (core, no host): one running simulation driven through the command
 * vocabulary over tiny hand-built networks. Covers the happy-path lifecycle, a caller-chosen (non-default)
 * plan index settling a different route, the recorded-trace cursor, a save that `parseTrace` accepts,
 * byte-identical determinism, and every `ok: false` edge case. See `docs/design.md` § Control / the command set.
 */

import { FORMAT_VERSION, networkFromSerialized, networkToSerialized, type Network, type Tally } from '../model.js'
import { PROFILED_ID } from '../population/generate.js'
import type { Population, Profile } from '../population/model.js'
import type { ConditionsSpec } from '../sim/conditions.js'
import { parseTrace } from '../sim/trace-format.js'
import type { BuildConditions } from './command.js'
import type { EntityAnswer, NetworkAnswer, PaymentAnswer, TallyAnswer } from './state-query.js'
import { World } from './world.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

/** A tally between two entities, square (balance 0) with equal credit limits in both directions. */
function tally(stock: number, foil: number, limit = 100): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** A hand-built network with test provenance. */
function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A diamond: A(0)→D(3) routes two disjoint ways, A→B→D (tallies 0,1) and A→C→D (tallies 2,3). */
function diamond(): Network {
	return net(4, [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)])
}

/** A triangle 0–1–2–0, so a self-payment at 0 clears around the ring (tallies 0,1,2). */
function triangle(): Network {
	return net(3, [tally(0, 1), tally(1, 2), tally(2, 0)])
}

/** Two disjoint edges: 0–1 and 2–3, so 0→3 has no route. */
function split(): Network {
	return net(4, [tally(0, 1), tally(2, 3)])
}

/** Load a hand-built network into a fresh World. */
async function loaded(network: Network): Promise<World> {
	const world = new World(VERSIONS)
	await world.dispatch({ cmd: 'load', network: networkToSerialized(network) }, 'cli')
	return world
}

/** The set of tally indices whose balance has moved away from 0. */
async function movedTallies(world: World, tallyCount: number): Promise<Set<number>> {
	const moved = new Set<number>()
	for (let i = 0; i < tallyCount; i++) {
		const result = await world.dispatch({ cmd: 'query', what: 'tally', id: i }, 'cli')
		if ((result.answer as TallyAnswer).balance !== 0) {
			moved.add(i)
		}
	}
	return moved
}

/** Drive load → startPayment → discover → proceed(planIndex) for an A(0)→D(3) diamond payment. */
async function settleDiamond(planIndex?: number): Promise<World> {
	const world = await loaded(diamond())
	await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
	await world.dispatch({ cmd: 'discover' }, 'agent')
	const proceed = planIndex === undefined ? { cmd: 'proceed' as const } : { cmd: 'proceed' as const, planIndex }
	await world.dispatch(proceed, 'agent')
	return world
}

describe('World command set', () => {
	it('runs generate → setup with the materialised network size', async () => {
		const world = new World(VERSIONS)
		const result = await world.dispatch(
			{ cmd: 'generate', generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 },
			'cli',
		)
		expect(result.ok).toBe(true)
		expect(result.setup?.entityCount).toBe(8)
		expect(result.setup?.tallyCount).toBeGreaterThan(0)
	})

	it('appends every command to the log with its issuer and a strictly increasing seq', async () => {
		const world = await loaded(diamond())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'viewer')
		const log = world.log()
		expect(log.map((entry) => entry.seq)).toEqual([0, 1, 2])
		expect(log.map((entry) => entry.issuer)).toEqual(['cli', 'agent', 'viewer'])
		expect(log.map((entry) => entry.cmd)).toEqual(['load', 'startPayment', 'discover'])
	})

	it('drives generate/load → startPayment → discover → listPlans → proceed → query payment to commit', async () => {
		const world = await loaded(diamond())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const discovered = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(discovered.discovered?.found).toBe(true)
		expect(discovered.discovered?.planCount).toBe(2)

		const listed = await world.dispatch({ cmd: 'listPlans' }, 'agent')
		expect(listed.ok).toBe(true)
		expect(listed.plans).toHaveLength(2)
		for (const plan of listed.plans ?? []) {
			expect(plan.hops).toBe(2)
			expect(plan.capacity).toBe(100)
			expect(plan.voters).toContain(0) // the self-voting origin
			// The found path: two ordered link nonces + two per-hop intents, index-aligned to the hops.
			expect(plan.path).toHaveLength(2)
			expect(plan.terms).toHaveLength(2)
		}

		const settled = await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
		expect(settled.settled?.outcome).toBe('commit')

		const payment = await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')
		const answer = payment.answer as PaymentAnswer
		expect(answer.active).toBe(true)
		expect(answer.found).toBe(true)
		expect(answer.chosenPlanIndex).toBe(0)
		expect(answer.outcome).toBe('commit')

		// Exactly two tallies moved (the chosen route's two hops), by the lift amount.
		expect((await movedTallies(world, 4)).size).toBe(2)
	})

	it('settles the caller-chosen (non-default) plan index on its own route, not the policy default', async () => {
		const world0 = await settleDiamond(0)
		const world1 = await settleDiamond(1)
		const moved0 = await movedTallies(world0, 4)
		const moved1 = await movedTallies(world1, 4)
		expect(moved0.size).toBe(2)
		expect(moved1.size).toBe(2)
		// The two plan indices settle two disjoint routes, so their moved-tally sets differ.
		expect([...moved0].sort()).not.toEqual([...moved1].sort())
	})

	it('plays the recorded-trace cursor one event at a time, matching run', async () => {
		const stepped = await settleDiamond(0)
		const crossedByStep: unknown[] = []
		for (;;) {
			const result = await stepped.dispatch({ cmd: 'step', by: 'event' }, 'viewer')
			const crossed = result.cursor?.crossed ?? []
			if (crossed.length === 0) {
				break
			}
			expect(crossed).toHaveLength(1)
			crossedByStep.push(...crossed)
		}

		const ran = await settleDiamond(0)
		const run = await ran.dispatch({ cmd: 'run' }, 'viewer')
		expect(run.cursor?.position).toBe(run.cursor?.total)
		expect(run.cursor?.crossed).toHaveLength(crossedByStep.length)
		// Event-by-event and all-at-once cross the identical recorded trace.
		expect(JSON.stringify(crossedByStep)).toBe(JSON.stringify(run.cursor?.crossed))
	})

	it('steps by phase: the first phase crosses the discovery events as one run', async () => {
		const world = await settleDiamond(0)
		const first = await world.dispatch({ cmd: 'step', by: 'phase' }, 'viewer')
		const crossed = first.cursor?.crossed ?? []
		expect(crossed.length).toBeGreaterThan(0)
		// Discovery events carry no transactionCode; the first phase is all discovery.
		for (const event of crossed) {
			expect('transactionCode' in event).toBe(false)
		}
	})

	it('saves a trace parseTrace accepts, whose header + network + events match the attempt', async () => {
		const world = await settleDiamond(0)
		const run = await world.dispatch({ cmd: 'run' }, 'cli')
		const total = run.cursor?.total ?? 0

		const saved = await world.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		expect(saved.saved?.trace).toBeDefined()
		expect(saved.saved?.metrics).toBeDefined()

		const parsed = parseTrace((saved.saved?.trace ?? '').split('\n'))
		expect(parsed.header.kind).toBe('header')
		expect(parsed.network.entityCount).toBe(4)
		expect(parsed.header.queries).toHaveLength(1)
		expect(parsed.header.queries[0].from).toBe(0)
		expect(parsed.header.queries[0].to).toBe(3)
		expect(parsed.header.lifts).toHaveLength(1)
		expect([...parsed.events()]).toHaveLength(total)

		const metrics = JSON.parse(saved.saved?.metrics ?? '{}') as { query?: unknown; lift?: unknown }
		expect(metrics.query).toBeDefined()
		expect(metrics.lift).toBeDefined()
	})

	it('a live-driven attempt carries real, spread event times (base latency), so settlement animates — not all time:0', async () => {
		// The live/MCP path builds the sim with a default base latency (DEFAULT_BASE_LATENCY_MS), so discovery AND
		// settlement events carry real virtual-time instead of collapsing onto 0. That spread is exactly what the
		// viewer's time-based replay needs to advance past the search picture and fill the Settle/Outcome cards —
		// Phase 1 of the "live settle not shown" bug. (A loaded sample trace always had latency; a live one did not.)
		const world = await settleDiamond(0)

		const payment = await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit') // settlement ran, not just discovery

		const saved = await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')
		const events = [...parseTrace((saved.saved?.trace ?? '').split('\n')).events()]
		const times = new Set(events.map((event) => event.time))
		expect(times.size).toBeGreaterThan(1) // events span more than one distinct time — the replay can separate phases
		expect(Math.max(...events.map((event) => event.time))).toBeGreaterThan(0) // not every event at virtual-time 0

		// The settlement (consensus) events specifically — not just discovery — carry non-zero times, so the Settle
		// and Outcome steps have real stops to replay. A consensus event is the one that carries a `transactionCode`.
		const settleTimes = events.filter((event) => 'transactionCode' in event).map((event) => event.time)
		expect(settleTimes.length).toBeGreaterThan(0)
		expect(Math.max(...settleTimes)).toBeGreaterThan(0)
	})

	it('is deterministic: the same command sequence twice yields byte-identical trace + metrics', async () => {
		const once = await settleDiamond(0)
		const first = await once.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		const twice = await settleDiamond(0)
		const second = await twice.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		expect(first.saved?.trace).toBe(second.saved?.trace)
		expect(first.saved?.metrics).toBe(second.saved?.metrics)
	})

	it('is deterministic through the generate path: same recipe + attempt twice is byte-identical', async () => {
		const generateAttempt = async (): Promise<string> => {
			const world = new World(VERSIONS)
			await world.dispatch(
				{ cmd: 'generate', generator: 'uniform', params: { entityCount: 12, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 7 },
				'cli',
			)
			await world.dispatch({ cmd: 'startPayment', from: 0, to: 5, amount: 5, depth: 6 }, 'agent')
			await world.dispatch({ cmd: 'discover' }, 'agent')
			await world.dispatch({ cmd: 'proceed' }, 'agent')
			return (await world.dispatch({ cmd: 'save', what: 'both' }, 'cli')).saved?.trace ?? ''
		}
		expect(await generateAttempt()).toBe(await generateAttempt())
	})

	it('settles a circular self-payment around the ring', async () => {
		const world = await loaded(triangle())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 0, amount: 10, depth: 6, shape: 'circular' }, 'agent')
		const discovered = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(discovered.discovered?.found).toBe(true)

		const listed = await world.dispatch({ cmd: 'listPlans' }, 'agent')
		expect((listed.plans ?? [])[0]?.hops).toBeGreaterThanOrEqual(2)
		// A circular plan's links carry no 'L' intent, so capacity is omitted (no god-view fill-in).
		expect((listed.plans ?? [])[0]?.capacity).toBeUndefined()

		const settled = await world.dispatch({ cmd: 'proceed' }, 'agent')
		expect(settled.settled?.outcome).toBe('commit')
		const payment = await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')
		expect((payment.answer as PaymentAnswer).outcome).toBe('commit')
	})

	// ── query payment echoes the attempt inputs (the foreign-driven / late-attach recovery channel) ──────────

	it('carries the attempt from/to/amount/depth/shape on query payment once startPayment has run', async () => {
		const world = await loaded(diamond())
		// Before any startPayment the answer is inactive and carries none of the attempt inputs.
		const before = (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
		expect(before.active).toBe(false)
		expect(before.from).toBeUndefined()
		expect(before.to).toBeUndefined()
		expect(before.amount).toBeUndefined()
		expect(before.depth).toBeUndefined()
		expect(before.shape).toBeUndefined()

		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const after = (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
		expect(after.active).toBe(true)
		expect(after.from).toBe(0)
		expect(after.to).toBe(3)
		expect(after.amount).toBe(10)
		expect(after.depth).toBe(4)
		expect(after.shape).toBe('linear')
	})

	it('reports a circular attempt with to === from and shape circular on query payment', async () => {
		const world = await loaded(triangle())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 0, amount: 10, depth: 6, shape: 'circular' }, 'agent')
		const answer = (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
		expect(answer.shape).toBe('circular')
		expect(answer.from).toBe(0)
		expect(answer.to).toBe(0)
	})

	it('snapshot payment carries the same attempt inputs query payment does', async () => {
		const world = await loaded(diamond())
		await world.dispatch({ cmd: 'startPayment', from: 1, to: 3, amount: 7, depth: 5 }, 'agent')
		const queried = (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
		expect(world.snapshot().payment).toEqual(queried)
	})

	// ── ok:false edge cases — never a throw across the command boundary ──────────────────────────────────────

	it('fails startPayment with no network installed', async () => {
		const world = new World(VERSIONS)
		const result = await world.dispatch({ cmd: 'startPayment', from: 0, to: 1, amount: 10, depth: 4 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/no network/i)
	})

	it('fails startPayment with from or to outside the installed network\'s entity ids', async () => {
		const world = await loaded(diamond()) // entityCount: 4, ids 0..3

		const badFrom = await world.dispatch({ cmd: 'startPayment', from: 9, to: 3, amount: 10, depth: 4 }, 'agent')
		expect(badFrom.ok).toBe(false)
		expect(badFrom.error).toMatch(/out of range/i)

		const badTo = await world.dispatch({ cmd: 'startPayment', from: 0, to: 9, amount: 10, depth: 4 }, 'agent')
		expect(badTo.ok).toBe(false)
		expect(badTo.error).toMatch(/out of range/i)
	})

	it('ignores an out-of-range to on a circular startPayment, since to is forced to from', async () => {
		const world = await loaded(diamond()) // entityCount: 4, ids 0..3
		const result = await world.dispatch(
			{ cmd: 'startPayment', from: 0, to: 9999, amount: 10, depth: 4, shape: 'circular' },
			'agent',
		)
		expect(result.ok).toBe(true)
		expect(world.snapshot().payment).toMatchObject({ from: 0, to: 0, shape: 'circular' })
	})

	it('fails proceed before discover', async () => {
		const world = await loaded(diamond())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const result = await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toBeDefined()
	})

	it('fails listPlans before discover', async () => {
		const world = await loaded(diamond())
		const result = await world.dispatch({ cmd: 'listPlans' }, 'agent')
		expect(result.ok).toBe(false)
	})

	it('fails listPlans and skips proceed when no route was found', async () => {
		const world = await loaded(split())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const discovered = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(discovered.discovered?.found).toBe(false)

		const listed = await world.dispatch({ cmd: 'listPlans' }, 'agent')
		expect(listed.ok).toBe(false)
		expect(listed.error).toMatch(/no route/i)

		const proceed = await world.dispatch({ cmd: 'proceed' }, 'agent')
		expect(proceed.settled?.outcome).toBe('skipped')

		const payment = await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')
		expect((payment.answer as PaymentAnswer).found).toBe(false)
	})

	it('fails a second proceed on an already-settled attempt (no double-booking)', async () => {
		const world = await settleDiamond(0)
		const before = await movedTallies(world, 4)
		const again = await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
		expect(again.ok).toBe(false)
		expect(again.error).toMatch(/already settled/i)
		// The ledgers are untouched by the refused second settle — the same two hops, same amounts.
		const after = await movedTallies(world, 4)
		expect([...after].sort()).toEqual([...before].sort())
		const tally0 = (await world.dispatch({ cmd: 'query', what: 'tally', id: 0 }, 'cli')).answer as TallyAnswer
		expect(tally0.balance).toBe(-10)
	})

	it('query entity derives the stock/foil side from topology and reads the shared record (foil side is live, not stuck at 0)', async () => {
		// Guards the state-query rewrite: old entries stored `isStock`; the new reader derives it as `stock === id`
		// and reads balances off the one shared record. Diamond (0-1-3 / 0-2-3): payer 0 is stock on tallies 0,2;
		// payee 3 is foil on tallies 1,3. Plan 0 routes 0→1→3, so tally 1 (3's foil side) must show the received value.
		const world = await settleDiamond(0)
		const payer = (await world.dispatch({ cmd: 'query', what: 'entity', id: 0 }, 'cli')).answer as EntityAnswer
		expect(payer.tallies.map((t) => t.tally)).toEqual([0, 2])
		expect(payer.tallies.every((t) => t.isStock)).toBe(true)
		const payee = (await world.dispatch({ cmd: 'query', what: 'entity', id: 3 }, 'cli')).answer as EntityAnswer
		expect(payee.tallies.map((t) => t.tally)).toEqual([1, 3])
		expect(payee.tallies.every((t) => !t.isStock)).toBe(true)
		// The foil-side read is live: tally 1 moved, and every entity-view tally agrees with `query tally`.
		expect(payee.tallies.some((t) => t.balance !== 0)).toBe(true)
		for (const view of [...payer.tallies, ...payee.tallies]) {
			const shared = (await world.dispatch({ cmd: 'query', what: 'tally', id: view.tally }, 'cli')).answer as TallyAnswer
			expect(view.balance).toBe(shared.balance)
			expect([view.stockCreditLimit, view.foilCreditLimit]).toEqual([100, 100])
		}
	})

	it('fails proceed with a planIndex out of range', async () => {
		const world = await settleDiamondReady()
		const result = await world.dispatch({ cmd: 'proceed', planIndex: 99 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/out of range/i)
	})

	it('answers query before any generate with an empty/zeroed answer, not a throw', async () => {
		const world = new World(VERSIONS)
		const entity = await world.dispatch({ cmd: 'query', what: 'entity', id: 0 }, 'cli')
		expect(entity.ok).toBe(true)
		expect((entity.answer as EntityAnswer).tallies).toEqual([])

		const tallyAnswer = await world.dispatch({ cmd: 'query', what: 'tally', id: 0 }, 'cli')
		expect((tallyAnswer.answer as TallyAnswer).balance).toBe(0)

		const payment = await world.dispatch({ cmd: 'query', what: 'payment' }, 'cli')
		expect((payment.answer as PaymentAnswer).active).toBe(false)
	})

	it('query network before any generate/load reports an absent network, not an empty one', async () => {
		const world = new World(VERSIONS)
		const result = await world.dispatch({ cmd: 'query', what: 'network' }, 'cli')
		expect(result.ok).toBe(true)
		expect((result.answer as NetworkAnswer).network).toBeUndefined()
	})

	it('query network after load returns bytes that reconstruct to the same entity/tally counts', async () => {
		const world = await loaded(diamond())
		const result = await world.dispatch({ cmd: 'query', what: 'network' }, 'cli')
		const serialized = (result.answer as NetworkAnswer).network
		expect(serialized).toBeDefined()
		const rebuilt = networkFromSerialized(serialized!)
		expect(rebuilt.entityCount).toBe(4)
		expect(rebuilt.tallies).toHaveLength(4)
	})

	it('query network preserves an Infinity (unlimited) credit limit through the null sentinel', async () => {
		const unlimited = net(2, [{ stock: 0, foil: 1, balance: 0, stockCreditLimit: Infinity, foilCreditLimit: Infinity }])
		const world = await loaded(unlimited)
		const result = await world.dispatch({ cmd: 'query', what: 'network' }, 'cli')
		const serialized = (result.answer as NetworkAnswer).network
		expect(serialized).toBeDefined()
		// JSON cannot carry Infinity: the serialised limit is the `null` sentinel on the wire…
		expect(serialized?.tallies[0].stockCreditLimit).toBeNull()
		// …and a round-trip back through networkFromSerialized reproduces the true Infinity limit.
		const rebuilt = networkFromSerialized(serialized!)
		expect(rebuilt.tallies[0].stockCreditLimit).toBe(Infinity)
		expect(rebuilt.tallies[0].foilCreditLimit).toBe(Infinity)
	})
})

describe('World.snapshot', () => {
	it('is empty/zeroed before any generate and never appends to the command log', () => {
		const world = new World(VERSIONS)
		const snapshot = world.snapshot()
		expect(snapshot.network).toBeUndefined()
		expect(snapshot.faults).toEqual([])
		expect(snapshot.payment).toEqual({ what: 'payment', active: false, found: false })
		expect(snapshot.log).toEqual([])
		// A read, not a command: capturing a snapshot must not grow the log a live client is tailing.
		world.snapshot()
		expect(world.log()).toEqual([])
	})

	it('reflects the settled attempt: the payment answer matches query payment and carries the full log + network', async () => {
		const world = await settleDiamond()
		const snapshot = world.snapshot()
		expect(snapshot.network?.entityCount).toBe(4)
		expect(snapshot.log.map((entry) => entry.cmd)).toEqual(['load', 'startPayment', 'discover', 'proceed'])

		// The snapshot's payment is the exact `query payment` answer, so a late client reads the attempt
		// identically to one that watched from the start.
		const queried = (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
		expect(snapshot.payment).toEqual(queried)
		expect(snapshot.payment.outcome).toBe('commit')
	})

	it('carries an injected fault in insertion order with a concrete fromTime', async () => {
		const world = await settleDiamondReady()
		await world.dispatch({ cmd: 'injectFault', target: { tally: 1 }, kind: 'cut-link', fromTime: 'atCursor' }, 'agent')
		const snapshot = world.snapshot()
		expect(snapshot.faults).toHaveLength(1)
		expect(snapshot.faults[0].kind).toBe('cut-link')
		expect(snapshot.faults[0].target).toEqual({ tally: 1 })
		// 'atCursor' is resolved to a concrete number at inject time — the snapshot never carries the sentinel.
		expect(typeof snapshot.faults[0].fromTime).toBe('number')
	})
})

/** A diamond World discovered but not yet settled (for the out-of-range proceed test). */
async function settleDiamondReady(): Promise<World> {
	const world = await loaded(diamond())
	await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
	await world.dispatch({ cmd: 'discover' }, 'agent')
	return world
}

describe('World generate — population recipe (host-resolved, self-contained)', () => {
	const population: Population = { size: 6, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
	const profile = (name: string, withProfile: string): Profile => ({
		name,
		properties: { creditGiven: { min: 100, max: 100 }, creditTaken: { min: 100, max: 100 } },
		partners: [{ withProfile, count: { min: 1, max: 1 }, direction: 'both' }],
	})
	const profiles: Record<string, Profile> = { a: profile('a', 'b'), b: profile('b', 'a') }
	const generate = { cmd: 'generate' as const, population, profiles, seed: 3 }

	/** The serialised network a World holds after a `generate`, as a stable JSON string for byte-comparison. */
	async function serialisedNetworkOf(world: World): Promise<string> {
		const answer = (await world.dispatch({ cmd: 'query', what: 'network' }, 'agent')).answer as NetworkAnswer
		return JSON.stringify(answer.network)
	}

	it('installs a profiled network and surfaces the generation report with the setup acknowledgement', async () => {
		const world = new World(VERSIONS)
		const result = await world.dispatch(generate, 'cli')
		expect(result.ok).toBe(true)
		expect(result.setup?.entityCount).toBe(6)
		// A population generate carries the report (generator-recipe / load setups leave it absent).
		expect(result.setup?.report).toBeDefined()
		expect(result.setup?.report?.flowClosure).toBeDefined()
		expect(Array.isArray(result.setup?.report?.unmetPreferences)).toBe(true)
	})

	it('query network returns the plain serialised network (meta.generator "profiled", no economy table)', async () => {
		const world = new World(VERSIONS)
		await world.dispatch(generate, 'cli')
		const answer = (await world.dispatch({ cmd: 'query', what: 'network' }, 'agent')).answer as NetworkAnswer
		expect(answer.network?.meta.generator).toBe(PROFILED_ID)
		expect(answer.network).not.toHaveProperty('properties') // the on-disk Network never carries profiles
	})

	it('is deterministic: the same population + seed twice yields a byte-identical serialised network', async () => {
		const once = new World(VERSIONS)
		await once.dispatch(generate, 'agent')
		const twice = new World(VERSIONS)
		await twice.dispatch(generate, 'agent')
		expect(await serialisedNetworkOf(once)).toBe(await serialisedNetworkOf(twice))
	})

	it('round-trips the population source through a saved trace header unchanged (plain JSON, no Infinity)', async () => {
		const world = new World(VERSIONS)
		await world.dispatch(generate, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 1, amount: 5, depth: 4 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		const saved = await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')
		const parsed = parseTrace((saved.saved?.trace ?? '').split('\n'))
		// The header embeds the scenario verbatim; a population source is JSON-safe, so it survives the round-trip.
		expect('population' in parsed.header.scenario.network).toBe(true)
	})
})

describe('World network conditions (generate/load conditions, conditionsSeed, budget)', () => {
	/** The recorded event stream of a saved trace, as a stable JSON string for byte-comparison. */
	function eventsJson(trace: string): string {
		return JSON.stringify([...parseTrace(trace.split('\n')).events()])
	}

	/** The minted session code the saved trace header recorded for the (one) query. */
	function sessionCodeOf(trace: string): string {
		return parseTrace(trace.split('\n')).header.queries[0].sessionCode
	}

	/** Drive load(diamond, build) → startPayment(0→3) → discover → proceed, returning the saved trace string. */
	async function conditionedDiamondTrace(build: BuildConditions & { entity?: 'real' | 'fast' }): Promise<string> {
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()), ...build }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed' }, 'agent')
		return (await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')).saved?.trace ?? ''
	}

	it('is additive, not a new default: a no-conditions run and an explicit {latency: constant 200} run record the identical event stream', async () => {
		// The byte-identity contract: conditions undefined ⇒ the EXACT { latency: constant 200 } / seed 0 / no-options
		// call the live/MCP path has always made. An explicit constant-200 block at conditionsSeed 0 (no budget) hits the
		// same buildSimNetwork args, so the recorded events must be byte-identical. Only the header PROVENANCE differs —
		// the explicit run stamps `conditions` into the header, the default run does not — so we compare events here.
		const bare = await conditionedDiamondTrace({})
		const explicit = await conditionedDiamondTrace({ conditions: { latency: { kind: 'constant', value: 200 } } })
		expect(eventsJson(bare)).toBe(eventsJson(explicit))

		// The provenance split the "add only when present" rule guarantees: the bare run's header carries no conditions,
		// the explicit run's does.
		expect('conditions' in parseTrace(bare.split('\n')).header.scenario).toBe(false)
		expect('conditions' in parseTrace(explicit.split('\n')).header.scenario).toBe(true)
	})

	it('a uniform latency spreads event times and replays byte-identically for a fixed conditionsSeed', async () => {
		const spec: ConditionsSpec = { latency: { kind: 'uniform', min: 100, max: 500 } }
		const once = await conditionedDiamondTrace({ conditions: spec, conditionsSeed: 7 })
		const twice = await conditionedDiamondTrace({ conditions: spec, conditionsSeed: 7 })
		// Replay determinism: same spec + same dedicated seed ⇒ byte-identical events.
		expect(eventsJson(once)).toBe(eventsJson(twice))

		// The per-link uniform draw spreads event times (more than one distinct time) and differs from the flat
		// constant-200 default — proving the supplied distribution actually drove the per-link latencies.
		const events = [...parseTrace(once.split('\n')).events()]
		expect(new Set(events.map((event) => event.time)).size).toBeGreaterThan(1)
		const flat = await conditionedDiamondTrace({ conditions: { latency: { kind: 'constant', value: 200 } } })
		expect(eventsJson(once)).not.toBe(eventsJson(flat))
	})

	it('reaches discovery (no capability refusal) for a sleepingFraction run on the fast entity', async () => {
		// sleepingFraction > 0 requires the `network-conditions` capability, which BOTH fast and real declare — so a
		// conditioned run is accepted, not refused. Guards the gate now that scenario() carries conditions (the gate
		// reads this.scenario() inside discover()).
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()), entity: 'fast', conditions: { sleepingFraction: 0.25 } }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const discovered = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(discovered.ok).toBe(true)
		expect(discovered.discovered).toBeDefined()
	})

	it('composes an injected link fault OVER the base conditions map and still produces a sane trace', async () => {
		// A base-latency conditions block sets every awake link to 100ms; a slow-link fault overlays a late latency on
		// one tally. The re-run must apply BOTH (the base map under the fault layer) and still discover a route + record
		// events — the conditions-plus-fault composition the design calls for.
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()), entity: 'fast', conditions: { latency: { kind: 'constant', value: 100 } } }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		expect((await world.dispatch({ cmd: 'discover' }, 'agent')).discovered?.found).toBe(true)
		// injectFault re-runs the attempt internally (rebuildAttempt → discover) with the fault composed over the base.
		const injected = await world.dispatch({ cmd: 'injectFault', target: { tally: 0 }, kind: 'slow-link', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)
		expect(injected.faultId).toBeDefined()
		// The diamond's other path still routes, and the re-run recorded a non-empty event stream under the composition.
		expect(((await world.dispatch({ cmd: 'listPlans' }, 'agent')).plans ?? []).length).toBeGreaterThan(0)
		expect(((await world.dispatch({ cmd: 'run' }, 'viewer')).cursor?.crossed ?? []).length).toBeGreaterThan(0)
	})

	it('keeps the conditions across a fault inject/remove re-run (back to the empty fault set ⇒ the same conditioned trace)', async () => {
		// The conditions live on the World, not reset by resetAttempt — so an inject-then-remove cycle (back to an empty
		// fault set) re-discovers with the SAME conditions and reproduces the SAME trace (header provenance included).
		const spec: ConditionsSpec = { latency: { kind: 'uniform', min: 100, max: 500 } }
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()), entity: 'fast', conditions: spec, conditionsSeed: 3 }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed' }, 'agent')
		const before = (await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')).saved?.trace ?? ''

		const injected = await world.dispatch({ cmd: 'injectFault', target: { tally: 0 }, kind: 'slow-link', fromTime: 0 }, 'agent')
		await world.dispatch({ cmd: 'removeFault', faultId: injected.faultId as string }, 'agent')
		const after = (await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')).saved?.trace ?? ''
		expect(after).toBe(before)
	})

	it('does not change the minted sessionCode when conditions are added (conditions draw from a dedicated stream)', async () => {
		const bare = await conditionedDiamondTrace({})
		const conditioned = await conditionedDiamondTrace({ conditions: { latency: { kind: 'uniform', min: 100, max: 500 } }, conditionsSeed: 9 })
		// The conditions stream is independent of the harness's shared random that mints session codes, so the SAME
		// network + query mints the SAME sessionCode with or without conditions (the viewer keys its lazy index on it).
		expect(sessionCodeOf(conditioned)).toBe(sessionCodeOf(bare))
	})
})
