/**
 * Hops from the payer — the **pure**, headless logic behind the "Colour by: hops from payer" encoding, plus the
 * small ramp helpers the paint tier and the legend both read. {@link deriveHops} returns a {@link HopModel}, all
 * computed without a browser and unit-tested with hand-built fixtures:
 *   - {@link HopModel.nodeHops}: entity id → how many relationship-hops it sits from the payer (payer = 0);
 *   - {@link HopModel.tallyReachHop}: tally index → the hop of the entity the tally **reaches** — the *farther*
 *     of its two endpoints (`max(nodeHops[stock], nodeHops[foil])`). This is what the paint tier colours a tally
 *     by, so a ring's entities and the tallies arriving at that ring read as one colour;
 *   - {@link HopModel.tallyHops}: tally index → the hop of the entity that *asked* over it during the search.
 *     Only tallies actually asked. This is the inspector's precise "asked at hop N" fact (`core/inspector.ts`),
 *     a distinct claim from the reach hop above — a tally asked by a hop-1 node reaches a hop-2 node;
 *   - {@link HopModel.recipientFinalTallies}: the tallies that reach the recipient from one ring closer (hop
 *     `R−1`). The recipient is found by a *peer-match*, so no `query-*` ever crosses the final tally and no
 *     event ever reaches the recipient — the paint tier lights both from this, from the graph, once a plan is
 *     found (so a discovery-only run with no bound lift still reaches the recipient).
 *
 * ── Why hops come from the network, NOT the event `depth` field (the load-bearing correctness note) ──
 * It is tempting to read a node's hop from a discovery event's `depth` (and the original ticket assumed it
 * *was* the hop). **It is not.** In a real trace the `depth` on `query-sent`/`query-received` is the emitting
 * node's own **local search depth** (how many rounds it has re-entered from its own vantage), not its distance
 * from the payer: `tallynet`'s `participant.ts` emits every node's first `query-received` with a hardcoded
 * `depth: 1`, so in the bundled `commit` sample entities at hops 0, 1 **and** 2 all report `depth: 1`. The
 * simulator records no per-node hop at all. `timeline.ts`'s {@link ActiveNode.depth} carries that same (max)
 * local depth, so it is equally unusable as a hop — reusing it would be wrong, not merely a min-vs-max slip.
 *
 * So each entity's hop is computed here as its **breadth-first distance from the payer over the undirected
 * tally graph** — the literal "how many relationship-hops away" ux.md asks for. BFS yields the *shortest* hop
 * by construction, so an entity reachable on two branches keeps its shorter hop with no special-casing (the
 * "keep the min, not the max" the depth approach would have had to bolt on comes for free).
 *
 * ── A static hop map vs. what is lit right now ──────────────────────────────────────────────────────
 * {@link HopModel.nodeHops} is a **static** property of the network: it carries a hop for *every* entity
 * reachable from the payer — the recipient (which a search often reaches by a peer-match, emitting no
 * `query-*` event of its own) and entities beyond the current search frontier included — and omits only
 * entities with no path from the payer at all. *Which* of those entities are lit at the current moment is
 * `timeline.ts`'s active set, never this map: the paint tier intersects (lit nodes now) × (this hop map) and
 * draws everything outside the active set neutral. Splitting the static hop from the dynamic lit-set is why a
 * backward scrub needs no hop recompute, and why the recipient still gets its true hop even though the search
 * never queried it. So "unreached ⇒ absent" here means *unreachable in the graph*; "not lit yet" is the active
 * set's concern.
 *
 * ── Reach hop vs. asker hop (the two per-tally maps, and why both exist) ──────────────────────────────
 * {@link HopModel.tallyReachHop} is a pure structural property of every tally — the hop of the *farther*
 * endpoint — so the payer's direct tallies reach hop 1, the next ring reaches hop 2, and so on: no two rings
 * share a step (the old "colour a tally by its asker's hop" collapsed ring 0 and ring 1 together, because the
 * payer at hop 0 asks its own tallies). {@link HopModel.tallyHops} is the older search-driven map the inspector
 * still reads: only tallies actually asked over (a `query-sent` event) get a hop, and it is the **asker's**
 * node hop, lowest-asker-wins if a tally is asked from both ends. The nonce→tally resolution is injected
 * (`resolveTally`), mirroring `createTimeline`; an unresolvable or empty nonce is skipped. Keeping both is
 * deliberate: the paint colour is the reach hop (a distance claim about the ring a tally arrives at), while the
 * inspector's "asked at hop N" is a precise fact about the search that only holds for tallies truly asked.
 */

import { entityId, type Network } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import type { ActiveSet, ResolveTally } from './timeline.js'

/** The hop maps + marks the paint tier and inspector read. See the module header for why each is derived the way it is. */
export interface HopModel {
	/** entity id → hops from the payer (payer = 0). Every entity reachable from the payer; graph-unreachable ones absent. */
	nodeHops: ReadonlyMap<number, number>
	/** tally index → the hop of the entity that asked over it during the search (the inspector's "asked at hop"). Only tallies actually asked. */
	tallyHops: ReadonlyMap<number, number>
	/** tally index → its structural reach hop: `max(nodeHops[stock], nodeHops[foil])`. Every tally with a reachable endpoint; the paint colour. */
	tallyReachHop: ReadonlyMap<number, number>
	/** The tally indices incident to the recipient whose other endpoint is one ring closer (hop `R−1`). Empty when no/unreachable recipient. */
	recipientFinalTallies: readonly number[]
}

/** What {@link deriveHops} needs: the payer, the network (for the hop graph), the recipient, and the session's events + decoder. */
export interface HopInput {
	/** The paying entity — `query.from`. Hop 0 by definition, and always present in `nodeHops`. */
	payer: number
	/** The network whose undirected tally graph the hops are measured over. */
	network: Network
	/** The receiving entity — `query.to`. Used only to derive {@link HopModel.recipientFinalTallies}; omit when unknown. */
	recipient?: number
	/** The session's events (the `query-sent` ones drive the searched-tally map). */
	events: readonly TraceEvent[]
	/** Resolve a nonce to a tally index for this session (bind `deanon.tallyOfNonce`), as `createTimeline` takes. */
	resolveTally: ResolveTally
}

/**
 * Map a BFS hop (payer = 0) to a hop-ramp index, agreeing with the legend rows (`core/legend.ts`: `hop-1` →
 * step 0 … `hop-6plus` → step 5). The mapping is `hop N → step N−1`: hop 1 → step 0 ("1 hop"), hop 2 → step 1,
 * …, hop ≥ `rampLen` clamps to the last step. The payer (hop 0) is told apart by its **ring**, never a fill —
 * the paint tier's node pass skips it — so step −1 only arises defensively and clamps to step 0.
 *
 * Lives here (not in `replay/paint.ts`) so both the paint tier and the pure `core/legend.ts` presence logic can
 * share one mapping without a `core → replay` import; `paint.ts` re-exports it for its own tests.
 */
export function hopRampIndex(hop: number, rampLen: number): number {
	return Math.min(Math.max(hop - 1, 0), Math.max(rampLen - 1, 0))
}

/**
 * Breadth-first hop distance from **any of** `sources` to every entity reachable over the **undirected** tally
 * graph, with every source at hop 0 (a multi-seed BFS). Each tally is one edge between its `stock` and `foil`,
 * capacity ignored — this is structural distance, not a capacity-feasible route. An entity with no path from any
 * source is absent. Out-of-range endpoints and out-of-range sources are skipped defensively, so a source set
 * that is entirely out of range yields an empty map.
 *
 * Used both for payer-distance colouring (via {@link hopsFromPayer}) and for harm-by-hop from an injected fault
 * (`core/outcome-detail.ts`), where the seeds are the faulted entity, or both endpoints of a faulted tally.
 */
export function hopsFromSources(network: Network, sources: readonly number[]): Map<number, number> {
	const { entityCount, tallies } = network
	const adjacency: number[][] = Array.from({ length: entityCount }, () => [])
	const inRange = (id: number): boolean => Number.isInteger(id) && id >= 0 && id < entityCount
	for (const tally of tallies) {
		if (inRange(tally.stock) && inRange(tally.foil)) {
			adjacency[tally.stock].push(tally.foil)
			adjacency[tally.foil].push(tally.stock)
		}
	}

	const hops = new Map<number, number>()
	const queue: number[] = []
	for (const source of sources) {
		if (inRange(source) && !hops.has(source)) {
			hops.set(source, 0) // every seed starts at hop 0
			queue.push(source)
		}
	}
	for (let head = 0; head < queue.length; head++) {
		const current = queue[head]
		const nextHop = hops.get(current)! + 1
		for (const neighbour of adjacency[current]) {
			if (!hops.has(neighbour)) {
				hops.set(neighbour, nextHop)
				queue.push(neighbour)
			}
		}
	}
	return hops
}

/**
 * Breadth-first hop distance from `payer` to every entity reachable over the undirected tally graph — the
 * single-source case of {@link hopsFromSources}. The payer is hop 0. An entity with no path from the payer is
 * absent; an out-of-range payer (no graph seed) yields just `{payer: 0}`, the long-standing contract this
 * module's callers rely on.
 */
export function hopsFromPayer(network: Network, payer: number): Map<number, number> {
	const hops = hopsFromSources(network, [payer])
	if (!hops.has(payer)) {
		hops.set(payer, 0) // an out-of-range payer is not seeded by hopsFromSources; preserve the {payer: 0} contract
	}
	return hops
}

/**
 * The searched-tally → asker-hop map (the inspector's "asked at hop"): only tallies actually asked over (a
 * `query-sent` event) get a hop, and it is the asker's node hop, lowest-asker-wins if a tally is asked from both
 * ends. An unresolvable or empty nonce is skipped (not an edge), exactly as `timeline.ts` skips it.
 */
function deriveSearchedTallyHops(input: HopInput, nodeHops: ReadonlyMap<number, number>): Map<number, number> {
	const tallyHops = new Map<number, number>()
	for (const event of input.events) {
		if (event.type !== 'query-sent' || event.nonce === '') {
			continue
		}
		const tally = input.resolveTally(event.nonce)
		if (tally === undefined) {
			continue // unresolvable nonce: not an edge, skipped exactly as timeline.ts skips it
		}
		const askerHop = nodeHops.get(entityId(event.nodeId))
		if (askerHop === undefined) {
			continue // the asker is not reachable from the payer (not expected for a well-formed trace)
		}
		const existing = tallyHops.get(tally)
		if (existing === undefined || askerHop < existing) {
			tallyHops.set(tally, askerHop) // lowest asker hop wins if a tally is asked from both ends
		}
	}
	return tallyHops
}

/**
 * The per-tally reach hop: every tally → the hop of its *farther* endpoint. A tally with neither endpoint
 * reachable from the payer is absent (it rests neutral). BFS over the undirected graph guarantees that a tally's
 * two endpoints are both reachable or both not (the tally itself is an edge), so "neither reachable" is the only
 * skip case; the `?? 0` fallbacks are purely defensive against a malformed (out-of-range) endpoint id.
 */
function deriveReachHops(network: Network, nodeHops: ReadonlyMap<number, number>): Map<number, number> {
	const reach = new Map<number, number>()
	for (let index = 0; index < network.tallies.length; index++) {
		const tally = network.tallies[index]
		const stockHop = nodeHops.get(tally.stock)
		const foilHop = nodeHops.get(tally.foil)
		if (stockHop === undefined && foilHop === undefined) {
			continue // neither endpoint is reachable from the payer → no reach hop (the tally rests neutral)
		}
		reach.set(index, Math.max(stockHop ?? 0, foilHop ?? 0))
	}
	return reach
}

/**
 * The tallies that reach the recipient from one ring closer: every tally incident to the recipient whose *other*
 * endpoint sits at hop `R−1` (`R` = the recipient's BFS hop). Empty when there is no recipient, the recipient is
 * graph-unreachable, or the recipient is the payer (hop 0, a degenerate self-payment). This is the whole set of
 * final-hop tallies by graph distance — not a claim about which single tally the chosen route used (the green
 * found-route layer shows that when a settled lift is bound); lighting all of them is correct for the hop
 * (distance) encoding. See `docs/design.md` § Found routes.
 */
function deriveRecipientFinalTallies(
	network: Network,
	nodeHops: ReadonlyMap<number, number>,
	recipient: number | undefined,
): number[] {
	if (recipient === undefined) {
		return []
	}
	const recipientHop = nodeHops.get(recipient)
	if (recipientHop === undefined || recipientHop < 1) {
		return [] // unreachable, or recipient === payer (hop 0): no "one ring closer"
	}
	const target = recipientHop - 1
	const finals: number[] = []
	for (let index = 0; index < network.tallies.length; index++) {
		const tally = network.tallies[index]
		let other: number | undefined
		if (tally.stock === recipient) {
			other = tally.foil
		} else if (tally.foil === recipient) {
			other = tally.stock
		} else {
			continue // not incident to the recipient
		}
		if (nodeHops.get(other) === target) {
			finals.push(index)
		}
	}
	return finals
}

/**
 * Derive the {@link HopModel} for one session. `nodeHops` is the static BFS hop from the payer; `tallyReachHop`
 * and `recipientFinalTallies` are pure structural facts of the graph; `tallyHops` is the per-asked-tally asker
 * hop read from the `query-sent` events. Pure — no clock, no DOM.
 */
export function deriveHops(input: HopInput): HopModel {
	const nodeHops = hopsFromPayer(input.network, input.payer)
	return {
		nodeHops,
		tallyHops: deriveSearchedTallyHops(input, nodeHops),
		tallyReachHop: deriveReachHops(input.network, nodeHops),
		recipientFinalTallies: deriveRecipientFinalTallies(input.network, nodeHops, input.recipient),
	}
}

/** The hop-ramp steps the paint tier is lighting right now, plus whether a reachable entity is still neutral. */
export interface HopPresence {
	/** The ramp-step indices (0-based, as {@link hopRampIndex} returns) a lit node/tally currently paints. */
	steps: Set<number>
	/** At least one graph-reachable entity (hop ≥ 1) is not lit right now — so the legend's "not reached" row is live. */
	hasUnreached: boolean
}

/**
 * The hop-ramp steps actually painted at the current head, mirroring exactly what the paint tier
 * ({@link import('../replay/paint.js')} `applyHopFill`) lights — so the legend can list only the hop steps on
 * screen (ux.md: "lists only the encodings currently on screen"), never a step the spread never paints. Pure,
 * so the legend stays a function of derived state.
 *
 * A lit node with hop ≥ 1 contributes its step; the payer (hop 0) contributes nothing (it is ring-only). A lit,
 * non-pruned tally contributes its reach-hop step (a pruned tally reads as "rejected", a different row). Once a
 * plan is found and the recipient is reachable (hop ≥ 1), the recipient's step and each final-hop tally's step
 * join — the paint tier's Defect-1 lighting. `hasUnreached` is true when some reachable entity (hop ≥ 1) is not
 * lit and is not the found recipient.
 *
 * NOTE: `hasUnreached` scans all of `nodeHops` (the whole reachable component) per call. Cheap at planned trace
 * sizes; if a very large network ever makes the legend rebuild stutter, precompute the reachable-count once per
 * selection and compare it to the lit count instead.
 */
export function presentHopSteps(
	active: ActiveSet,
	hops: HopModel,
	recipient: number | undefined,
	rampLen: number,
): HopPresence {
	const steps = new Set<number>()
	const litNodes = new Set<number>()
	for (const node of active.nodes) {
		litNodes.add(node.node)
		const hop = hops.nodeHops.get(node.node)
		if (hop !== undefined && hop >= 1) {
			steps.add(hopRampIndex(hop, rampLen))
		}
	}
	const prunedTallies = new Set(active.pruned.map((p) => p.tally))
	for (const edge of active.edges) {
		if (prunedTallies.has(edge.tally)) {
			continue // pruned ⇒ the "rejected" row, not a hop step
		}
		const reach = hops.tallyReachHop.get(edge.tally)
		if (reach !== undefined) {
			steps.add(hopRampIndex(reach, rampLen))
		}
	}

	const found = active.foundPlans.length > 0
	const recipientHop = recipient === undefined ? undefined : hops.nodeHops.get(recipient)
	const recipientLit = found && recipientHop !== undefined && recipientHop >= 1
	if (recipientLit) {
		steps.add(hopRampIndex(recipientHop, rampLen))
		for (const tally of hops.recipientFinalTallies) {
			const reach = hops.tallyReachHop.get(tally)
			if (reach !== undefined) {
				steps.add(hopRampIndex(reach, rampLen))
			}
		}
	}

	let hasUnreached = false
	for (const [id, hop] of hops.nodeHops) {
		if (hop < 1) {
			continue // the payer (hop 0) is never a "not reached" entity
		}
		if (litNodes.has(id)) {
			continue
		}
		if (recipientLit && id === recipient) {
			continue // the found recipient is lit, not "not reached"
		}
		hasUnreached = true
		break
	}

	return { steps, hasUnreached }
}
