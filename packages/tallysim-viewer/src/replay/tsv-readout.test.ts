/**
 * The `window.__tsv` read-out builder over a **real** bundled sample. Builds the end-of-search overlay exactly as
 * `paint-samples.test.ts`'s `endOfSearchPicture` does — decode nonces with {@link createDeanonymiser}, take the
 * {@link createTimeline} active set at the last discovery event, derive the static hop model, and paint with
 * `colourBy: 'hops'` (no isolate / foundRoute / consensus) — then runs it through {@link buildTsvReadoutBody} and
 * asserts the read-out reports the same colour spread the renderer would draw. The point is that the read-out
 * reads BACK the overlay the paint tier produced; it never re-derives the colours, so a matching histogram proves
 * the reverse map (`colour-class.ts`) and the overlay stay in lock-step.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { entityName } from 'tallysim'
import { edgeKeyForTally } from '../graph/model.js'
import { indexTrace, type TraceIndex } from '../core/trace-index.js'
import { createDeanonymiser } from '../core/deanonymise.js'
import { createTimeline } from '../core/timeline.js'
import { deriveHops } from '../core/hops.js'
import { buildOverlay } from './paint.js'
import { lightPalette } from '../app/theme.js'
import { buildTsvReadoutBody, EMPTY_TSV_BODY, type ColourClass, type TsvReadoutBody } from './tsv-readout.js'

const here = path.dirname(fileURLToPath(import.meta.url))

/** Load one bundled sample trace into an index (the same loader `paint-samples.test.ts` uses). */
function loadSample(file: string): TraceIndex {
	return indexTrace(readFileSync(path.resolve(here, '../../public/samples/', file), 'utf8').split('\n'))
}

/** Every colour class zeroed — the full 13-member union the read-out can report. */
const EMPTY_HISTOGRAM: Record<ColourClass, number> = {
	'hop-1': 0,
	'hop-2': 0,
	'hop-3': 0,
	'hop-4': 0,
	'hop-5': 0,
	'hop-6plus': 0,
	rejected: 0,
	'selected-path': 0,
	promised: 0,
	committed: 0,
	voided: 0,
	dimmed: 0,
	untouched: 0,
}

/** The read-out body a discovery-only viewer produces for the first session of an indexed trace at the end of its search. */
function endOfSearchBody(index: TraceIndex): TsvReadoutBody {
	const query = index.sessions()[0]
	const code = query.sessionCode
	const events = index.eventsForSession(code)
	const deanon = createDeanonymiser(index.network)
	const resolveTally = (nonce: string): number | undefined => deanon.tallyOfNonce(code, nonce)
	const timeline = createTimeline({ sessionCode: code, events, resolveTally }) // discovery-only, no consensus binding
	const hops = deriveHops({ payer: query.from, recipient: query.to, network: index.network, events, resolveTally })
	// The cursor sits at the last discovery event (no `transactionCode`): the search has fully spread, no settlement.
	const cursor = Math.max(...events.filter((event) => !('transactionCode' in event)).map((event) => event.time))
	const active = timeline.deriveActiveSet(cursor)
	const overlay = buildOverlay({
		active,
		sleeping: new Set(),
		late: new Set(),
		palette: lightPalette,
		colourBy: 'hops',
		hops,
		payer: query.from,
		recipient: query.to,
	})
	const cursorIndex = events.filter((event) => event.time <= cursor).length
	return buildTsvReadoutBody({
		overlay,
		palette: lightPalette,
		entityCount: index.network.entityCount,
		tallyCount: index.network.tallies.length,
		cursor: { index: cursorIndex, total: events.length, time: cursor },
		payer: query.from,
		recipient: query.to,
		selected: null,
		focus: { kind: 'off' },
		legendRows: [],
	})
}

/** The colour-class histogram over every tally the read-out reports. */
function tallyHistogram(body: TsvReadoutBody): Record<ColourClass, number> {
	const histogram = { ...EMPTY_HISTOGRAM }
	for (const tally of body.tallies) {
		histogram[tally.colourClass]++
	}
	return histogram
}

describe('tsv-readout — end-of-search read-out over the commit sample', () => {
	it('reports the known end-of-search tally colour-class histogram (hop-1:1, hop-2:1, hop-3:2, rest untouched)', () => {
		const index = loadSample('commit.trace.ndjson')
		const body = endOfSearchBody(index)
		// The same distribution `paint-samples.test.ts` pins on the overlay — read back through the read-out unchanged.
		expect(tallyHistogram(body)).toEqual({ ...EMPTY_HISTOGRAM, 'hop-1': 1, 'hop-2': 1, 'hop-3': 2, untouched: 52 })
	})

	it('reports every entity and every tally in the network, once each', () => {
		const index = loadSample('commit.trace.ndjson')
		const body = endOfSearchBody(index)
		expect(body.entities).toHaveLength(index.network.entityCount)
		expect(body.tallies).toHaveLength(index.network.tallies.length)
		// Indices are the entity ids / tally indices in order (the renderer keys them the same way).
		expect(body.entities.map((e) => e.id)).toEqual([...Array(index.network.entityCount).keys()])
		expect(body.tallies.map((t) => t.index)).toEqual([...Array(index.network.tallies.length).keys()])
	})

	it('reports the payer as ring-only: a `payer` ring, hop 0, no fill ⇒ untouched', () => {
		const index = loadSample('commit.trace.ndjson')
		const query = index.sessions()[0]
		const body = endOfSearchBody(index)
		const payer = body.entities.find((entity) => entity.id === query.from)
		expect(payer?.ring).toBe('payer')
		expect(payer?.colourClass).toBe('untouched')
		// And the recipient carries the recipient ring (lit at its hop once a plan is found).
		const recipient = body.entities.find((entity) => entity.id === query.to)
		expect(recipient?.ring).toBe('recipient')
	})

	it('derives a hop number on each hop-coloured tally, and omits it on untouched tallies', () => {
		const index = loadSample('commit.trace.ndjson')
		const body = endOfSearchBody(index)
		for (const tally of body.tallies) {
			if (tally.colourClass === 'hop-1') {
				expect(tally.hop).toBe(1)
			} else if (tally.colourClass === 'hop-2') {
				expect(tally.hop).toBe(2)
			} else if (tally.colourClass === 'hop-3') {
				expect(tally.hop).toBe(3)
			} else if (tally.colourClass === 'untouched') {
				expect(tally.hop).toBeUndefined()
			}
		}
	})

	it('sets cursor.total to the selected session’s whole event count', () => {
		const index = loadSample('commit.trace.ndjson')
		const body = endOfSearchBody(index)
		expect(body.cursor.total).toBe(index.eventsForSession(index.sessions()[0].sessionCode).length)
	})
})

describe('tsv-readout — the Focus/Filter hide fold', () => {
	it('flags a hidden node/tally with `hidden: true` while still reporting the colour it would carry', () => {
		// A hand-built overlay as the hide fold leaves it: entity 1 + tally 0 keep a hop colour but are marked hidden
		// (off-canvas in Focus=Path / Neighbourhood or an active Filter); entity 0 + tally 1 stay drawn.
		const hop1 = lightPalette.hopScale[0]
		const overlay = {
			nodes: new Map([
				[entityName(0), { color: hop1 }],
				[entityName(1), { color: hop1, hidden: true }],
			]),
			edges: new Map([
				[edgeKeyForTally(0), { color: hop1, touched: true }],
				[edgeKeyForTally(1), { color: hop1, touched: true, hidden: true }],
			]),
		}
		const body = buildTsvReadoutBody({
			overlay,
			palette: lightPalette,
			entityCount: 2,
			tallyCount: 2,
			cursor: { index: 0, total: 0, time: 0 },
			payer: 0,
			recipient: 1,
			selected: null,
			focus: { kind: 'path' },
			legendRows: [],
		})
		// The drawn pair carries no `hidden`; the hidden pair is flagged but keeps its (would-be) hop-1 colour.
		expect(body.entities[0].hidden).toBeUndefined()
		expect(body.entities[1]).toMatchObject({ id: 1, colourClass: 'hop-1', hidden: true })
		expect(body.tallies[0].hidden).toBeUndefined()
		expect(body.tallies[1]).toMatchObject({ index: 1, colourClass: 'hop-1', hidden: true })
	})
})

describe('tsv-readout — the empty body (before a trace is loaded)', () => {
	it('is all-empty: no entities/tallies/legend rows, nulls, cursor zeroed', () => {
		expect(EMPTY_TSV_BODY).toEqual({
			cursor: { index: 0, total: 0, time: 0 },
			payer: null,
			recipient: null,
			selected: null,
			focus: 'off',
			legendRows: [],
			tallies: [],
			entities: [],
		})
	})
})
