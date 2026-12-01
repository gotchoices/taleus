/**
 * The **standing fast↔real cross-check** (docs/spec.md § What is real: "a standing cross-check"). On the
 * small networks the real `taleus-core`-backed entity CAN run, this proves the fast stand-in gives the SAME
 * answers wherever it claims to answer — so the fast entity can be trusted on the bigger networks the real one
 * cannot reach. It drives {@link fastEntity} and {@link realEntity} over GENERATED line / ring / scale-free
 * networks across several seeds, running a cooperative payment SEQUENCE long enough that edges deplete (so
 * later queries route on changed capacity), and asserts the differ ({@link diffCrossChecks}) finds no
 * disagreement on ANY field of ANY payment — route, consensus outcome, booked tally counts, the discovery
 * reach/cost metrics, the discovery timing, and (the crux) every tally's balance after each payment.
 *
 * On a mismatch the differ's first-differing-payment message is surfaced as the failure (`expect(mismatch)
 * .toBeNull()` shows it as the received value), so a regression names the exact payment and field.
 *
 * ── Cooperative only (the scope boundary the capability gate pins) ───────────────────────────────────────
 * Every scenario keeps every member online and cooperating, so no lift produces a partial commit (which would
 * trip the fast store's loud partial throw). The capability-scope assertion below pins that each scenario asks
 * only what the fast entity declares — `route-existence` + `capacity` + `consensus-commit` — so any
 * disagreement would be a genuine fast-entity bug or simplification, never an out-of-scope ask. A raised base
 * `latency` keeps everyone cooperative (it does not trip `network-conditions`), so one latency variant confirms
 * the simulated timing metrics track identically between the two entities.
 */

import { SeededRandom } from 'tallynet/testing'
import { scaleFree } from '../generators/index.js'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { SimScenario } from '../scenario.js'
import { requiredCapabilities } from '../world/capability.js'
import { crossCheckScenario, diffCrossChecks, runCrossCheck, type CrossCheckOptions, type PaymentCrossCheck } from './entity-cross-check.js'
import { fastEntity } from './fast-entity.js'
import { drawPaymentQueries, type QuerySpec } from './harness.js'
import { realEntity } from './real-entity.js'
import { registerRealEntity } from './register-real.js'
import { zeroPruneReasons } from './protocol-metrics.js'

/** Build a bare {@link Network} from a tally list (a test stub for `meta`). */
function network(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A line `0 — 1 — … — (n-1)`, one tally per consecutive pair, symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A ring `0 — 1 — … — (n-1) — 0`, one tally per consecutive pair plus the closing edge; symmetric limits. */
function ring(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n; i++) {
		tallies.push({ stock: i, foil: (i + 1) % n, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A scale-free (Barabási–Albert) network with constant symmetric credit limits (balances start square). */
function scaleFreeNet(entityCount: number, edgesPerNode: number, limit: number, seed: number): Network {
	return scaleFree({ entityCount, edgesPerNode, capacity: { kind: 'constant', limit }, seed })
}

/**
 * The cooperative {@link SimScenario} a cross-check run corresponds to — a consensus (the presence of
 * `consensus` is the "run consensus" switch) payment workload over `net`, with no fault knobs. Used ONLY to
 * assert `requiredCapabilities(scenario) ⊆ fastEntity.capabilities` (the capability-scope guard); the actual
 * run is driven by {@link crossCheckScenario}, not this spec.
 */
function cooperativeScenario(net: Network, queries: readonly QuerySpec[], conditions?: CrossCheckOptions['conditions']): SimScenario {
	const scenario: SimScenario = {
		network: { materialized: net },
		workload: { kind: 'payment', queries: queries.length, amount: { dist: 'constant', params: { value: 1 } }, depth: 8, seed: 0 },
		consensus: { identitySeed: 7 },
	}
	if (conditions) {
		scenario.conditions = conditions
	}
	return scenario
}

/** Assert the cross-check scenario asks only what the fast entity declares (so a disagreement is never out-of-scope). */
function expectScopeWithinFast(net: Network, queries: readonly QuerySpec[], conditions?: CrossCheckOptions['conditions']): void {
	const missing = [...requiredCapabilities(cooperativeScenario(net, queries, conditions))].filter((capability) => !fastEntity.capabilities.has(capability))
	expect(missing).toEqual([])
}

/**
 * Run a cooperative cross-check scenario end to end: assert its scope is within the fast entity's declared
 * capabilities, then drive both entities and assert they agree on every field of every payment (the differ's
 * first-differing-payment message surfaces on failure). Returns the fast records so a caller can add a
 * non-vacuity guard (that the scenario actually committed / refused something).
 */
async function expectAgreement(label: string, net: Network, queries: readonly QuerySpec[], options: CrossCheckOptions = {}): Promise<PaymentCrossCheck[]> {
	expectScopeWithinFast(net, queries, options.conditions)
	const { fast, mismatch } = await crossCheckScenario(fastEntity, realEntity, net, queries, label, options)
	expect(mismatch).toBeNull()
	return fast
}

describe('entity cross-check — fast and real agree on every cooperative payment', () => {
	beforeAll(() => {
		registerRealEntity()
	})

	it('a line depletes then restores an edge; a later query routes over the changed capacity — full agreement', async () => {
		// line(5), limit 10. Two 0→4 payments of 4 deplete each line tally to −8 (cap 2); the third of 4 is refused at
		// discovery (2 < 4). A reverse 4→0 of 4 restores to −4 (cap 6), so the fifth 0→4 of 4 commits again — a later
		// query routing on capacity the earlier lifts changed.
		const net = line(5, 10)
		const queries: QuerySpec[] = [
			{ from: 0, to: 4, amount: 4, depth: 5 },
			{ from: 0, to: 4, amount: 4, depth: 5 },
			{ from: 0, to: 4, amount: 4, depth: 5 }, // refused — the now-depleted edge has cap 2 < 4
			{ from: 4, to: 0, amount: 4, depth: 5 }, // reverse: restores capacity
			{ from: 0, to: 4, amount: 4, depth: 5 }, // routes again on the changed capacity
		]
		const fast = await expectAgreement('line seed=1', net, queries)
		expect(fast.filter((p) => p.outcome === 'commit').length).toBeGreaterThanOrEqual(3)
		expect(fast.some((p) => !p.found)).toBe(true) // the depleted-edge refusal must actually occur
	})

	it('a longer line commits a whole sequence hop by hop — full agreement', async () => {
		const net = line(7, 40)
		const queries: QuerySpec[] = [
			{ from: 0, to: 6, amount: 7, depth: 7 },
			{ from: 6, to: 0, amount: 3, depth: 7 },
			{ from: 0, to: 6, amount: 5, depth: 7 },
		]
		const fast = await expectAgreement('line7 seed=1', net, queries)
		expect(fast.every((p) => p.outcome === 'commit')).toBe(true)
	})

	it('a ring commits linear payments across multiple paths and a circular clearing lift — full agreement', async () => {
		// A circular (clearing) self-payment FIRST on the fresh ring (balances 0, so the whole-ring cycle stays in
		// bounds regardless of tally orientation), then linear 0→3 payments that deplete one arc and reroute onto the
		// other. Circular must come before depletion: `buildCircularOutcome` builds the cycle from topology, not
		// capacity, so a clearing lift over an already-depleted ring could overshoot a bound.
		const net = ring(6, 10)
		const queries: QuerySpec[] = [
			{ from: 0, to: 0, amount: 3, depth: 6 }, // circular clearing around the whole ring
			{ from: 0, to: 3, amount: 4, depth: 6 },
			{ from: 0, to: 3, amount: 4, depth: 6 },
			{ from: 0, to: 3, amount: 4, depth: 6 }, // reroutes onto the other arc as the first depletes
		]
		const fast = await expectAgreement('ring seed=1', net, queries)
		expect(fast[0].outcome).toBe('commit') // the circular clearing lift committed
		expect(fast[0].route?.[0]).toBe(0)
		expect(fast[0].route?.[fast[0].route.length - 1]).toBe(0) // a closed loop
		expect(fast.filter((p) => p.outcome === 'commit').length).toBeGreaterThanOrEqual(2)
	})

	it('a small ring circular clearing lift agrees (the ring where circular makes the most sense)', async () => {
		const net = ring(4, 20)
		const queries: QuerySpec[] = [{ from: 0, to: 0, amount: 5, depth: 4 }]
		const fast = await expectAgreement('ring4 circular seed=1', net, queries)
		expect(fast[0].outcome).toBe('commit')
		expect(fast[0].tallyPath).toEqual([0, 1, 2, 3])
	})

	it.each([1, 2, 3])('scale-free (seed %i): a circular clearing lift plus a depleting payment batch — full agreement', async (seed) => {
		// Scale-free MUST come from the real generator (heavy-tailed, hubs). A clearing lift at hub 0 on the fresh
		// graph, then a seeded batch of random payments at a small amount against small limits, so hub edges see
		// repeated traffic and deplete — making the later queries' discovery read the projected (changed) terms.
		const net = scaleFreeNet(30, 2, 8, seed)
		const batch = drawPaymentQueries(
			{ kind: 'payment', queries: 10, amount: { dist: 'constant', params: { value: 3 } }, depth: 8, seed },
			net.entityCount,
			new SeededRandom(seed),
		)
		const queries: QuerySpec[] = [{ from: 0, to: 0, amount: 2, depth: 8 }, ...batch]
		const fast = await expectAgreement(`scale-free seed=${seed}`, net, queries)
		// Non-vacuity: a connected BA(m=2) graph at this depth routes most pairs, so the batch must commit several
		// payments (otherwise the agreement is trivially over all-not-found queries and proves nothing).
		expect(fast.filter((p) => p.outcome === 'commit').length).toBeGreaterThanOrEqual(2)
	})

	it('a raised base latency keeps everyone cooperative and the timing metrics track identically', async () => {
		// `conditions.latency` does NOT trip the `network-conditions` capability (see world/capability.ts), so the
		// scenario stays in the fast entity's declared scope while every discovery delivery carries 50ms — enough that
		// the simulated timeToFirstPlanMs / timeToCompletionMs are non-zero and MUST match between the two entities.
		const net = line(5, 40)
		const queries: QuerySpec[] = [
			{ from: 0, to: 4, amount: 6, depth: 5 },
			{ from: 0, to: 4, amount: 6, depth: 5 },
		]
		const options: CrossCheckOptions = { conditions: { latency: { kind: 'constant', value: 50 } }, conditionsSeed: 1 }
		const fast = await expectAgreement('line latency seed=1', net, queries, options)
		expect(fast.every((p) => p.outcome === 'commit')).toBe(true)
		expect(fast[0].timeToCompletionMs).toBeGreaterThan(0) // latency actually registered in the timing metric
	})
})

describe('entity cross-check — the differ names the first differing payment and field', () => {
	/** A valid baseline {@link PaymentCrossCheck} (a one-hop commit); overrides tweak the field under test. */
	function makeRecord(overrides: Partial<PaymentCrossCheck> = {}): PaymentCrossCheck {
		return {
			found: true,
			route: [0, 1],
			tallyPath: [0],
			outcome: 'commit',
			recordedCount: 1,
			pendingCount: 0,
			plansFound: 1,
			nodesTouched: 2,
			messages: 3,
			roundsUsed: 1,
			pruneReasons: zeroPruneReasons(),
			timeToFirstPlanMs: 10,
			timeToCompletionMs: 20,
			balancesAfter: [-5],
			...overrides,
		}
	}

	const queries: QuerySpec[] = [
		{ from: 0, to: 1, amount: 5, depth: 2 },
		{ from: 2, to: 3, amount: 7, depth: 2 },
	]

	it('returns null when the two record arrays fully agree', () => {
		expect(diffCrossChecks([makeRecord(), makeRecord()], [makeRecord(), makeRecord()], queries, 'x')).toBeNull()
	})

	it('names the first differing payment, its query, the field, and both values', () => {
		const fast = [makeRecord(), makeRecord()]
		const real = [makeRecord(), makeRecord({ messages: 4 })]
		const message = diffCrossChecks(fast, real, queries, 'self-test')
		expect(message).not.toBeNull()
		expect(message).toContain('payment #1')
		expect(message).toContain('(2→3, amount 7)') // the differing payment's query
		expect(message).toContain('"messages"')
		expect(message).toContain('fast=3 real=4')
	})

	it('stops at the FIRST differing payment even when a later one also differs', () => {
		const fast = [makeRecord(), makeRecord()]
		const real = [makeRecord({ found: false }), makeRecord({ messages: 4 })]
		const message = diffCrossChecks(fast, real, queries, 'self-test')
		// Payment #0 differs (found) before payment #1 (messages), so it is the one named.
		expect(message).toContain('payment #0')
		expect(message).toContain('"found"')
	})

	it('reports a record-count mismatch rather than throwing on unequal lengths', () => {
		expect(diffCrossChecks([makeRecord()], [makeRecord(), makeRecord()], queries, 'x')).toContain('record count differs')
	})

	it('catches a wrong balance (the capacity crux) and names balancesAfter', () => {
		const message = diffCrossChecks([makeRecord()], [makeRecord({ balancesAfter: [-6] })], queries, 'cap')
		expect(message).toContain('"balancesAfter"')
		expect(message).toContain('payment #0')
	})
})

describe('entity cross-check — the cross-check itself is deterministic', () => {
	beforeAll(() => {
		registerRealEntity()
	})

	it('same (entity, network, queries) twice ⇒ identical per-payment records (fast AND real)', async () => {
		const net = line(5, 20)
		const queries: QuerySpec[] = [
			{ from: 0, to: 4, amount: 5, depth: 5 },
			{ from: 4, to: 0, amount: 2, depth: 5 },
			{ from: 0, to: 4, amount: 3, depth: 5 },
		]
		expect(await runCrossCheck(fastEntity, net, queries)).toEqual(await runCrossCheck(fastEntity, net, queries))
		expect(await runCrossCheck(realEntity, net, queries)).toEqual(await runCrossCheck(realEntity, net, queries))
	})
})
