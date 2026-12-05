/**
 * Drives the pure {@link createServiceSession} adapter against a **real** `World` (the same platform-neutral
 * `tallysim` core the live service runs), so the authentic session codes + link nonces genuinely exercise the
 * de-anonymiser and the found-route reconstruction — not hand-faked nonces. The fake frame source dispatches each
 * command through the World, wraps its `CommandResult` into an `applied` frame (stripping `saved`), and feeds it
 * back; the session's own `send` sink pushes commands the test then mirrors through the same World, so the auto
 * `query { what: 'network' }` / `query { what: 'payment' }` the adapter issues are driven to completion too.
 */

import {
	FORMAT_VERSION,
	World,
	compileConditions,
	networkToSerialized,
	type Command,
	type CommandResult,
	type ConditionsSpec,
	type Issuer,
	type Network,
	type SerializedNetwork,
	type Tally,
} from 'tallysim'
import { activityLine, createServiceSession, reconstructNetworkText, reconstructTraceText, type ServiceSession } from './service-session.js'
import { indexTrace, type TraceIndex } from '../core/trace-index.js'
import type { AppliedResult } from './service-client.js'

const VERSIONS = { tallysimVersion: 't', tallynetVersion: 't' }

/** A finite-capacity tally with square balance (limits 100 ⇒ an amount-10 lift routes + commits). */
function tally(stock: number, foil: number): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }
}

/** A diamond A(0)→D(3): two disjoint routes A→B→D (tallies 0,1) and A→C→D (tallies 2,3) — always commits. */
function diamond(): Network {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION },
	}
}

/** Reduce a {@link CommandResult} to an `applied` frame's result (strip the `save` bytes → presence booleans). */
function toApplied(result: CommandResult): AppliedResult {
	const { saved, ...rest } = result
	return saved === undefined ? rest : { ...rest, saved: { trace: saved.trace !== undefined, metrics: saved.metrics !== undefined } }
}

/** A fake frame source over one real World: `deliver` dispatches + feeds back; `pump` drains the session's sends. */
interface Harness {
	world: World
	session: ServiceSession
	deliver(command: Command, issuer: Issuer): Promise<void>
	pump(): Promise<void>
	/** Dispatch one viewer command through the session, then drain it (and any it triggers). */
	drive(command: Command): Promise<void>
}

function makeHarness(myIssuer: Issuer = 'viewer'): Harness {
	const world = new World(VERSIONS)
	const outbound: Command[] = []
	const session = createServiceSession({ send: (command) => outbound.push(command) })
	async function deliver(command: Command, issuer: Issuer): Promise<void> {
		const result = await world.dispatch(command, issuer)
		session.receiveApplied(toApplied(result))
	}
	// The session's own commands (its dispatch + the auto-queries it issues to follow the world) come back tagged
	// with THIS client's own label — `'viewer'` for a first browser, or e.g. `'viewer 2'` for a later one.
	async function pump(): Promise<void> {
		while (outbound.length > 0) {
			await deliver(outbound.shift() as Command, myIssuer)
		}
	}
	async function drive(command: Command): Promise<void> {
		session.dispatch(command)
		await pump()
	}
	return { world, session, deliver, pump, drive }
}

/** The diamond's standard A(0)→D(3) payment command. */
const DIAMOND_PAYMENT: Command = { cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }

describe('createServiceSession — generate pipeline', () => {
	it('attach(empty) → generate → query(network) → startPayment → discover → listPlans → proceed → run builds the index', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer') // attach to an empty world

		await h.drive({ cmd: 'generate', generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 })
		// The generate applied carries only setup counts; the adapter auto-queries the network before drawing.
		expect(h.session.state().awaitingNetwork).toBe(false)
		expect(h.session.state().network?.entityCount).toBe(8)

		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'listPlans' }) // may be a no-route failure for this generator/seed; route assertions live in the load test
		await h.drive({ cmd: 'proceed' })
		await h.drive({ cmd: 'run' })

		const state = h.session.state()
		// The index/session code are minted lazily from the first streamed event (never from a metadata frame).
		expect(state.sessionCode).toBeDefined()
		expect(state.index).toBeDefined()
		const code = state.sessionCode as string
		const events = state.index?.eventsForSession(code) ?? []
		expect(events.length).toBeGreaterThan(0)
		// Arrival order is time order (the writer emits in (time, seq) order).
		const times = events.map((event) => event.time)
		expect(times).toEqual([...times].sort((a, b) => a - b))
		expect(state.index?.timeBounds()).toBeDefined()
		// The header embeds the generate recipe verbatim (provenance), not a materialised network.
		const source = state.index?.header.scenario.network
		expect(source && 'generator' in source ? source.generator : undefined).toBe('uniform')
		// The activity list is issuer-tagged, one entry per applied command (incl. the auto network query).
		expect(state.activity.some((entry) => entry.cmd === 'generate' && entry.issuer === 'viewer')).toBe(true)
		expect(state.activity.some((entry) => entry.cmd === 'query')).toBe(true)
	})

	it('round-trips an unlimited-capacity network (Infinity ↔ null)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'generate', generator: 'uniform', params: { entityCount: 6, meanDegree: 3 }, capacity: { kind: 'unlimited' }, seed: 2 })

		const state = h.session.state()
		expect(state.serializedNetwork?.tallies.some((t) => t.stockCreditLimit === null || t.foilCreditLimit === null)).toBe(true)
		expect(state.network?.tallies.some((t) => t.stockCreditLimit === Infinity || t.foilCreditLimit === Infinity)).toBe(true)
	})
})

describe('createServiceSession — found routes + settlement (load diamond)', () => {
	it('reconstructs found-plan routes that deanonymise to contiguous node paths and settles to commit', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'listPlans' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		await h.drive({ cmd: 'run' })

		const state = h.session.state()
		const code = state.sessionCode as string
		expect(state.plans).toHaveLength(2)

		const routes = state.routeSource.routesForSession(code)
		expect(routes).toHaveLength(2)
		// The nonces resolve to a contiguous node path via the REAL de-anonymiser (authentic makeNonce inversion).
		for (const route of routes ?? []) {
			const nodes = state.deanon?.nodePathOfPlanPath(code, route.from, route.linkNonces)
			expect(nodes).toBeDefined()
			expect((nodes as number[])[0]).toBe(0)
			expect((nodes as number[])[(nodes as number[]).length - 1]).toBe(3)
		}
		// A session code that was never issued yields no routes (the exact gate controls.ts relies on).
		expect(state.routeSource.routesForSession('not-a-session')).toBeUndefined()

		// The derived payment reader carries the authoritative found / chosen / outcome (via the auto query payment).
		expect(state.payment.found).toBe(true)
		expect(state.payment.chosenPlanIndex).toBe(0)
		expect(state.payment.outcome).toBe('commit')
		expect(state.conditions).toBeDefined()
	})

	it('folds a query(metrics) answer into derived state (query + settled lift)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		expect(h.session.state().metrics).toBeUndefined() // not asked yet

		await h.drive({ cmd: 'listPlans' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		await h.drive({ cmd: 'run' })
		await h.drive({ cmd: 'query', what: 'metrics' })

		const metrics = h.session.state().metrics
		expect(metrics?.what).toBe('metrics')
		expect(metrics?.query).toBeDefined() // discovery ran
		expect(metrics?.lift?.outcome).toBe('commit') // the lift settled

		// A fresh attempt (startPayment) clears the stale cost reading.
		await h.drive(DIAMOND_PAYMENT)
		expect(h.session.state().metrics).toBeUndefined()
	})
})

describe('createServiceSession — reconstructed saveables (8.45 Save ▸ Output / Network)', () => {
	it('round-trips a reconstructed trace back to the same events, network and header', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'listPlans' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		await h.drive({ cmd: 'run' })

		const state = h.session.state()
		const index = state.index as TraceIndex
		const serializedNetwork = state.serializedNetwork as SerializedNetwork
		expect(index).toBeDefined()
		expect(serializedNetwork).toBeDefined()
		expect(index.allEvents().length).toBeGreaterThan(0)

		const text = reconstructTraceText(index, serializedNetwork)
		// NDJSON: every line, the last one included, ends with a newline (the CLI writer's shape).
		expect(text.endsWith('\n')).toBe(true)

		// Reloading the reconstructed trace rebuilds the identical run.
		const rebuilt = indexTrace(text.split('\n'))
		expect(rebuilt.allEvents()).toEqual(index.allEvents())
		expect(networkToSerialized(rebuilt.network)).toEqual(serializedNetwork)
		expect(rebuilt.header).toEqual(index.header)
	})

	it('reconstructs a lone `network` NDJSON line (Save ▸ Network)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })

		const serializedNetwork = h.session.state().serializedNetwork as SerializedNetwork
		const netText = reconstructNetworkText(serializedNetwork)
		const lines = netText.split('\n').filter((line) => line.trim() !== '')
		expect(lines).toHaveLength(1)
		const parsed = JSON.parse(lines[0]) as { kind: string; network: SerializedNetwork }
		expect(parsed.kind).toBe('network')
		expect(parsed.network).toEqual(serializedNetwork)
	})
})

describe('createServiceSession — snapshot paths', () => {
	it('renders an agent-driven world from the attach snapshot (not an empty world)', async () => {
		// An agent drove this world to a committed payment BEFORE the viewer attaches.
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()) }, 'cli')
		await world.dispatch(DIAMOND_PAYMENT, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')

		const session = createServiceSession({ send: () => undefined })
		session.setConnection('connected')
		session.receiveSnapshot(world.snapshot(), 'viewer')

		const state = session.state()
		expect(state.network?.entityCount).toBe(4)
		expect(state.serializedNetwork).toBeDefined()
		expect(state.payment.found).toBe(true)
		expect(state.payment.outcome).toBe('commit')
		// The activity list seeds from the command log, carrying each entry's real issuer.
		expect(state.activity.map((entry) => entry.cmd)).toEqual(['load', 'startPayment', 'discover', 'proceed'])
		expect(state.activity[0].issuer).toBe('cli')
		expect(state.activity[1].issuer).toBe('agent')
	})

	it('treats a fresh snapshot as a full reset (reconnect yields a fresh snapshot, not a replay)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'listPlans' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		await h.drive({ cmd: 'run' })
		expect(h.session.state().index).toBeDefined() // built up derived state…

		// A reconnect delivers a brand-new snapshot from a fresh (empty) world (and a fresh assigned label).
		h.session.receiveSnapshot(new World(VERSIONS).snapshot(), 'viewer')
		const reset = h.session.state()
		expect(reset.network).toBeUndefined()
		expect(reset.index).toBeUndefined()
		expect(reset.sessionCode).toBeUndefined()
		expect(reset.plans).toEqual([])
		expect(reset.payment).toEqual({ what: 'payment', active: false, found: false })
		expect(reset.faults).toEqual([])
	})
})

describe('createServiceSession — faults, errors, disconnect', () => {
	it('tracks viewer injectFault / removeFault off the applied stream', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })

		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		const faults = h.session.state().faults
		expect(faults).toHaveLength(1)
		expect(faults[0]).toMatchObject({ target: { entity: 1 }, kind: 'offline', fromTime: 0 })

		await h.drive({ cmd: 'removeFault', faultId: faults[0].id })
		expect(h.session.state().faults).toEqual([])
	})

	it('a NON-first viewer ("viewer 2") tracks its OWN injectFault and treats the first browser\'s as foreign', async () => {
		// This browser is the SECOND viewer: the server assigned it `'viewer 2'`, so its own commands (and the auto-
		// queries the session issues) come back tagged `'viewer 2'`. The provenance FIFO + the local fault set key off
		// `myIssuer` (the snapshot's `you`), NOT the literal `'viewer'`, so the fault must still land — this is the core
		// guard for the per-client fix (under the old `=== 'viewer'` code this would silently fail for a second browser).
		const h = makeHarness('viewer 2')
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer 2')
		expect(h.session.state().you).toBe('viewer 2')

		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })

		// Its own inject (applied tagged `'viewer 2'` === myIssuer) lands in its local fault set.
		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		expect(h.session.state().faults).toHaveLength(1)
		expect(h.session.state().faults[0]).toMatchObject({ target: { entity: 1 }, kind: 'offline' })

		// A fault injected by the FIRST browser (`'viewer'`) is FOREIGN to this one: it has no local provenance here,
		// so it is NOT added to this client's fault set (a foreign fault surfaces only on the next snapshot).
		await h.deliver({ cmd: 'injectFault', target: { entity: 2 }, kind: 'offline', fromTime: 0 }, 'viewer')
		expect(h.session.state().faults).toHaveLength(1)
	})

	it('resets the run-derived index on a viewer inject/remove so a follow-up run rebuilds a clean one (faults + payment survive)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'run' })
		expect(h.session.state().index).toBeDefined() // the discovery run built the index

		// A viewer inject makes the service re-run the attempt (a NEW trace under the same session code). The adapter
		// must DROP the stale index so the next run rebuilds a clean one — not `addAll` fresh events onto stale ones —
		// while the accumulated fault set and the active payment survive the reset.
		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		const afterInject = h.session.state()
		expect(afterInject.faults).toHaveLength(1)
		expect(afterInject.index).toBeUndefined()
		expect(afterInject.sessionCode).toBeUndefined()
		expect(afterInject.payment.active).toBe(true)

		// Re-driving the fresh trace (the live panel's `paths`-phase re-drive sends discover+run; here `run` alone over
		// the already-rebuilt World trace suffices) rebuilds a clean index.
		await h.drive({ cmd: 'run' })
		expect(h.session.state().index).toBeDefined()

		// Removing the fault resets the index again; the next run rebuilds once more, with the fault gone.
		await h.drive({ cmd: 'removeFault', faultId: afterInject.faults[0].id })
		expect(h.session.state().index).toBeUndefined()
		expect(h.session.state().faults).toEqual([])
		await h.drive({ cmd: 'run' })
		expect(h.session.state().index).toBeDefined()
	})

	it('surfaces a doomed command (proceed before discover) as a step error, never a hang', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'proceed' }) // no discover has run
		expect(h.session.state().stepError).toBeDefined()
	})

	it('clears a stale step error once the viewer issues a new command', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'proceed' }) // doomed: no discover yet
		expect(h.session.state().stepError).toBeDefined()

		// A new viewer action clears the stale error; the now-valid flow leaves it clear through to commit.
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		expect(h.session.state().stepError).toBeUndefined()
	})

	it('a failed viewer inject does not desync later faults (the provenance FIFO stays aligned)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })

		// A doomed inject (entity out of range) comes back ok:false — its pending provenance must be unwound.
		await h.drive({ cmd: 'injectFault', target: { entity: 99 }, kind: 'offline', fromTime: 0 })
		expect(h.session.state().stepError).toBeDefined()
		expect(h.session.state().faults).toEqual([])

		// The next good inject must record ITS OWN target (entity 1), not inherit the stale failed one (entity 99).
		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		const faults = h.session.state().faults
		expect(faults).toHaveLength(1)
		expect(faults[0]).toMatchObject({ target: { entity: 1 }, kind: 'offline' })
	})

	it('routes a refused bad-actor fault to the dedicated faultError and clears it on a later accepted change', async () => {
		// The harness World defaults to the fast participant, which declares no `bad-actors` capability, so a `refuse`
		// fault is refused at inject time. The refusal must surface on the dedicated `faultError` (the Faults row shows
		// it steadily) — kept separate from `stepError`, which the panel's follow-up re-drive dispatches would clear.
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })

		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 })
		const refused = h.session.state()
		expect(refused.faultError).toMatch(/fast/)
		expect(refused.faultError).toMatch(/bad-actors/)
		expect(refused.faults).toEqual([]) // the refused fault was never added to the set

		// An accepted fault change (a network-conditions fault the fast entity runs) clears the refusal message.
		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 })
		expect(h.session.state().faultError).toBeUndefined()
		expect(h.session.state().faults).toHaveLength(1)
	})

	it('clears a refused faultError on a fresh startPayment', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 })
		expect(h.session.state().faultError).toBeDefined()

		// Starting a new attempt wipes the stale refusal — nothing is faulted yet.
		await h.drive(DIAMOND_PAYMENT)
		expect(h.session.state().faultError).toBeUndefined()
	})

	it('tolerates a mid-run disconnect (surfaces the state, does not throw)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		expect(() => h.session.setConnection('disconnected')).not.toThrow()
		expect(h.session.state().connection).toBe('disconnected')
		expect(h.session.state().network?.entityCount).toBe(4) // the already-built network survives the drop
	})
})

describe('createServiceSession — follows a foreign (agent/cli) driver (9.48)', () => {
	/** Deliver one foreign (agent) command, then drain the adapter's auto-queries (query network / query payment). */
	async function driveForeign(h: Harness, command: Command): Promise<void> {
		await h.deliver(command, 'agent')
		await h.pump()
	}

	/** The comparable shape of a found plan (independent of the engine-minted session code / its derived nonces). */
	function planShape(plan: { index: number; hops: number; capacity?: number; voters: readonly number[] }): unknown {
		return { index: plan.index, hops: plan.hops, capacity: plan.capacity, voters: plan.voters }
	}

	it('yields the same derived state whether an agent or the viewer drives the identical load-diamond sequence', async () => {
		// The viewer drives the whole diamond sequence itself.
		const vh = makeHarness()
		vh.session.setConnection('connected')
		vh.session.receiveSnapshot(vh.world.snapshot(), 'viewer')
		await vh.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await vh.drive(DIAMOND_PAYMENT)
		await vh.drive({ cmd: 'discover' })
		await vh.drive({ cmd: 'listPlans' })
		await vh.drive({ cmd: 'proceed', planIndex: 0 })
		await vh.drive({ cmd: 'run' })
		const viewer = vh.session.state()

		// An AGENT drives the identical sequence over a second world; the viewer only watches, pumping the auto-queries
		// (query network / query payment) the adapter issues to follow along.
		const fh = makeHarness()
		fh.session.setConnection('connected')
		fh.session.receiveSnapshot(fh.world.snapshot(), 'viewer')
		await driveForeign(fh, { cmd: 'load', network: networkToSerialized(diamond()) })
		await driveForeign(fh, DIAMOND_PAYMENT)
		await driveForeign(fh, { cmd: 'discover' })
		await driveForeign(fh, { cmd: 'listPlans' })
		await driveForeign(fh, { cmd: 'proceed', planIndex: 0 })
		await driveForeign(fh, { cmd: 'run' })
		const foreign = fh.session.state()

		// Network, payment, plans and the streamed run all match — the viewer followed the agent's world.
		expect(foreign.network?.entityCount).toBe(viewer.network?.entityCount)
		expect(foreign.payment.active).toBe(viewer.payment.active)
		expect(foreign.payment.found).toBe(viewer.payment.found)
		expect(foreign.payment.chosenPlanIndex).toBe(viewer.payment.chosenPlanIndex)
		expect(foreign.payment.outcome).toBe(viewer.payment.outcome)
		expect(foreign.payment.outcome).toBe('commit')
		// The recovered amount/depth (not just from/to) match the dispatched DIAMOND_PAYMENT — the adapter-side half of
		// 9.71's fix (the form-sync half lives in controls.ts's reflectForeignPicks, which is DOM-only and untested here).
		expect(foreign.payment.amount).toBe(viewer.payment.amount)
		expect(foreign.payment.depth).toBe(viewer.payment.depth)
		expect(foreign.payment.amount).toBe(10)
		expect(foreign.payment.depth).toBe(4)
		expect(foreign.plans.map(planShape)).toEqual(viewer.plans.map(planShape))
		expect(foreign.sessionCode).toBeDefined()
		const fCode = foreign.sessionCode as string
		const vCode = viewer.sessionCode as string
		expect(foreign.index?.eventsForSession(fCode).length).toBe(viewer.index?.eventsForSession(vCode).length)

		// The heart of the fix: a foreign `startPayment`'s payer/recipient were recovered via `query payment`, so the
		// found routes reconstruct — two contiguous 0 → 3 node paths, exactly as the viewer-driven load test asserts.
		const fRoutes = foreign.routeSource.routesForSession(fCode)
		expect(fRoutes).toHaveLength(2)
		for (const route of fRoutes ?? []) {
			const nodes = foreign.deanon?.nodePathOfPlanPath(fCode, route.from, route.linkNonces)
			expect(nodes).toBeDefined()
			expect((nodes as number[])[0]).toBe(0)
			expect((nodes as number[])[(nodes as number[]).length - 1]).toBe(3)
		}
		// Both LOADED the network (no generator recipe either way), so even the header scenario.network matches here. A
		// foreign *generate* would legitimately differ — its recipe is on no frame/query, so the header embeds the
		// materialised network (see headerNetworkSource / the foreign-generate header test below).
		expect(foreign.index?.header.scenario.network).toEqual(viewer.index?.header.scenario.network)
	})

	it('resets cleanly when an agent generates a new network mid-search (no stale carry-over)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		// The viewer drives its own payment partway over the diamond, building the index.
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'run' })
		expect(h.session.state().index).toBeDefined()
		expect(h.session.state().payment.active).toBe(true)

		// An agent generates a brand-new network on the same world. The viewer must follow it to a clean fresh-world
		// state: the new network, an inactive payment, no plans, no index/session — exactly a fresh generate.
		await driveForeign(h, { cmd: 'generate', generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 })

		const state = h.session.state()
		expect(state.network?.entityCount).toBe(8)
		expect(state.payment).toEqual({ what: 'payment', active: false, found: false })
		expect(state.plans).toEqual([])
		expect(state.index).toBeUndefined()
		expect(state.sessionCode).toBeUndefined()
		expect(state.awaitingNetwork).toBe(false)
	})

	it('embeds the materialised network in a foreign-generated run header (the recipe is unrecoverable)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		// An agent generates and drives a payment; the viewer never saw the generator recipe.
		await driveForeign(h, { cmd: 'generate', generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 })
		await driveForeign(h, DIAMOND_PAYMENT)
		await driveForeign(h, { cmd: 'discover' })
		await driveForeign(h, { cmd: 'run' })

		const source = h.session.state().index?.header.scenario.network
		// A foreign generate's recipe is on no frame/query, so the header falls back to the materialised network — it
		// has no `generator` field (a viewer-driven generate would carry one; see the generate-pipeline test above).
		expect(source).toBeDefined()
		expect(source && 'generator' in source).toBe(false)
		expect(source && 'materialized' in source).toBe(true)
	})

	it('auto-lists plans for a FOREIGN discover that found a route (so state.plans populates without the viewer)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		await driveForeign(h, { cmd: 'load', network: networkToSerialized(diamond()) })
		await driveForeign(h, DIAMOND_PAYMENT)
		await driveForeign(h, { cmd: 'discover' })

		// A foreign discover has no viewer-side reaction to ask for the plan list (the panel's `listPlans` reaction is
		// gated on the viewer's OWN `searching` phase). The adapter must auto-issue `listPlans` so `state.plans`
		// populates — the search-mount's precondition — for a foreign-driven search too.
		const afterDiscover = h.session.state()
		expect(afterDiscover.payment.found).toBe(true)
		expect(afterDiscover.plans.length).toBeGreaterThan(0)

		// The following run then builds a real index carrying events (the search-mount's other precondition).
		await driveForeign(h, { cmd: 'run' })
		const afterRun = h.session.state()
		expect(afterRun.index).toBeDefined()
		expect((afterRun.index?.allEvents().length ?? 0)).toBeGreaterThan(0)
	})

	it('does NOT auto-list plans for a VIEWER discover (reaction B owns that — no double-send)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()) })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })

		// The viewer's own discover found a route, but the adapter must NOT auto-issue listPlans for it — the panel's
		// reaction B does. Auto-issuing here too would double-send. With no explicit listPlans driven, plans stay empty.
		expect(h.session.state().payment.found).toBe(true)
		expect(h.session.state().plans).toEqual([])
	})
})

describe('createServiceSession — captured conditions (feat-tallysim-service-generate-conditions-viewer)', () => {
	/** Deliver one foreign (agent) command, then drain the adapter's auto-queries (query network / query payment). */
	async function driveForeign(h: Harness, command: Command): Promise<void> {
		await h.deliver(command, 'agent')
		await h.pump()
	}

	it('compiles AND records the CAPTURED conditions for a viewer-driven conditioned load', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		// lateFraction (not sleepingFraction) so routing still emits events on the 4-node diamond: a late node delays
		// but does NOT drop its links, so the discovery run still streams a non-empty event set that builds the index.
		const conditions: ConditionsSpec = { latency: { kind: 'constant', value: 200 }, lateFraction: 0.5, lateLatencyMs: 300 }
		await h.drive({ cmd: 'load', network: networkToSerialized(diamond()), conditions, conditionsSeed: 7, budget: { initialBudgetMs: 1000 } })
		await h.drive(DIAMOND_PAYMENT)
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'run' })

		const state = h.session.state()
		expect(state.index).toBeDefined()

		// ensureIndex compiled the CAPTURED set (a non-empty late set), not the old hard-coded empty one.
		const expected = compileConditions(diamond(), conditions, 7)
		expect(expected.late.size).toBeGreaterThan(0) // guard the fixture: lateFraction 0.5 over 4 nodes ⇒ 2 late
		expect([...state.conditions!.late].sort((a, b) => a - b)).toEqual([...expected.late].sort((a, b) => a - b))
		expect(state.conditions!.late.size).toBeGreaterThan(0)

		// buildHeader recorded the captured provenance, so a Save ▸ Output of this run carries the same conditions.
		expect(state.index!.header.scenario.conditions).toEqual(conditions)
		expect(state.index!.header.scenario.conditionsSeed).toBe(7)
		expect(state.index!.header.scenario.budget).toEqual({ initialBudgetMs: 1000 })
	})

	it('falls back to the empty/ideal conditions for a FOREIGN conditioned load (provenance on no frame)', async () => {
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')

		// The agent drives the identical conditioned load; the agent's conditions ride the wire but leave NO dispatch
		// record on this viewer, so the adapter compiles the empty/ideal set and records no header conditions.
		const conditions: ConditionsSpec = { latency: { kind: 'constant', value: 200 }, lateFraction: 0.5, lateLatencyMs: 300 }
		await driveForeign(h, { cmd: 'load', network: networkToSerialized(diamond()), conditions, conditionsSeed: 7, budget: { initialBudgetMs: 1000 } })
		await driveForeign(h, DIAMOND_PAYMENT)
		await driveForeign(h, { cmd: 'discover' })
		await driveForeign(h, { cmd: 'run' })

		const state = h.session.state()
		expect(state.index).toBeDefined()
		expect(state.conditions!.late.size).toBe(0)
		expect(state.conditions!.sleeping.size).toBe(0)
		expect('conditions' in state.index!.header.scenario).toBe(false)
	})
})

describe('activityLine — issuer-tagged command log line (8.435)', () => {
	it('labels THIS client\'s own commands "you" and keeps agent / cli as-is', () => {
		// The first browser's own label is `'viewer'`, so its own commands read "you".
		expect(activityLine({ seq: 1, issuer: 'viewer', cmd: 'generate' }, 'viewer')).toBe('you: generate network')
		expect(activityLine({ seq: 2, issuer: 'agent', cmd: 'injectFault' }, 'viewer')).toBe('agent: inject fault')
		expect(activityLine({ seq: 3, issuer: 'cli', cmd: 'proceed' }, 'viewer')).toBe('cli: settle')
	})

	it('renders the own label "you" and ANOTHER viewer\'s label verbatim (relative to myIssuer)', () => {
		// This is the whole point of per-client labels: two browsers each render their OWN label as "you" and the
		// other's verbatim, so neither mistakes the other's actions for its own.
		// This client is the FIRST browser (`'viewer'`):
		expect(activityLine({ seq: 1, issuer: 'viewer', cmd: 'discover' }, 'viewer')).toBe('you: search for paths')
		expect(activityLine({ seq: 2, issuer: 'viewer 2', cmd: 'discover' }, 'viewer')).toBe('viewer 2: search for paths')
		// This client is the SECOND browser (`'viewer 2'`): the mapping flips — its own label is "you", the first's verbatim.
		expect(activityLine({ seq: 3, issuer: 'viewer 2', cmd: 'discover' }, 'viewer 2')).toBe('you: search for paths')
		expect(activityLine({ seq: 4, issuer: 'viewer', cmd: 'discover' }, 'viewer 2')).toBe('viewer: search for paths')
	})

	it('phrases every command kind in plain screen words (no node / edge / query / session jargon)', () => {
		const say = (cmd: Parameters<typeof activityLine>[0]['cmd']): string => activityLine({ seq: 0, issuer: 'viewer', cmd }, 'viewer')
		expect(say('startPayment')).toBe('you: start payment')
		expect(say('discover')).toBe('you: search for paths')
		expect(say('listPlans')).toBe('you: list paths')
		expect(say('run')).toBe('you: run')
		expect(say('query')).toBe('you: query state')
		expect(say('load')).toBe('you: load network')
		expect(say('step')).toBe('you: step')
		expect(say('proceed')).toBe('you: settle')
		expect(say('save')).toBe('you: save')
		expect(say('removeFault')).toBe('you: remove fault')
		expect(say('injectFault')).toBe('you: inject fault')
		expect(say('generate')).toBe('you: generate network')
	})
})
