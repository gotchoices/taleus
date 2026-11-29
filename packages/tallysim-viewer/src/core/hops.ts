/**
 * Hops from the payer — the **pure**, headless logic behind the "Colour by: hops from payer" encoding and the
 * searched-tally colouring. {@link deriveHops} returns two maps, both computed without a browser and unit-tested
 * with hand-built fixtures:
 *   - {@link HopModel.nodeHops}: entity id → how many relationship-hops it sits from the payer (payer = 0);
 *   - {@link HopModel.tallyHops}: tally index → the hop of the entity that *asked* over it during the search
 *     (ux.md: "each tally asked takes the asker's hop colour").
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
 * ── The searched-tally map ──────────────────────────────────────────────────────────────────────────
 * {@link HopModel.tallyHops} is search-driven: only tallies actually asked over (a `query-sent` event) get a
 * hop, and it is the **asker's** node hop (the `query-sent` `nodeId`'s hop in `nodeHops`), lowest-asker-wins
 * if a tally is asked from both ends. The nonce→tally resolution is injected (`resolveTally`), mirroring
 * `createTimeline`; an unresolvable or empty nonce is skipped (not an edge), exactly as `timeline.ts` does. The
 * payer's own first tallies carry hop 0 here; the 6-step ramp (1..6+) is 1-based, so mapping hop 0 — and
 * clamping hop ≥ 6 to the "6+" step — is the paint tier's job, kept out of this module so the raw hop stays
 * available.
 */

import { entityId, type Network } from 'tallysim'
import type { TraceEvent } from 'tallynet'
import type { ResolveTally } from './timeline.js'

/** The two hop maps the paint tier colours by. See the module header for why both are derived the way they are. */
export interface HopModel {
	/** entity id → hops from the payer (payer = 0). Every entity reachable from the payer; graph-unreachable ones absent. */
	nodeHops: ReadonlyMap<number, number>
	/** tally index → the hop of the entity that asked over it during the search. Only tallies actually asked. */
	tallyHops: ReadonlyMap<number, number>
}

/** What {@link deriveHops} needs: the payer, the network (for the hop graph), and the session's events + decoder. */
export interface HopInput {
	/** The paying entity — `query.from`. Hop 0 by definition, and always present in `nodeHops`. */
	payer: number
	/** The network whose undirected tally graph the hops are measured over. */
	network: Network
	/** The session's events (the `query-sent` ones drive the searched-tally map). */
	events: readonly TraceEvent[]
	/** Resolve a nonce to a tally index for this session (bind `deanon.tallyOfNonce`), as `createTimeline` takes. */
	resolveTally: ResolveTally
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
 * Derive the {@link HopModel} for one session. `nodeHops` is the static BFS hop from the payer (independent of
 * `currentTime`); `tallyHops` is the per-asked-tally asker hop, read from the `query-sent` events through the
 * injected `resolveTally`. Pure — no clock, no DOM.
 */
export function deriveHops(input: HopInput): HopModel {
	const nodeHops = hopsFromPayer(input.network, input.payer)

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

	return { nodeHops, tallyHops }
}
