/**
 * The fault-injection tests for the {@link World}: inject a timed fault, watch the payment's outcome change,
 * and prove the same fault set replays to the same bytes. A fault is not applied to a paused engine — it
 * carries an effective-from simulated time and injecting/removing one re-runs the current attempt from a
 * clean build (`world.ts`'s `rebuildAttempt`). The fast entity declares no `bad-actors` capability, so a
 * `refuse`/`non-relay`/`vote-void` fault is refused up front (`ok:false` at inject time) and its detailed
 * end-to-end behaviour runs on the real entity (the `real entity e2e` describe block below); the World-mechanics
 * tests here therefore drive the kept network-conditions faults (`cut-link`/`slow-link`/`offline`/`slow`). Covers the
 * bad-actor refusal, the dropped-target deadline void, `removeFault` restoring the prior outcome, a never-firing
 * late fault (a no-op), determinism, and the `ok:false` target/id validation. See `docs/design.md` § Control —
 * faults and § Failure injection in the consensus phase.
 */

import { FORMAT_VERSION, networkToSerialized, type Network, type Tally } from '../model.js'
import { registerRealEntity } from '../sim/register-real.js'
import type { PaymentAnswer, TallyAnswer } from './state-query.js'
import { World } from './world.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

/** A square tally (balance 0) with equal credit limits both ways. */
function tally(stock: number, foil: number, limit = 100): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** A hand-built network with test provenance. */
function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A line `0–1–2–3`, one tally per consecutive pair (tallies 0,1,2), so `0→3` routes only through 1 and 2. */
function line4(): Network {
	return net(4, [tally(0, 1), tally(1, 2), tally(2, 3)])
}

/** A diamond: A(0)→D(3) routes two disjoint ways, A→B→D (tallies 0,1) and A→C→D (tallies 2,3). */
function diamond(): Network {
	return net(4, [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)])
}

/**
 * Load a hand-built network into a fresh World. `entity` names the implementation each attempt runs on — omitted
 * (or `undefined`) is the fast stand-in, exactly `new World(VERSIONS)`; `'real'` selects the taleus-core entity
 * (a `registerRealEntity()` must have run — the real-entity suite's `beforeAll` does it). Passing `undefined`
 * triggers the constructor's own default, so the fast-entity tests build byte-identically to before.
 */
async function loaded(network: Network, entity?: string): Promise<World> {
	const world = new World(VERSIONS, entity)
	await world.dispatch({ cmd: 'load', network: networkToSerialized(network) }, 'cli')
	return world
}

/** The set of tally indices whose balance has moved away from 0 (the hops a commit booked). */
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

/** `query payment` on `world`, as its typed answer. */
async function payment(world: World): Promise<PaymentAnswer> {
	return (await world.dispatch({ cmd: 'query', what: 'payment' }, 'cli')).answer as PaymentAnswer
}

/** Drive a line `0→3` attempt through discover + proceed (one route, so plan 0 is the only pick). `entity` as in {@link loaded}. */
async function settleLine(network = line4(), entity?: string): Promise<World> {
	const world = await loaded(network, entity)
	await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 6 }, 'agent')
	await world.dispatch({ cmd: 'discover' }, 'agent')
	await world.dispatch({ cmd: 'proceed' }, 'agent')
	return world
}

describe('World fault injection', () => {
	// ── The fast entity refuses bad-actor faults up front: refuse / non-relay / vote-void need `bad-actors` ────
	it.each(['refuse', 'non-relay', 'vote-void'] as const)(
		'refuses a %s fault on the fast entity (ok:false, naming fast, bad-actors and the fault)',
		async (kind) => {
			// The fast entity does not declare `bad-actors`, so `injectFault` refuses at inject time rather than
			// letting a broken attempt surface on the next proceed. The end-to-end behaviour each of these faults
			// used to assert (a refused-promise void, non-relay recovery via contact points, a voted-no-commit by a
			// gated self-voter) run on the real entity — see the `real entity e2e` describe block below.
			const world = await loaded(line4())
			await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 6 }, 'agent')
			await world.dispatch({ cmd: 'discover' }, 'agent')
			const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind, fromTime: 0 }, 'agent')
			expect(injected.ok).toBe(false)
			expect(injected.error).toMatch(/fast/)
			expect(injected.error).toMatch(/bad-actors/)
			expect(injected.error).toMatch(new RegExp(`${kind} fault`))
			expect(injected.faultId).toBeUndefined()
		},
	)

	// ── The sleeping/dropped-target asymmetry: the final hop is found but cannot settle ───────────────────────
	it('cuts the final hop to the payee: the route is still found but the lift deadline-voids (voted-no-commit)', async () => {
		const world = await settleLine()
		// A clean run commits all three hops.
		expect((await payment(world)).outcome).toBe('commit')

		// Tally 2 is the 2–3 link, the final hop to payee 3. Discovery resolves it as a peer-match terminus (never
		// exercises the link), so the route is still FOUND; the commit push then crosses the dark link and is lost,
		// the promise set never completes, and the reachable self-voting origin casts NC at its deadline ⇒ void.
		const injected = await world.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.found).toBe(true)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('voted-no-commit')
		expect((await movedTallies(world, 3)).size).toBe(0)
	})

	// ── removeFault re-runs without the fault, restoring the prior outcome byte-for-byte ──────────────────────
	it('removeFault restores the pre-fault commit, byte-identical to the no-fault run', async () => {
		const clean = await settleLine()
		const cleanSaved = await clean.dispatch({ cmd: 'save', what: 'both' }, 'cli')

		const world = await settleLine()
		// cut-link on the final hop (tally 2) voids the lift (voted-no-commit) — a network-conditions fault the fast
		// entity runs; the removed-fault run then restores the clean commit. (The old refuse variant moves to 9.4.)
		const injected = await world.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 0 }, 'agent')
		expect((await payment(world)).outcome).toBe('void')

		const removed = await world.dispatch({ cmd: 'removeFault', faultId: injected.faultId ?? '' }, 'agent')
		expect(removed.ok).toBe(true)
		expect((await payment(world)).outcome).toBe('commit')

		// The restored run is byte-identical to the attempt that never saw a fault (same seeds, empty fault set).
		const restored = await world.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		expect(restored.saved?.trace).toBe(cleanSaved.saved?.trace)
		expect(restored.saved?.metrics).toBe(cleanSaved.saved?.metrics)
	})

	it('removeFault on an unknown id fails ok:false and leaves the attempt untouched', async () => {
		const world = await settleLine()
		expect((await payment(world)).outcome).toBe('commit')
		const removed = await world.dispatch({ cmd: 'removeFault', faultId: 'f999' }, 'agent')
		expect(removed.ok).toBe(false)
		expect(removed.error).toMatch(/no such fault/i)
		// The committed attempt is unchanged.
		expect((await payment(world)).outcome).toBe('commit')
	})

	// ── A late fromTime never fires: the attempt settles exactly as before ────────────────────────────────────
	it('a fromTime past the whole attempt never fires: the outcome is unchanged (a no-op, not an error)', async () => {
		const world = await settleLine()
		const before = await movedTallies(world, 3)
		expect((await payment(world)).outcome).toBe('commit')

		const injected = await world.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 10_000_000 }, 'agent')
		expect(injected.ok).toBe(true)
		// The clock never reaches the fault's effective-from time, so the commit stands and the same hops moved.
		expect((await payment(world)).outcome).toBe('commit')
		expect([...(await movedTallies(world, 3))].sort()).toEqual([...before].sort())
	})

	// The off-route byte-identity E2E (a `refuse` off the taken route is a no-op) needs a bad-actor fault the fast
	// entity refuses, so it runs on the real entity — see `describe('World fault injection — real entity e2e', …)`
	// below ("an off-route refuse is a byte-identical no-op").

	// ── Determinism: an inject at a read-off event time replays to the same bytes ─────────────────────────────
	it('is deterministic: injecting a cut-link at a read-off event time yields byte-identical trace + metrics', async () => {
		// Read a concrete event time off a deterministic run (the inject stores the resolved number, never a cursor).
		const probe = await settleLine()
		const ran = await probe.dispatch({ cmd: 'run' }, 'cli')
		const crossed = ran.cursor?.crossed ?? []
		expect(crossed.length).toBeGreaterThan(0)
		const atTime = crossed[0].time

		// cut-link (a network-conditions fault the fast entity runs) stands in for the old refuse here — the
		// assertion is byte-stability of the injection timing, not the fault's outcome. (refuse moves to 9.4.)
		const injectAt = async (fromTime: number): Promise<{ trace?: string; metrics?: string }> => {
			const world = await settleLine()
			await world.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime }, 'agent')
			return (await world.dispatch({ cmd: 'save', what: 'both' }, 'cli')).saved ?? {}
		}
		const first = await injectAt(atTime)
		const second = await injectAt(atTime)
		expect(first.trace).toBe(second.trace)
		expect(first.metrics).toBe(second.metrics)
	})

	it('resolves fromTime: atCursor to the cursor event time and stores it (determinism independent of cursor)', async () => {
		// Inject atCursor with the cursor at 0 vs. at end: both resolve to a concrete stored number, so the
		// re-run's outcome does not depend on where the cursor happened to sit when the fault was injected.
		const atStart = await settleLine()
		await atStart.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 'atCursor' }, 'agent')

		const atEnd = await settleLine()
		await atEnd.dispatch({ cmd: 'run' }, 'cli')
		await atEnd.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 'atCursor' }, 'agent')

		const a = await atStart.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		const b = await atEnd.dispatch({ cmd: 'save', what: 'both' }, 'cli')
		expect(a.saved?.trace).toBe(b.saved?.trace)
		expect(a.saved?.metrics).toBe(b.saved?.metrics)
	})

	// The two-fault compose E2E (slow-link + refuse ⇒ refused-promise void) needs a bad-actor fault the fast entity
	// refuses, so it runs on the real entity — see the real-entity e2e block below ("a two-fault compose …").

	// ── ok:false target/pairing validation ───────────────────────────────────────────────────────────────────
	it('fails injectFault with an out-of-range entity target', async () => {
		const world = await settleLine()
		const result = await world.dispatch({ cmd: 'injectFault', target: { entity: 99 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/entity out of range/i)
	})

	it('fails injectFault with an out-of-range tally target', async () => {
		const world = await settleLine()
		const result = await world.dispatch({ cmd: 'injectFault', target: { tally: 99 }, kind: 'cut-link', fromTime: 0 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/tally out of range/i)
	})

	it('fails injectFault when a tally-kind gets an entity target (wrong pairing)', async () => {
		const world = await settleLine()
		const result = await world.dispatch({ cmd: 'injectFault', target: { entity: 0 }, kind: 'cut-link', fromTime: 0 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/tally/i)
	})

	it('fails injectFault when an entity-kind gets a tally target (wrong pairing)', async () => {
		const world = await settleLine()
		const result = await world.dispatch({ cmd: 'injectFault', target: { tally: 0 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/entity/i)
	})

	it('fails injectFault before a payment is started', async () => {
		const world = await loaded(line4())
		const result = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(result.ok).toBe(false)
	})

	it('fails injectFault with a negative fromTime', async () => {
		const world = await settleLine()
		const result = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: -1 }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/fromTime/i)
	})

	// The non-relay heal E2E (principle 3: stranded members pull the settled record via contact points) and the
	// vote-void E2E (a gated self-voter casts NC ⇒ voted-no-commit) both need a bad-actor fault the fast entity
	// refuses, so they run on the real entity — see the real-entity e2e block below ("a non-relay interior node
	// heals …" and "a vote-void on the self-voting origin …").

	// ── offline / slow on an INTERIOR hop break discovery (unlike a final-hop link fault) ─────────────────────
	it('an offline interior entity severs discovery: no route is found', async () => {
		// Entity 1 sits between payer 0 and payee 3; dropping BOTH its incident links from time 0 cuts the only
		// path, so discovery finds nothing (contrast the final-hop cut-link, which is still found as a terminus).
		const world = await loaded(line4())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 5, depth: 6 }, 'agent')
		await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'offline', fromTime: 0 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		expect((await payment(world)).found).toBe(false)
	})

	it('a slow interior hop breaks discovery: SLOW_LATENCY_MS exceeds a discovery round budget', async () => {
		// Same interior hop, but slowed rather than dropped. The 120_000 ms slow latency exceeds a discovery round's
		// budget, so the interior hop never answers in time and no route is found — the floor under the constant's
		// "a slow interior hop breaks route-finding" contract.
		const world = await loaded(line4())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 5, depth: 6 }, 'agent')
		await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'slow', fromTime: 0 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		expect((await payment(world)).found).toBe(false)
	})

	// ── settleError: a re-run that shrinks the plan set below the caller's explicit index does not silently re-settle ──
	it('reports settleError when a post-inject re-run shrinks the plan set below an explicit planIndex', async () => {
		// Diamond, settle route 1 (A→C→D) explicitly, then cut that route's interior node. The re-run re-discovers
		// just route 0 (one plan), so the replayed `proceed planIndex:1` is now out of range: rather than silently
		// settling route 0, the attempt stays unsettled and `query payment` surfaces a settleError.
		const world = await loaded(diamond())
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		expect((await world.dispatch({ cmd: 'proceed', planIndex: 1 }, 'agent')).settled?.outcome).toBe('commit')

		// Entity 2 is on route 1 (A→C→D) only; taking it offline removes that route from discovery.
		const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 2 }, kind: 'offline', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.settleError).toMatch(/out of range/i)
		// Not silently re-settled onto the surviving route: the attempt has no committed outcome.
		expect(answer.outcome).toBeUndefined()
	})
})

describe('World fault injection — real entity e2e (the bad-actor behaviour the fast entity refuses)', () => {
	// These are the end-to-end runs the moved NOTEs above (`:157`, `:198`, `:243`) name: the real entity DECLARES
	// `bad-actors`, so a `refuse` / `non-relay` / `vote-void` fault injects `ok:true` and the lift actually settles,
	// where the fast entity refuses the same fault up front. `registerRealEntity()` is idempotent, so a `beforeAll`
	// here is safe even alongside the other suites that register it. The World is built with `new World(VERSIONS,
	// 'real')` via the `'real'` arg threaded through `loaded` / `settleLine`.
	beforeAll(registerRealEntity)

	it('a load carrying entity:real routes to the real entity on a fast-default World (refuse ⇒ void)', async () => {
		// The per-command `entity` field — not just the constructor arg — selects the participant. Build a DEFAULT
		// (fast) World, but name `entity: 'real'` on the load: the real entity runs, so a refuse on the taken route
		// injects ok:true and voids. (On a fast World the same fault is refused up front — the fast-entity block above.)
		const world = new World(VERSIONS) // fast default — overridden by the load's entity
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line4()), entity: 'real' }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 6 }, 'agent')
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed' }, 'agent')
		expect((await payment(world)).outcome).toBe('commit')

		const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('refused-promise')
	})

	it('a refuse on a taken-route node voids the lift with refused-promise (and books nothing)', async () => {
		// line4, 0→3 over 0-1-2-3; a clean real run commits all three hops, then a refuse on the on-route entity 1
		// signs NP ⇒ the whole lift voids. The inject is `ok:true` (real declares bad-actors, unlike fast above).
		const world = await settleLine(line4(), 'real')
		expect((await payment(world)).outcome).toBe('commit')

		const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.found).toBe(true)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('refused-promise')
		expect((await movedTallies(world, 3)).size).toBe(0) // a void books nothing
	})

	it('an off-route refuse is a byte-identical no-op (the refuser never participates — principle 5 containment)', async () => {
		// diamond: plan 0 is A→B→D (0-1-3); entity 2 lies only on the A→C→D route, off plan 0. A refuse on entity 2
		// therefore never promises on the taken route, so the saved trace + metrics must be byte-identical to a clean
		// run. (This is the `:157` NOTE's E2E — it needed a bad-actor fault the fast entity refuses.)
		const cleanRun = async (): Promise<{ trace?: string; metrics?: string }> => {
			const world = await loaded(diamond(), 'real')
			await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
			await world.dispatch({ cmd: 'discover' }, 'agent')
			await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
			return (await world.dispatch({ cmd: 'save', what: 'both' }, 'cli')).saved ?? {}
		}
		const clean = await cleanRun()

		const faultedWorld = await loaded(diamond(), 'real')
		await faultedWorld.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		await faultedWorld.dispatch({ cmd: 'discover' }, 'agent')
		await faultedWorld.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
		const injected = await faultedWorld.dispatch({ cmd: 'injectFault', target: { entity: 2 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)
		const faulted = (await faultedWorld.dispatch({ cmd: 'save', what: 'both' }, 'cli')).saved ?? {}

		expect(faulted.trace).toBe(clean.trace)
		expect(faulted.metrics).toBe(clean.metrics)
	})

	it('a non-relay interior node heals via contact points: the lift commits and the booked hops move (principle 3)', async () => {
		// line4, 0→3; a non-relay on interior entity 1 promises then drops its commit relays. The World's `proceed`
		// sets contactPoints + nonCooperating when `hasNonRelay`, so the stranded cooperating members pull the settled
		// record and the real store finalises each hop from the carried pledge. (The `:243` NOTE's non-relay E2E.)
		const world = await settleLine(line4(), 'real')
		expect((await payment(world)).outcome).toBe('commit')

		const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'non-relay', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.outcome).toBe('commit') // the origin self-votes its own leg; the lift commits
		// All three hops finalise: the stranded members (2,3) pull node 0's record, which carries entity 1's phase-1
		// pledge, so the real store books every tally despite the dark relayer (observed: tallies [0,1,2] all moved).
		expect((await movedTallies(world, 3)).size).toBe(3)
	})

	it('a two-fault compose (slow-link + refuse) voids with refused-promise (the NP wins the void-reason precedence)', async () => {
		// line4, 0→3; a slow-link on the final hop (tally 2) AND a refuse on route entity 1. The slow link's
		// SLOW_LATENCY_MS (120s) stays under the 600s TTL, so it degrades without expiring; the refuser's NP reaches a
		// decision first, so the void reason is `refused-promise`, not `expired`/`stalled`. (The `:198` NOTE's E2E.)
		const world = await settleLine(line4(), 'real')
		expect((await payment(world)).outcome).toBe('commit')

		expect((await world.dispatch({ cmd: 'injectFault', target: { tally: 2 }, kind: 'slow-link', fromTime: 0 }, 'agent')).ok).toBe(true)
		expect((await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }, 'agent')).ok).toBe(true)

		const answer = await payment(world)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('refused-promise')
	})

	it('a vote-void on the self-voting origin casts NC ⇒ a voted-no-commit void', async () => {
		// line4, 0→3; the originator (entity 0) self-votes its own leg, so a vote-void on entity 0 makes the sole voter
		// cast NC ⇒ the lift voids with `voted-no-commit`. (The `:243` NOTE's vote-void E2E.)
		const world = await settleLine(line4(), 'real')
		expect((await payment(world)).outcome).toBe('commit')

		const injected = await world.dispatch({ cmd: 'injectFault', target: { entity: 0 }, kind: 'vote-void', fromTime: 0 }, 'agent')
		expect(injected.ok).toBe(true)

		const answer = await payment(world)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('voted-no-commit')
		expect((await movedTallies(world, 3)).size).toBe(0) // a void books nothing
	})
})
