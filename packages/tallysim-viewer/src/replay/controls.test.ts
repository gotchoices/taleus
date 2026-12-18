/**
 * @jest-environment jsdom
 *
 * `mountReplayControls` is otherwise gated by `vite build` + a manual check (see its module header — it touches
 * `document` throughout, not just at its edges), but the Find-box regression this file guards against
 * (`8.52-bug-tallysim-viewer-focus-neighbourhood-hops`) lives entirely in the DOM-wiring glue between
 * `pinEntity` and `setFocus`'s neighbourhood fold — no pure function captures it. This is the one test file in
 * the package that opts into a jsdom environment (via the docblock above) to mount the real controller and read
 * the overlay it paints, rather than reimplementing a DOM stub.
 */

import {
	FORMAT_VERSION,
	TRACE_FORMAT_VERSION,
	compileConditions,
	entityName,
	linkIdForTally,
	makeNetworkSnapshot,
	type Network,
	type TraceLiftEntry,
	type TraceQueryEntry,
} from 'tallysim'
import { makeNonce, type TraceEvent } from 'tallynet'
import { lightPalette } from '../app/theme.js'
import { createDeanonymiser } from '../core/deanonymise.js'
import { indexTrace } from '../core/trace-index.js'
import type { GraphView } from '../graph/render.js'
import { mountReplayControls, type ReplayControls } from './controls.js'
import { createTraceRouteSource } from './trace-route-source.js'
import type { ReplayOverlay } from './paint.js'

/** A path network 0—1—2—3—4—5: tally i joins i↔(i+1). Long enough that hop 1/2/3 from an end keep different sets. */
const network: Network = {
	entityCount: 6,
	tallies: [
		{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		{ stock: 1, foil: 2, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		{ stock: 2, foil: 3, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		{ stock: 3, foil: 4, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		{ stock: 4, foil: 5, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
	],
	meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
}

const queries: TraceQueryEntry[] = [{ sessionCode: 'S1', from: 0, to: 5, amount: 1, depth: 5 }]

const events: TraceEvent[] = [{ time: 10, nodeId: '0', sessionCode: 'S1', type: 'query-received', nonce: '', depth: 1, round: 0 }]

/** `lifts`, when given, stamps a settled {@link TraceLiftEntry} into the header (as `trace-index.test.ts` does) — the
 *  fixture that `index.liftFor('S1')` otherwise returns `undefined` for, which the Focus-stuck-on-Path regression
 *  (9.46) needs a settled lift to surface (`currentIsolate()` reads the lift via `liftIsolate`, not discovery data). */
function traceLines(lifts?: TraceLiftEntry[]): string[] {
	return [
		JSON.stringify({
			kind: 'header',
			traceFormatVersion: TRACE_FORMAT_VERSION,
			tallysimVersion: '0.0.0-test',
			tallynetVersion: '0.0.0-test',
			scenario: {},
			runSeed: 1,
			queries,
			...(lifts !== undefined ? { lifts } : {}),
		}),
		JSON.stringify(makeNetworkSnapshot(network)),
		...events.map((event) => JSON.stringify({ kind: 'event', event })),
	]
}

/** A minimal `GraphView` fake: every method a no-op except `setReplayOverlay`, which captures the latest paint. */
function fakeGraphView(): { view: GraphView; latestOverlay: () => ReplayOverlay | undefined } {
	let overlay: ReplayOverlay | undefined
	const view: GraphView = {
		webglAvailable: true,
		setPalette(): void {},
		setReplayOverlay(next: ReplayOverlay | undefined): void {
			overlay = next
		},
		search(): boolean {
			return false
		},
		clearSelection(): void {},
		focusNode(): void {},
		zoomIn(): void {},
		zoomOut(): void {},
		fit(): void {},
		reset(): void {},
		rotate(): void {},
		pan(): void {},
		fitToNodes(): void {},
		onNodeClick(): void {},
		onEdgeClick(): void {},
		setPicked(): void {},
		setLens(): void {},
		resyncLensFraming(): void {},
		pickAt(): string | undefined {
			return undefined
		},
		destroy(): void {},
	}
	return { view, latestOverlay: () => overlay }
}

/** Mount a fresh controller over the fixture path network, returning it, its host, and a reader for its overlay. */
function mount(lifts?: TraceLiftEntry[]): { controls: ReplayControls; host: HTMLElement; latestOverlay: () => ReplayOverlay | undefined } {
	const { view, latestOverlay } = fakeGraphView()
	const index = indexTrace(traceLines(lifts))
	const host = document.createElement('div')
	const controls = mountReplayControls({
		host,
		bottomBar: document.createElement('div'),
		legendHost: document.createElement('div'),
		inspectorBody: document.createElement('div'),
		view,
		index,
		deanon: createDeanonymiser(index.network),
		conditions: compileConditions(index.network, {}, 0),
		palette: lightPalette,
	})
	return { controls, host, latestOverlay }
}

/** How many of the fixture's 6 entities the latest overlay marks `hidden: true`. */
function hiddenCount(overlay: ReplayOverlay | undefined): number {
	if (overlay === undefined) {
		return 0
	}
	let count = 0
	for (let id = 0; id < network.entityCount; id++) {
		if (overlay.nodes.get(entityName(id))?.hidden === true) {
			count += 1
		}
	}
	return count
}

describe('pinEntity → Focus ▸ Neighbourhood (regression for 8.52)', () => {
	it('shrinks the hidden-node count strictly as the hop count grows', () => {
		const { controls, latestOverlay } = mount()
		controls.pinEntity(0)

		controls.setFocus({ kind: 'neighbourhood', hops: 1 })
		const hiddenAt1 = hiddenCount(latestOverlay())

		controls.setFocus({ kind: 'neighbourhood', hops: 2 })
		const hiddenAt2 = hiddenCount(latestOverlay())

		controls.setFocus({ kind: 'neighbourhood', hops: 3 })
		const hiddenAt3 = hiddenCount(latestOverlay())

		expect(hiddenAt1).toBeGreaterThan(hiddenAt2)
		expect(hiddenAt2).toBeGreaterThan(hiddenAt3)
	})

	it('pinning an entity (standing in for Find) makes Focus ▸ Neighbourhood act, not sit inert', () => {
		const { controls, latestOverlay } = mount()

		// The bug: Find never pinned anything, so `selected` stayed undefined and computeFocus always fell back
		// to its inert no-op — every node stayed visible regardless of hop count. Pinning first is the fix.
		controls.pinEntity(0)
		controls.setFocus({ kind: 'neighbourhood', hops: 1 })

		const overlay = latestOverlay()
		const hidden = hiddenCount(overlay)
		expect(hidden).toBeGreaterThan(0)
		expect(hidden).toBeLessThan(network.entityCount)
	})
})

describe('step body reads the right step (regression for the recorded step-1 → heading renumber)', () => {
	// The recorded panel slices step 1 (Payment) out of `model.steps` and makes it the heading, so the array now
	// starts at Search (id 2). A step body that reached into `model.steps` by array position (not logical id)
	// silently shifted one row down — the open Search body rendered the Paths summary. The fixture ends terminal
	// at the search, so the Search body must read "No path found.", never the Paths step's "no paths yet".
	it('renders the Search step body from the Search summary, not the next step along', () => {
		const { host } = mount()
		const rows = Array.from(host.querySelectorAll('.tsv-steps .tsv-step:not(.tsv-step-heading)'))
		const search = rows.find((row) => row.querySelector('.tsv-step-title')?.textContent === 'Search')
		expect(search).toBeDefined()
		expect(search?.classList.contains('tsv-step-open')).toBe(true) // it is the current step, so it is expanded
		expect(search?.querySelector('.tsv-step-num')?.textContent).toBe('1') // displayNumber, not the logical id 2
		expect(search?.querySelector('.tsv-step-line')?.textContent).toBe('No path found.')
	})

	it('leads with the payment heading above the numbered steps', () => {
		const { host } = mount()
		expect(host.querySelector('.tsv-step-heading .tsv-step-title')?.textContent).toBe('0 pays 5, 1')
	})
})

describe('Focus ▸ Path does not stick (regression for 9.46)', () => {
	// A settled lift whose route (0→1→2) is a strict subset of the fixture's 0–5 chain, so Path-isolating it
	// leaves entities 3, 4, 5 hidden — observably different from "everything shown" and from "everything hidden".
	const pathLift: TraceLiftEntry = {
		sessionCode: 'S1',
		transactionCode: 'TX1',
		route: [0, 1, 2],
		tallyPath: [0, 1],
		memberKeys: { m0: 0, m1: 1, m2: 2 },
		amount: 1,
	}

	it('Focus ▸ Path isolates the settled route, Focus ▸ Off then shows the whole network again', () => {
		const { controls, latestOverlay } = mount([pathLift])

		controls.setFocus({ kind: 'path' })
		const isolatedHidden = hiddenCount(latestOverlay())
		expect(isolatedHidden).toBeGreaterThan(0) // entities 3, 4, 5 are off the settled route
		expect(isolatedHidden).toBeLessThan(network.entityCount)

		// The bug: Off left the step-3 isolate flag stuck true, so `currentIsolate()` kept returning the route and
		// the overlay stayed isolate-only regardless of Focus. Fixed, Off must show the whole network again.
		controls.setFocus({ kind: 'off' })
		expect(hiddenCount(latestOverlay())).toBe(0)
	})

	it('a later Focus ▸ Neighbourhood hides by hop distance, not by the stale path', () => {
		const { controls, latestOverlay } = mount([pathLift])

		controls.setFocus({ kind: 'path' })
		controls.setFocus({ kind: 'off' })
		controls.pinEntity(0)
		controls.setFocus({ kind: 'neighbourhood', hops: 1 })

		const overlay = latestOverlay()
		// Neighbourhood(1) from entity 0 keeps {0, 1}; entity 2 is on the settled path but 2 hops from 0, so it
		// must be hidden by hop distance now, not kept over by the old path isolate.
		expect(overlay?.nodes.get(entityName(2))?.hidden).toBe(true)
		expect(overlay?.nodes.get(entityName(1))?.hidden).not.toBe(true)
		expect(overlay?.nodes.get(entityName(5))?.hidden).toBe(true)
	})
})

describe('isolateRoute on a loaded trace drives the discovery reconstruction (route-source wiring)', () => {
	// End-to-end guard for the wiring this ticket adds: a loaded trace's `plan-found` path, read through the real
	// `createTraceRouteSource`, must reconstruct + isolate on `isolateRoute(N)` exactly as a live run does. The
	// plan-found route runs the full fixture chain 0→1→2→3→4→5 (tallies T0..T4), so an isolated overlay is
	// observably different from both "everything shown" and the lift-isolate fixtures above.
	const S1 = 'S1'
	/** The found plan's ordered link nonces, stamped the way the real protocol would (`makeNonce(session, linkId)`). */
	const planNonces = [0, 1, 2, 3, 4].map((i) => makeNonce(S1, linkIdForTally(i)))

	/** The fixture trace lines plus one `plan-found` carrying the full-chain route (the step panel's "paths" data). */
	function traceLinesWithFoundPlan(): string[] {
		const planFound: TraceEvent = { time: 20, nodeId: '0', sessionCode: S1, type: 'plan-found', path: planNonces, terms: planNonces.map(() => ({})) }
		return [
			JSON.stringify({
				kind: 'header',
				traceFormatVersion: TRACE_FORMAT_VERSION,
				tallysimVersion: '0.0.0-test',
				tallynetVersion: '0.0.0-test',
				scenario: {},
				runSeed: 1,
				queries,
			}),
			JSON.stringify(makeNetworkSnapshot(network)),
			JSON.stringify({ kind: 'event', event: planFound }),
		]
	}

	/** Mount the controller over the found-plan trace, handing it the real `createTraceRouteSource` for that index. */
	function mountWithRouteSource(): { controls: ReplayControls; latestOverlay: () => ReplayOverlay | undefined } {
		const { view, latestOverlay } = fakeGraphView()
		const index = indexTrace(traceLinesWithFoundPlan())
		const controls = mountReplayControls({
			host: document.createElement('div'),
			bottomBar: document.createElement('div'),
			legendHost: document.createElement('div'),
			inspectorBody: document.createElement('div'),
			view,
			index,
			deanon: createDeanonymiser(index.network),
			conditions: compileConditions(index.network, {}, 0),
			palette: lightPalette,
			routeSource: createTraceRouteSource(index),
		})
		return { controls, latestOverlay }
	}

	it('isolateRoute(0) isolates the reconstructed found route — its nodes + tally edges, dimming the rest', () => {
		const { controls, latestOverlay } = mountWithRouteSource()
		controls.isolateRoute(0)
		const overlay = latestOverlay()
		// Isolate mode sets `dim` so the renderer recedes everything not on the route.
		expect(overlay?.dim).toBeDefined()
		// Every hop's tally edge is keyed in `found` — no more, no fewer (a dropped last segment would show here).
		expect([...(overlay?.edges.keys() ?? [])].sort()).toEqual(['T0', 'T1', 'T2', 'T3', 'T4'])
		for (const key of ['T0', 'T1', 'T2', 'T3', 'T4']) {
			expect(overlay?.edges.get(key)?.color).toBe(lightPalette.found)
		}
		// Every node of the route, payer 0 through recipient 5, is keyed in `found`.
		expect([...(overlay?.nodes.keys() ?? [])].sort()).toEqual(['0', '1', '2', '3', '4', '5'])
		for (const id of [0, 1, 2, 3, 4, 5]) {
			expect(overlay?.nodes.get(entityName(id))?.color).toBe(lightPalette.found)
		}
	})

	it('isolateRoute(undefined) clears the isolate — the overlay is no longer dimmed', () => {
		const { controls, latestOverlay } = mountWithRouteSource()
		controls.isolateRoute(0)
		expect(latestOverlay()?.dim).toBeDefined()
		controls.isolateRoute(undefined)
		expect(latestOverlay()?.dim).toBeUndefined()
	})

	it('an out-of-range route index finds no route and is a silent no-op (not isolated)', () => {
		const { controls, latestOverlay } = mountWithRouteSource()
		controls.isolateRoute(5) // only one found route (index 0) exists, so index 5 reconstructs nothing
		expect(latestOverlay()?.dim).toBeUndefined()
	})
})

describe('step-3 found-routes list (loaded consensus trace)', () => {
	// A diamond network: two distinct routes from payer 0 to recipient 3 — via 1 (T0, T2) or via 2 (T1, T3). The
	// settled lift takes the *via-2* route, so the chosen row is plan index 1, NOT plan 0 — the "chosen ≠ plan 0"
	// case the ticket calls out (the world settles the shortest pick, not the route source's ranked winner, and
	// the chosen row is found by node-sequence match, never by assuming index 0).
	const diamond: Network = {
		entityCount: 4,
		tallies: [
			{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }, // T0: 0—1
			{ stock: 0, foil: 2, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }, // T1: 0—2
			{ stock: 1, foil: 3, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }, // T2: 1—3
			{ stock: 2, foil: 3, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }, // T3: 2—3
		],
		meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
	}
	const diamondQuery: TraceQueryEntry = { sessionCode: 'S1', from: 0, to: 3, amount: 1, depth: 3 }
	const viaOne = [0, 2].map((t) => makeNonce('S1', linkIdForTally(t))) // T0, T2 → nodes [0, 1, 3]
	const viaTwo = [1, 3].map((t) => makeNonce('S1', linkIdForTally(t))) // T1, T3 → nodes [0, 2, 3]
	/** The settled lift takes the via-2 route ([0, 2, 3]); it must match the SECOND found plan, not the first. */
	const settledLift: TraceLiftEntry = {
		sessionCode: 'S1',
		transactionCode: 'TX1',
		route: [0, 2, 3],
		tallyPath: [1, 3],
		memberKeys: { m0: 0, m2: 2, m3: 3 },
		amount: 1,
	}

	/** Two `plan-found` events (both at t=20, so the head at bounds.min already carries both) + the settled lift header. */
	function diamondTrace(): string[] {
		const planA: TraceEvent = { time: 20, nodeId: '0', sessionCode: 'S1', type: 'plan-found', path: viaOne, terms: viaOne.map(() => ({})) }
		const planB: TraceEvent = { time: 20, nodeId: '0', sessionCode: 'S1', type: 'plan-found', path: viaTwo, terms: viaTwo.map(() => ({})) }
		return [
			JSON.stringify({
				kind: 'header',
				traceFormatVersion: TRACE_FORMAT_VERSION,
				tallysimVersion: '0.0.0-test',
				tallynetVersion: '0.0.0-test',
				scenario: {},
				runSeed: 1,
				queries: [diamondQuery],
				lifts: [settledLift],
			}),
			JSON.stringify(makeNetworkSnapshot(diamond)),
			JSON.stringify({ kind: 'event', event: planA }),
			JSON.stringify({ kind: 'event', event: planB }),
		]
	}

	function mountDiamond(): { host: HTMLElement; latestOverlay: () => ReplayOverlay | undefined } {
		const { view, latestOverlay } = fakeGraphView()
		const index = indexTrace(diamondTrace())
		const host = document.createElement('div')
		mountReplayControls({
			host,
			bottomBar: document.createElement('div'),
			legendHost: document.createElement('div'),
			inspectorBody: document.createElement('div'),
			view,
			index,
			deanon: createDeanonymiser(index.network),
			conditions: compileConditions(index.network, {}, 0),
			palette: lightPalette,
			routeSource: createTraceRouteSource(index),
		})
		return { host, latestOverlay }
	}

	/** The found-route rows rendered in step 3 (the `.tsv-replay-route` buttons), re-queried after each repaint. */
	function routeRows(host: HTMLElement): HTMLButtonElement[] {
		return Array.from(host.querySelectorAll<HTMLButtonElement>('.tsv-replay-routes .tsv-replay-route'))
	}

	it('lists one row per found route and marks the chosen (settled) row — which is NOT plan 0', () => {
		const { host } = mountDiamond()
		const rows = routeRows(host)
		expect(rows.length).toBe(2)
		expect(rows[0].textContent).toBe('Path A — 2 hops')
		// The settled route is the via-2 plan (index 1), so the chosen marker lands on row B, not row A.
		expect(rows[1].textContent).toBe('Path B — 2 hops · chosen')
		expect(rows.filter((row) => row.textContent?.includes('chosen'))).toHaveLength(1)
	})

	it('clicking a non-chosen row isolates that discovery route (its nodes + tally edges), marking it active', () => {
		const { host, latestOverlay } = mountDiamond()
		routeRows(host)[0].click() // row A — the via-1 route (NOT the settled one)
		const overlay = latestOverlay()
		expect(overlay?.dim).toBeDefined()
		// Row A is the via-1 route: tallies T0, T2 and nodes 0, 1, 3 — distinct from the settled via-2 route below.
		expect([...(overlay?.edges.keys() ?? [])].sort()).toEqual(['T0', 'T2'])
		expect([...(overlay?.nodes.keys() ?? [])].sort()).toEqual(['0', '1', '3'])
		expect(routeRows(host)[0].classList.contains('tsv-replay-route-active')).toBe(true)
	})

	it('clicking the chosen row isolates the settled lift route (from the header), marking it active', () => {
		const { host, latestOverlay } = mountDiamond()
		routeRows(host)[1].click() // row B — the chosen (settled) route, driving the lift isolate
		const overlay = latestOverlay()
		expect(overlay?.dim).toBeDefined()
		// The settled lift route is via-2: tallies T1, T3 and nodes 0, 2, 3.
		expect([...(overlay?.edges.keys() ?? [])].sort()).toEqual(['T1', 'T3'])
		expect([...(overlay?.nodes.keys() ?? [])].sort()).toEqual(['0', '2', '3'])
		expect(routeRows(host)[1].classList.contains('tsv-replay-route-active')).toBe(true)
	})

	it('single-selection: selecting the chosen row clears a discovery row selection (and vice versa)', () => {
		const { host } = mountDiamond()
		routeRows(host)[0].click() // isolate the discovery row A
		expect(routeRows(host)[0].classList.contains('tsv-replay-route-active')).toBe(true)
		routeRows(host)[1].click() // now isolate the chosen (lift) row B — A must drop
		expect(routeRows(host)[1].classList.contains('tsv-replay-route-active')).toBe(true)
		expect(routeRows(host)[0].classList.contains('tsv-replay-route-active')).toBe(false)
		routeRows(host)[0].click() // back to A — B (lift) must drop
		expect(routeRows(host)[0].classList.contains('tsv-replay-route-active')).toBe(true)
		expect(routeRows(host)[1].classList.contains('tsv-replay-route-active')).toBe(false)
	})

	it('clicking the active row again clears the isolate (toggle off)', () => {
		const { host, latestOverlay } = mountDiamond()
		routeRows(host)[0].click() // isolate discovery row A
		expect(latestOverlay()?.dim).toBeDefined()
		routeRows(host)[0].click() // second click clears
		expect(latestOverlay()?.dim).toBeUndefined()
		expect(routeRows(host)[0].classList.contains('tsv-replay-route-active')).toBe(false)
	})
})
