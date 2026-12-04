/**
 * The **composed-picture** tier for the search-colour encoding: load the real bundled sample traces (and one
 * live in-process run), paint each the way the live viewer paints a discovery-only timeline, and assert the whole
 * end-of-search colouring comes out right. Where `replay/paint.test.ts` pins the overlay builder against
 * hand-built {@link ActiveSet}s, these tests exercise a **real connected graph** where almost every searched
 * tally also drops a loop-back candidate on its own nonce — the case that makes the "search hop vs. discarded
 * track" classification load-bearing (see `core/timeline.ts`'s module header and `docs/design.md` § "Search hops
 * vs. discarded tracks (the rejected colour)").
 *
 * The behaviour under test (landed by the parent work): `active.pruned` is the **discarded** set only — a tally
 * whose every crossing was pruned and that no query ever reached the far side of — not "any tally ever pruned".
 * The visible consequence, pinned by the per-sample histograms below: all four bundled samples (and the live run)
 * paint **zero** rejected tallies, because every tally the search touched it also crossed. That zero is the
 * *correct* post-fix outcome, not a missing case — the hand-built fixture at the bottom proves the rejected path
 * still fires when a tally genuinely is discarded.
 *
 * ── How these build the overlay (the shared viewer setup) ────────────────────────────────────────────
 * For a loaded trace we build the overlay a discovery-only run produces at the **end of the search** — the cursor
 * sits at the last discovery event's time, so the search has fully spread but no consensus colour has run:
 *   - decode nonces with the real {@link createDeanonymiser} (per-tally nonce → tally index);
 *   - the {@link createTimeline} active set at that cursor (no consensus binding);
 *   - the static {@link deriveHops} hop model (payer distance + reach hops + the recipient's final-hop tallies);
 *   - {@link buildOverlay} with `colourBy: 'hops'`, no isolate / foundRoute / consensus.
 * A tally's painted colour is then `overlay.edges.get(edgeKeyForTally(tally))?.color`, classified against the
 * palette: `palette.pruned` → `rejected`; a `palette.hopScale[i]` match → `hop-(i+1)` (clamped to `hop-6plus`);
 * anything else (including a lit-but-uncoloured edge) → `untouched`.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	linkIdForTally,
	makeNetworkSnapshot,
	World,
	TRACE_FORMAT_VERSION,
	type Command,
	type CommandResult,
	type Issuer,
	type Network,
	type SerializedNetwork,
	type Tally,
	type TraceQueryEntry,
} from 'tallysim'
import { makeNonce } from 'tallynet'
import type { TraceEvent } from 'tallynet'
import { buildOverlay, type ReplayOverlay } from './paint.js'
import { colourClass as sharedColourClass } from './colour-class.js'
import { createTimeline, type ActiveSet } from '../core/timeline.js'
import { deriveHops, hopsFromPayer, presentHopSteps, type HopModel } from '../core/hops.js'
import { createDeanonymiser } from '../core/deanonymise.js'
import { indexTrace, type TraceIndex } from '../core/trace-index.js'
import { deriveLegend } from '../core/legend.js'
import { deriveInspector } from '../core/inspector.js'
import { edgeKeyForTally } from '../graph/model.js'
import { lightPalette } from '../app/theme.js'
import { createServiceSession, reconstructTraceText } from '../live/service-session.js'
import type { AppliedResult } from '../live/service-client.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const RAMP = lightPalette.hopScale.length // 6 ramp steps: index 0 = hop-1 … index 5 = hop-6plus

/** The eight colour classes a painted tally falls into, keyed as the histograms pin them. */
type ColourClass = 'hop-1' | 'hop-2' | 'hop-3' | 'hop-4' | 'hop-5' | 'hop-6plus' | 'rejected' | 'untouched'
const EMPTY_HISTOGRAM: Record<ColourClass, number> = { 'hop-1': 0, 'hop-2': 0, 'hop-3': 0, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 0 }

/** The hop-fill legend variant for a ramp step index (step 0 → `hop-1` … step ≥ 5 → `hop-6plus`). */
function variantOfStep(step: number): string {
	return step >= 5 ? 'hop-6plus' : `hop-${step + 1}`
}

/** Classify one painted colour into its {@link ColourClass} — the shared reverse map, narrowed to this test's 8 classes. */
function colourClass(color: string | undefined): ColourClass {
	// The discovery-only end-of-search pictures only ever yield hop-*/rejected/untouched (never selected-path/
	// promised/committed/voided/dimmed), so narrowing the shared map's wider union to this file's 8 classes is sound.
	return sharedColourClass(color, lightPalette) as ColourClass
}

/** The end-of-search overlay a discovery-only viewer produces for a loaded trace (see the module header). */
interface Picture {
	query: TraceQueryEntry
	network: Network
	active: ActiveSet
	hops: HopModel
	overlay: ReplayOverlay
	cursor: number
}

/** Build the {@link Picture} for the first session of an indexed trace. */
function endOfSearchPicture(index: TraceIndex): Picture {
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
	return { query, network: index.network, active, hops, overlay, cursor }
}

/** The painted colour-class histogram over every network tally. */
function tallyHistogram(picture: Picture): Record<ColourClass, number> {
	const histogram = { ...EMPTY_HISTOGRAM }
	for (let tally = 0; tally < picture.network.tallies.length; tally++) {
		histogram[colourClass(picture.overlay.edges.get(edgeKeyForTally(tally))?.color)]++
	}
	return histogram
}

/** The distinct hop-ramp colours painted across both nodes and edges (the colours a viewer sees on screen). */
function distinctHopColours(overlay: ReplayOverlay): Set<string> {
	const colours = new Set<string>()
	for (const style of [...overlay.nodes.values(), ...overlay.edges.values()]) {
		if (style.color !== undefined && lightPalette.hopScale.includes(style.color)) {
			colours.add(style.color)
		}
	}
	return colours
}

/** The hop-fill legend variants the paint tier actually put on screen (nodes + edges), e.g. `{hop-1, hop-2}`. */
function paintedHopVariants(overlay: ReplayOverlay): Set<string> {
	const variants = new Set<string>()
	for (const colour of distinctHopColours(overlay)) {
		variants.add(variantOfStep(lightPalette.hopScale.indexOf(colour)))
	}
	return variants
}

/** The hop-fill variants the live legend lists right now for this picture, plus whether the rejected row is on. */
function legendHopVariantsAndRejected(picture: Picture): { variants: Set<string>; rejected: boolean } {
	const presence = presentHopSteps(picture.active, picture.hops, picture.query.to, RAMP)
	const rows = deriveLegend({
		step: 2, // Search; the step gates only the payment-state fill, never the hops fill, so any value serves
		colourBy: 'hops',
		channels: {
			hasProfile: false,
			hasBalance: false,
			hasVoters: false,
			rejected: picture.active.pruned.length > 0, // the caller distils this from the active set
			promised: false,
			committed: false,
			voided: false,
			votedCommit: false,
			votedNoCommit: false,
			equivocated: false,
			pulled: false,
		},
		hopPresence: presence,
	})
	const variants = new Set(rows.filter((row) => row.variant?.startsWith('hop-')).map((row) => row.variant as string))
	return { variants, rejected: rows.some((row) => row.key === 'tally-rejected') }
}

/** The tallies the search actually crossed to the far side (a receipt landed). */
function receivedTallies(active: ActiveSet): number[] {
	return active.edges.filter((edge) => edge.received).map((edge) => edge.tally)
}

/**
 * Assert the invariants every valid end-of-search picture must hold, independent of the specific trace:
 *   1. every **received** tally (the search crossed it) is painted a hop-ramp colour — never rose, never bare;
 *   2. `palette.pruned` appears on **exactly** the discarded tallies (`active.pruned`), and each such tally
 *      really has a prune and no receipt;
 *   3. the count of distinct hop colours painted is ≤ the search depth (capped by the 6-step ramp);
 *   4. the legend's hop-fill rows equal the hop classes actually painted, and its rejected row is present iff a
 *      discarded tally exists.
 */
function assertSharedInvariants(picture: Picture): void {
	// (1) every crossed tally is hop-coloured.
	for (const tally of receivedTallies(picture.active)) {
		expect(lightPalette.hopScale).toContain(picture.overlay.edges.get(edgeKeyForTally(tally))?.color)
	}

	// (2) rose appears on exactly the discarded set, and that set is genuinely pruned-and-never-received.
	const paintedRose: number[] = []
	for (let tally = 0; tally < picture.network.tallies.length; tally++) {
		if (picture.overlay.edges.get(edgeKeyForTally(tally))?.color === lightPalette.pruned) {
			paintedRose.push(tally)
		}
	}
	const discarded = picture.active.pruned.map((p) => p.tally).sort((a, b) => a - b)
	expect(paintedRose.sort((a, b) => a - b)).toEqual(discarded)
	for (const tally of discarded) {
		const edge = picture.active.edges.find((e) => e.tally === tally)
		expect(edge?.pruneReasons.length ?? 0).toBeGreaterThan(0)
		expect(edge?.received).toBe(false)
	}

	// (3) distinct hop colours ≤ search depth, capped by the ramp length.
	expect(distinctHopColours(picture.overlay).size).toBeLessThanOrEqual(Math.min(picture.query.depth, RAMP))

	// (4) the legend lists exactly the hop classes on screen, and the rejected row tracks the discarded set.
	const legend = legendHopVariantsAndRejected(picture)
	expect([...legend.variants].sort()).toEqual([...paintedHopVariants(picture.overlay)].sort())
	expect(legend.rejected).toBe(picture.active.pruned.length > 0)
}

/** Load one bundled sample trace into an index. */
function loadSample(file: string): TraceIndex {
	return indexTrace(readFileSync(path.resolve(here, '../../public/samples/', file), 'utf8').split('\n'))
}

// ── The four bundled samples ─────────────────────────────────────────────────────────────────────────
// Every histogram is observed from the real sample graph, then pinned; `rejected: 0` in all four is the correct
// post-fix outcome — each sample's search crossed every tally it touched, so nothing is a discarded track.

describe('paint-samples — bundled sample end-of-search pictures', () => {
	it('commit (29→6, 3 hops, 30 entities): the whole spread is hop-coloured, nothing rejected', () => {
		const index = loadSample('commit.trace.ndjson')
		const picture = endOfSearchPicture(index)
		assertSharedInvariants(picture)
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 1, 'hop-2': 1, 'hop-3': 2, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 52 })
		// The route is shortest at the end (recipient 6 at BFS hop 3, its route reaches it in 3 hops), so the
		// final-into-recipient tally lights via `recipientFinalTallies` — every route tally is hop-coloured.
		const tallyPath = index.liftFor(picture.query.sessionCode)?.tallyPath ?? []
		expect(tallyPath.length).toBeGreaterThan(0)
		for (const tally of tallyPath) {
			expect(lightPalette.hopScale).toContain(picture.overlay.edges.get(edgeKeyForTally(tally))?.color)
		}
	})

	it('void (19→18, 3 hops, 30 entities): nothing rejected even though the route is not shortest at the end', () => {
		const index = loadSample('void.trace.ndjson')
		const picture = endOfSearchPicture(index)
		assertSharedInvariants(picture)
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 2, 'hop-2': 4, 'hop-3': 0, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 50 })
		// The taken route is 3 hops but the recipient (18) sits at BFS hop 2, so the route is NOT shortest at its
		// end: the Defect-1 recipient lighting fires for the hop-1 graph tally into 18, not the route's own final
		// tally, which stays neutral (untouched) — a correct, documented case. So we scope the route assertion to
		// "no route tally is painted rejected" (never rose), not "every route tally is hop-coloured".
		const tallyPath = index.liftFor(picture.query.sessionCode)?.tallyPath ?? []
		expect(tallyPath.length).toBeGreaterThan(0)
		for (const tally of tallyPath) {
			expect(picture.overlay.edges.get(edgeKeyForTally(tally))?.color).not.toBe(lightPalette.pruned)
		}
	})

	it('no-path (17→2, depth-limited, 30 entities): the spread stops at the depth bound, nothing rejected', () => {
		const picture = endOfSearchPicture(loadSample('no-path.trace.ndjson'))
		assertSharedInvariants(picture)
		// No plan is found (the search is depth-limited), so the recipient is never lit from the graph; the spread
		// stops two hops out. A depth-limited dead end is not a rejection — `rejected: 0`.
		expect(picture.active.foundPlans).toHaveLength(0)
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 2, 'hop-2': 5, 'hop-3': 0, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 49 })
	})

	it('large (477→923, 4 hops, 2,000 entities): the readability stress graph, nothing rejected', () => {
		const index = loadSample('large.trace.ndjson')
		const picture = endOfSearchPicture(index)
		assertSharedInvariants(picture)
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 1, 'hop-2': 5, 'hop-3': 43, 'hop-4': 1, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 3946 })
		// Shortest at the end (recipient 923 at BFS hop 4): every route tally is hop-coloured, the final one via
		// `recipientFinalTallies`.
		const tallyPath = index.liftFor(picture.query.sessionCode)?.tallyPath ?? []
		expect(tallyPath.length).toBeGreaterThan(0)
		for (const tally of tallyPath) {
			expect(lightPalette.hopScale).toContain(picture.overlay.edges.get(edgeKeyForTally(tally))?.color)
		}
	})
})

// ── One live in-process run (no server) ───────────────────────────────────────────────────────────────
// Drive a real `tallysim` World through the viewer's own service-session adapter (the `makeHarness` pattern from
// `live/service-session.test.ts`), generate a scale-free ~60-entity network with a fixed seed, run a payment a few
// hops across, reconstruct the trace and index it — then paint it the same way and assert the same invariants.

const VERSIONS = { tallysimVersion: 't', tallynetVersion: 't' }

/** Reduce a {@link CommandResult} to an `applied` frame's result (the viewer sees presence booleans, not bytes). */
function toApplied(result: CommandResult): AppliedResult {
	const { saved, ...rest } = result
	return saved === undefined ? rest : { ...rest, saved: { trace: saved.trace !== undefined, metrics: saved.metrics !== undefined } }
}

/** A fake frame source over one real World: `drive` dispatches a viewer command and drains the adapter's sends. */
function makeHarness() {
	const world = new World(VERSIONS)
	const outbound: Command[] = []
	const session = createServiceSession({ send: (command) => outbound.push(command) })
	async function deliver(command: Command, issuer: Issuer): Promise<void> {
		session.receiveApplied(toApplied(await world.dispatch(command, issuer)))
	}
	async function pump(): Promise<void> {
		while (outbound.length > 0) {
			await deliver(outbound.shift() as Command, 'viewer')
		}
	}
	async function drive(command: Command): Promise<void> {
		session.dispatch(command)
		await pump()
	}
	return { world, session, drive }
}

describe('paint-samples — one live in-process run (scale-free, fixed seed)', () => {
	it('a generated 60-entity run paints a clean hop spread with nothing rejected', async () => {
		const SEED = 7
		const PAYER = 0
		const RECIPIENT = 6 // for this seed, entity 6 sits 3 BFS hops from the payer (observed, then pinned)
		const h = makeHarness()
		h.session.setConnection('connected')
		h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
		await h.drive({ cmd: 'generate', generator: 'scale-free', params: { entityCount: 60, edgesPerNode: 2 }, capacity: { kind: 'constant', limit: 100 }, seed: SEED })

		// The chosen recipient really is a few hops from the payer in the generated graph (guards the pin).
		const network = h.session.state().network as Network
		expect(hopsFromPayer(network, PAYER).get(RECIPIENT)).toBe(3)

		await h.drive({ cmd: 'startPayment', from: PAYER, to: RECIPIENT, amount: 10, depth: 6 })
		await h.drive({ cmd: 'discover' })
		await h.drive({ cmd: 'listPlans' })
		await h.drive({ cmd: 'proceed', planIndex: 0 })
		await h.drive({ cmd: 'run' })

		const state = h.session.state()
		expect(state.payment.found).toBe(true)
		expect(state.payment.outcome).toBe('commit')

		// Reconstruct the recorded trace and paint it exactly as a loaded sample.
		const text = reconstructTraceText(state.index as TraceIndex, state.serializedNetwork as SerializedNetwork)
		const picture = endOfSearchPicture(indexTrace(text.split('\n')))
		expect(picture.active.foundPlans.length).toBeGreaterThan(0)
		assertSharedInvariants(picture)
		// Deterministic given the seed: the scale-free generation and the discovery search are both seeded.
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 4, 'hop-2': 27, 'hop-3': 2, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 0, untouched: 83 })
	})
})

// ── One hand-built fixture with a genuinely discarded tally ────────────────────────────────────────────
// The four samples (and the live run) show only the zero-rejected case, so this proves the rejected path still
// fires after the fix: a `candidate-pruned: 'failed'` on a tally whose far side no query ever reached. It (and
// only it) paints rose, the legend's rejected row turns on, and the inspector marks it rejected with the words.

describe('paint-samples — a genuinely discarded tally still reads rejected', () => {
	const SESSION = 'HB'
	/** A tiny network: payer 0 — relay 1 — node 2. Tally 0 (0↔1) is crossed; tally 1 (1↔2) is dropped, uncrossed. */
	function tally(stock: number, foil: number): Tally {
		return { stock, foil, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }
	}
	const network: Network = {
		entityCount: 3,
		tallies: [tally(0, 1), tally(1, 2)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
	// Real per-tally nonces, so the real de-anonymiser resolves them exactly as it does for a recorded trace.
	const n0 = makeNonce(SESSION, linkIdForTally(0))
	const n1 = makeNonce(SESSION, linkIdForTally(1))
	const query: TraceQueryEntry = { sessionCode: SESSION, from: 0, to: 2, amount: 10, depth: 6 }
	const events: TraceEvent[] = [
		{ time: 0, nodeId: '0', sessionCode: SESSION, type: 'query-sent', nonce: n0, depth: 1, round: 1 },
		{ time: 1, nodeId: '1', sessionCode: SESSION, type: 'query-received', nonce: n0, depth: 1, round: 1 }, // tally 0 crossed
		{ time: 2, nodeId: '1', sessionCode: SESSION, type: 'query-sent', nonce: n1, depth: 2, round: 2 },
		{ time: 3, nodeId: '1', sessionCode: SESSION, type: 'candidate-pruned', nonce: n1, reason: 'failed' }, // tally 1 dropped, never crossed
	]

	/** Build a real {@link TraceIndex} through the parser (the pattern from `core/inspector.test.ts`). */
	function buildIndex(): TraceIndex {
		const header = {
			kind: 'header',
			traceFormatVersion: TRACE_FORMAT_VERSION,
			tallysimVersion: '0.0.0-test',
			tallynetVersion: '0.0.0-test',
			scenario: {},
			runSeed: 0,
			queries: [query],
		}
		const lines = [JSON.stringify(header), JSON.stringify(makeNetworkSnapshot(network)), ...events.map((event) => JSON.stringify({ kind: 'event', event }))]
		return indexTrace(lines)
	}

	it('paints only the discarded tally rose, turns the legend rejected row on, and the inspector words the reason', () => {
		const index = buildIndex()
		const picture = endOfSearchPicture(index)

		// Exactly one discarded track (tally 1) — pruned and never received; tally 0 was crossed, so it is a hop.
		expect(picture.active.pruned).toEqual([{ tally: 1, reason: 'failed' }])
		expect(picture.overlay.edges.get(edgeKeyForTally(1))?.color).toBe(lightPalette.pruned)
		expect(picture.overlay.edges.get(edgeKeyForTally(1))?.note).toBe('rejected: failed')
		expect(picture.overlay.edges.get(edgeKeyForTally(0))?.color).toBe(lightPalette.hopScale[0]) // tally 0 reaches hop 1
		// No other tally reads rose.
		expect(tallyHistogram(picture)).toEqual({ 'hop-1': 1, 'hop-2': 0, 'hop-3': 0, 'hop-4': 0, 'hop-5': 0, 'hop-6plus': 0, rejected: 1, untouched: 0 })

		// The legend's rejected row is on because a discarded tally exists.
		expect(legendHopVariantsAndRejected(picture).rejected).toBe(true)

		// The inspector marks the discarded tally rejected, with the wordable reason — and a crossed hop is not rejected.
		const discarded = deriveInspector({ selection: { kind: 'tally', tally: 1 }, index, sessionCode: SESSION, active: picture.active, hops: picture.hops, currentTime: picture.cursor })
		expect(discarded.kind).toBe('tally')
		if (discarded.kind === 'tally') {
			expect(discarded.inPayment.rejected).toBe(true)
			expect(discarded.inPayment.rejectedReason).toBe('a path that led nowhere')
		}
		const crossed = deriveInspector({ selection: { kind: 'tally', tally: 0 }, index, sessionCode: SESSION, active: picture.active, hops: picture.hops, currentTime: picture.cursor })
		if (crossed.kind === 'tally') {
			expect(crossed.inPayment.rejected).toBeUndefined()
		}
	})
})
