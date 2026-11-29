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

import { FORMAT_VERSION, TRACE_FORMAT_VERSION, compileConditions, entityName, makeNetworkSnapshot, type Network, type TraceQueryEntry } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import { lightPalette } from '../app/theme.js'
import { createDeanonymiser } from '../core/deanonymise.js'
import { indexTrace } from '../core/trace-index.js'
import type { GraphView } from '../graph/render.js'
import { mountReplayControls, type ReplayControls } from './controls.js'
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

function traceLines(): string[] {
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
		destroy(): void {},
	}
	return { view, latestOverlay: () => overlay }
}

/** Mount a fresh controller over the fixture path network, returning it, its host, and a reader for its overlay. */
function mount(): { controls: ReplayControls; host: HTMLElement; latestOverlay: () => ReplayOverlay | undefined } {
	const { view, latestOverlay } = fakeGraphView()
	const index = indexTrace(traceLines())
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
