/**
 * The real entity's trace-parity pin: it must emit the exact same `TraceSink` event stream as the fast
 * entity over the same cooperative lift (same `buildSimNetwork` path, same discovery + consensus engine —
 * only the booking differs, and booking is never traced), and a trace recorded from it must parse with
 * tallysim's own `parseTrace` — the SAME headless parser `tallysim-viewer` imports and replays with (see
 * docs/design.md § Trace & replay format). Proving both here, on the tallysim side, is what lets the
 * viewer replay a real-entity run with **no viewer change** — this file must never import
 * `tallysim-viewer`.
 */

import type { TraceEvent } from 'tallynet'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { SimScenario } from '../scenario.js'
import { runLiftForOutcome } from './consensus-harness.js'
import type { SimEntity } from './entity.js'
import { fastEntity } from './fast-entity.js'
import { buildSimNetwork, runQuery, type ConsensusConfig, type QuerySpec } from './harness.js'
import { realEntity } from './real-entity.js'
import { registerRealEntity } from './register-real.js'
import { buildTraceHeader, makeNetworkSnapshot, parseTrace, serializeTraceLine } from './trace-format.js'

registerRealEntity()

/** A line `0 — 1 — 2`, symmetric credit limits (the same fixture `real-entity.test.ts` uses). */
function line3(limit = 1000): Network {
	const tallies: Tally[] = [
		{ stock: 0, foil: 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit },
		{ stock: 1, foil: 2, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit },
	]
	return { entityCount: 3, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** One cooperative line payment, 0 → 2, self-voted by the originator — exactly the sweep runner's wiring. */
const QUERY: QuerySpec = { from: 0, to: 2, amount: 5, depth: 3 }

/** Drive one entity's cooperative lift over a fresh `line3()`, collecting its full {@link TraceEvent} stream. */
async function driveWithTrace(entity: SimEntity): Promise<{ network: Network; events: TraceEvent[]; sessionCode: string }> {
	const network = line3()
	const events: TraceEvent[] = []
	const consensus: ConsensusConfig = { identitySeed: 7, selfVotesFor: (id) => id === QUERY.from }
	const population = entity.instantiate({ network, consensus })
	const sim = buildSimNetwork(network, {}, 0, population.hooks, population.consensusPorts, (e) => events.push(e))
	const outcome = await runQuery(sim, QUERY)
	const result = await runLiftForOutcome(sim, network, outcome, QUERY, population.buildPayload ? { buildPayload: population.buildPayload } : {})
	// A cooperative line lift always commits; both assertions below assume a non-empty, settled event stream.
	expect(result?.outcome).toBe('commit')
	return { network, events, sessionCode: outcome.sessionCode }
}

describe('real entity — trace parity with the fast entity', () => {
	it('emits the IDENTICAL event stream as the fast entity (same types, same fields, same values)', async () => {
		const fast = await driveWithTrace(fastEntity)
		const real = await driveWithTrace(realEntity)

		// The pledge attachment that distinguishes the real entity's promise rides UNHASHED and is dropped before
		// signing (real-entity.ts), so it never reaches the trace: the two streams are expected to be
		// byte-for-byte identical, not merely shape-identical. Kept as two assertions (types, then full streams)
		// so a real divergence reports which event index first differs by type before the full-object diff.
		expect(real.events.map((e) => e.type)).toEqual(fast.events.map((e) => e.type))
		expect(real.events).toEqual(fast.events)
	})

	it("a recorded real-entity trace parses with tallysim's own parseTrace — the viewer's headless parser, unchanged", async () => {
		const { network, events, sessionCode } = await driveWithTrace(realEntity)
		expect(events.length).toBeGreaterThan(0)

		const scenario: SimScenario = {
			network: { materialized: network },
			workload: { kind: 'payment', queries: 1, amount: { dist: 'constant', params: { value: QUERY.amount } }, depth: QUERY.depth, seed: 0 },
			consensus: { identitySeed: 7 },
			entity: 'real',
		}
		const header = buildTraceHeader({
			tallysimVersion: 'test',
			tallynetVersion: 'test',
			scenario,
			runSeed: 0,
			queries: [{ sessionCode, from: QUERY.from, to: QUERY.to, amount: QUERY.amount, depth: QUERY.depth }],
		})
		const lines = [
			serializeTraceLine(header),
			serializeTraceLine(makeNetworkSnapshot(network)),
			...events.map((event) => serializeTraceLine({ kind: 'event' as const, event })),
		]
		// Join then re-split, as a reader would a trace file's text content — not just handed the array back.
		const parsed = parseTrace(lines.join('\n').split('\n'))

		expect(parsed.header.kind).toBe('header')
		expect(parsed.header.scenario).toEqual(scenario)
		expect(parsed.network).toEqual(network)
		const parsedEvents = [...parsed.events()]
		expect(parsedEvents.length).toBe(events.length)
		expect(parsedEvents.map((e) => e.type)).toEqual(events.map((e) => e.type))
		expect(parsedEvents).toEqual(events)
	})
})
