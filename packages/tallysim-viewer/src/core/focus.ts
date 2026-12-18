/**
 * **Focus** — the pure rule deciding which entities and tallies a Focus setting hides or dims on the network
 * viewer (ux.md § Large networks, phase 3 item 1): draw only the part of a big network the user is studying, so
 * a payment on 2,000 entities reads like one on 30. Pure, headless, no DOM, no sigma, no palette/colour — a
 * sibling to `core/hops.ts`. {@link computeFocus} returns **which** entity ids and tally indices land in the
 * hidden/dimmed sets; turning those into node keys / `edgeKeyForTally` strings and dim/hide styling is the
 * browser-wiring ticket's job.
 *
 * Four modes:
 *   - **off** — nothing hidden, nothing dimmed.
 *   - **payment** — everything the current payment has not touched *dims* (recedes, labels off); touched keeps
 *     its payment colours.
 *   - **path** — only the selected (isolated) path and that path's entities' direct tallies are shown; the rest
 *     is *hidden* (not drawn).
 *   - **neighbourhood(k)** — the selected entity out to k hops is kept; everything else is *hidden*.
 *
 * "Dim" vs "hide" is just which result set an item lands in — this module assigns no colours.
 */

/** Which Focus the user has selected, and its parameter (neighbourhood's hop count) when it has one. */
export type FocusMode =
	| { kind: 'off' }
	| { kind: 'payment' }
	| { kind: 'path' }
	| { kind: 'neighbourhood'; hops: 1 | 2 | 3 }

/** One tally's endpoints, by entity id. A self-loop has `a === b`. */
export interface FocusTally {
	index: number
	a: number
	b: number
}

/** What {@link computeFocus} needs to decide a mode without a graph object. */
export interface FocusInput {
	mode: FocusMode
	/** Entity-id universe is `0..nodeCount-1`, so "everything not kept" is exact, including tally-less entities. */
	nodeCount: number
	/** The full tally (edge) universe, with endpoints — covers both the neighbourhood-BFS adjacency build and the
	 *  "direct tallies of an entity" / endpoint-kept tests, all without a graph object. */
	tallies: readonly FocusTally[]
	/** Undirected adjacency of the whole network (entity id → neighbour entity ids), for the neighbourhood BFS. */
	neighbours: (id: number) => Iterable<number>
	/** The current payment's touched entities + tally indices (the replay active set); empty when no payment loaded. */
	touchedNodes: ReadonlySet<number>
	touchedEdges: ReadonlySet<number>
	/** The selected path's nodes + tally indices, when one is isolated (step-3 isolate), else undefined. */
	pathNodes?: ReadonlySet<number>
	pathEdges?: ReadonlySet<number>
	/** For neighbourhood: the pinned/selected entity, else undefined. */
	selected?: number
}

/** Which entity ids and tally indices a Focus mode hides or dims. No colour, no styling — sets of ids only. */
export interface FocusResult {
	hiddenNodes: Set<number>
	hiddenEdges: Set<number>
	dimmedNodes: Set<number>
	dimmedEdges: Set<number>
	/** True when the chosen mode has no data to act on (Payment with no payment, Path with nothing isolated,
	 *  Neighbourhood with nothing selected) — all four sets are then empty and the wiring treats the mode as Off. */
	inert: boolean
}

/** An empty result, for `off` and every inert case. */
function emptyResult(inert: boolean): FocusResult {
	return { hiddenNodes: new Set(), hiddenEdges: new Set(), dimmedNodes: new Set(), dimmedEdges: new Set(), inert }
}

/** `{0 .. nodeCount-1} \ keep` — the exact complement over the entity-id universe. */
function complementNodes(nodeCount: number, keep: ReadonlySet<number>): Set<number> {
	const complement = new Set<number>()
	for (let id = 0; id < nodeCount; id++) {
		if (!keep.has(id)) {
			complement.add(id)
		}
	}
	return complement
}

/** `{ t.index : t.index not in keep }` — the exact complement over the tally-index universe. */
function complementEdges(tallies: readonly FocusTally[], keep: ReadonlySet<number>): Set<number> {
	const complement = new Set<number>()
	for (const tally of tallies) {
		if (!keep.has(tally.index)) {
			complement.add(tally.index)
		}
	}
	return complement
}

/** Every tally with an endpoint in `nodes` — the "direct tallies" of an entity set. */
function directTallies(tallies: readonly FocusTally[], nodes: ReadonlySet<number>): Set<number> {
	const direct = new Set<number>()
	for (const tally of tallies) {
		if (nodes.has(tally.a) || nodes.has(tally.b)) {
			direct.add(tally.index)
		}
	}
	return direct
}

/** Breadth-first node set within `hops` of `selected` (inclusive), over the given adjacency. Same shape as
 *  `hopsFromPayer` in `core/hops.ts`: a queue + a visited set, stopping at depth `hops`. */
function neighbourhoodKeep(selected: number, hops: number, neighbours: (id: number) => Iterable<number>): Set<number> {
	const keep = new Set<number>([selected])
	const depth = new Map<number, number>([[selected, 0]])
	const queue: number[] = [selected]
	for (let head = 0; head < queue.length; head++) {
		const current = queue[head]
		const currentDepth = depth.get(current)!
		if (currentDepth >= hops) {
			continue
		}
		for (const neighbour of neighbours(current)) {
			if (!keep.has(neighbour)) {
				keep.add(neighbour)
				depth.set(neighbour, currentDepth + 1)
				queue.push(neighbour)
			}
		}
	}
	return keep
}

/**
 * Whether the step-3 lift route is isolated right now: Focus=Path forces it on; leaving Path drops that
 * force, but a `manualIsolate` the step-3 "Isolate this path" button set independently survives the change
 * (ux.md: picking a different Focus "just stops hiding" — it does not discard an isolate the user picked
 * directly). The one place that combines the two triggers, so `replay/controls.ts` never stores "isolated"
 * as its own mutable flag again — see the 9.46 regression this guards against.
 */
export function isPathIsolated(mode: FocusMode, manualIsolate: boolean): boolean {
	return manualIsolate || mode.kind === 'path'
}

/** Decide which entities/tallies a Focus mode hides or dims. Pure — see the module header for the semantics. */
export function computeFocus(input: FocusInput): FocusResult {
	switch (input.mode.kind) {
		case 'off':
			return emptyResult(false)

		case 'payment': {
			if (input.touchedNodes.size === 0) {
				return emptyResult(true) // no payment loaded yet
			}
			return {
				hiddenNodes: new Set(),
				hiddenEdges: new Set(),
				dimmedNodes: complementNodes(input.nodeCount, input.touchedNodes),
				dimmedEdges: complementEdges(input.tallies, input.touchedEdges),
				inert: false,
			}
		}

		case 'path': {
			const pathNodes = input.pathNodes
			if (pathNodes === undefined || pathNodes.size === 0) {
				return emptyResult(true) // nothing isolated
			}
			const keptEdges = new Set(input.pathEdges ?? [])
			for (const index of directTallies(input.tallies, pathNodes)) {
				keptEdges.add(index)
			}
			return {
				hiddenNodes: complementNodes(input.nodeCount, pathNodes),
				hiddenEdges: complementEdges(input.tallies, keptEdges),
				dimmedNodes: new Set(),
				dimmedEdges: new Set(),
				inert: false,
			}
		}

		case 'neighbourhood': {
			if (input.selected === undefined) {
				return emptyResult(true) // nothing selected
			}
			const keep = neighbourhoodKeep(input.selected, input.mode.hops, input.neighbours)
			const hiddenEdges = new Set<number>()
			for (const tally of input.tallies) {
				if (!(keep.has(tally.a) && keep.has(tally.b))) {
					hiddenEdges.add(tally.index)
				}
			}
			return {
				hiddenNodes: complementNodes(input.nodeCount, keep),
				hiddenEdges,
				dimmedNodes: new Set(),
				dimmedEdges: new Set(),
				inert: false,
			}
		}
	}
}
