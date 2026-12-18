import { FORMAT_VERSION, TRACE_FORMAT_VERSION, type Network, type TraceHeader, type TraceQueryEntry } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import { createTraceIndex } from '../core/trace-index.js'
import { createTraceRouteSource } from './trace-route-source.js'

/** A minimal network — the builder is a pure projection and never decodes the nonces, so its shape is irrelevant. */
const network: Network = {
	entityCount: 3,
	tallies: [
		{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		{ stock: 1, foil: 2, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
	],
	meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
}

const queries: TraceQueryEntry[] = [
	{ sessionCode: 'S1', from: 0, to: 2, amount: 1, depth: 3 }, // finds two routes
	{ sessionCode: 'S2', from: 2, to: 0, amount: 1, depth: 3 }, // searches but finds nothing (no plan-found)
]

function header(): TraceHeader {
	return {
		kind: 'header',
		traceFormatVersion: TRACE_FORMAT_VERSION,
		tallysimVersion: '0.0.0-test',
		tallynetVersion: '0.0.0-test',
		// The scenario is never read by the index or the builder; a stub keeps the fixture small.
		scenario: {} as never,
		runSeed: 1,
		queries,
	}
}

/**
 * S1's events, in arrival (== ranked / best-first) order: a first `plan-found`, then a non-`plan-found` event, then
 * a second `plan-found`. The interleaved non-plan event proves the builder keeps only `plan-found` and preserves
 * their order. S2 carries only a non-`plan-found` event (it searched but found nothing).
 */
const events: TraceEvent[] = [
	{ time: 10, nodeId: '0', sessionCode: 'S1', type: 'plan-found', path: ['n-a', 'n-b'], terms: [{ L: { balance: 1 } }, {}] },
	{ time: 12, nodeId: '1', sessionCode: 'S1', type: 'plan-returned', nonce: 'n-a' },
	{ time: 14, nodeId: '0', sessionCode: 'S1', type: 'plan-found', path: ['n-c'], terms: [{ L: { balance: 2 } }] },
	{ time: 11, nodeId: '2', sessionCode: 'S2', type: 'query-received', nonce: '', depth: 1, round: 0 },
]

function sourceOver(evs: TraceEvent[]): ReturnType<typeof createTraceRouteSource> {
	const index = createTraceIndex(header(), network)
	index.addAll(evs)
	return createTraceRouteSource(index)
}

describe('createTraceRouteSource', () => {
	it('projects the plan-found events of a session into RouteInputs, in arrival (ranked) order', () => {
		const source = sourceOver(events)
		expect(source.routesForSession('S1')).toEqual([
			{ from: 0, to: 2, linkNonces: ['n-a', 'n-b'], terms: [{ L: { balance: 1 } }, {}] },
			{ from: 0, to: 2, linkNonces: ['n-c'], terms: [{ L: { balance: 2 } }] },
		])
	})

	it('takes each RouteInput from/to from the session query entry (not the event)', () => {
		const source = sourceOver(events)
		const routes = source.routesForSession('S1')
		expect(routes?.map((r) => ({ from: r.from, to: r.to }))).toEqual([
			{ from: 0, to: 2 },
			{ from: 0, to: 2 },
		])
	})

	it('returns [] for a known session with no plan-found events (searched but found nothing)', () => {
		expect(sourceOver(events).routesForSession('S2')).toEqual([])
	})

	it('returns undefined for a code the header does not declare (matches the live source contract)', () => {
		expect(sourceOver(events).routesForSession('NOPE')).toBeUndefined()
	})

	it('a 0-hop (empty-path) plan-found projects to an empty linkNonces RouteInput, not dropped', () => {
		const source = sourceOver([{ time: 5, nodeId: '0', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] }])
		expect(source.routesForSession('S1')).toEqual([{ from: 0, to: 2, linkNonces: [], terms: [] }])
	})
})
