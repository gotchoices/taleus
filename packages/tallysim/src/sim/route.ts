/**
 * Reconstruct the exact tally route a chosen {@link Plan} walks, inverting discovery's per-session edge
 * nonces back to real tallies. A found plan's `path` is a list of anonymised link **nonces** (a node only
 * ever puts a nonce on the wire — `makeNonce(sessionCode, linkId)` — so an intermediary cannot correlate a
 * tally across sessions). The simulator built the network it is decoding, so it holds every `linkId` and
 * can invert the hash: for the query's `sessionCode`, recompute `makeNonce(sessionCode, linkIdForTally(i))`
 * for every tally `i` to build `nonce → tally index`, then walk from the originator across each tally's
 * `{ stock, foil }` endpoints.
 *
 * This is the same inversion the viewer's `deanonymise.ts` does, with one deliberate difference: it
 * **throws** instead of returning a sentinel. The viewer decodes traces it did not build (a hand-made or
 * foreign trace could carry a nonce it cannot resolve), so it treats an unresolvable nonce as data. Here
 * the sim built the network *and* ran the discovery that produced the plan, so an unresolvable nonce or a
 * non-contiguous walk is a bug in this tier, not an input to tolerate — fail loudly.
 */

import { makeNonce, MemberTypes } from 'tallynet'
import type { DependentMember, Plan } from 'tallynet'
import type { Network } from '../model.js'
import type { QueryOutcome } from './harness.js'
import { entityName, linkIdForTally } from './naming.js'
import type { LiftTerms } from './terms.js'

const PART = MemberTypes.participant
const VOTER = MemberTypes.voter

/** A reconstructed lift route: the tally index crossed at each hop, and the entity-id path `[from, …, to]`. */
export interface LiftRoute {
	/** The tally index of each hop, in order. Length = `route.length − 1`. The observer's booking path (money-move + counts). */
	tallyPath: number[]
	/** The entity ids the route visits, `[from, …, to]`. A circular lift has `route[0] === route[last]`. */
	route: number[]
}

/**
 * Walk `plan.path`'s nonces back to a concrete {@link LiftRoute} over `network`, starting at entity `from`
 * (the discovery originator). Throws if a path nonce resolves to no tally for `sessionCode`, or if a tally
 * is not incident to the current entity (a non-contiguous walk) — either signals a route-reconstruction
 * bug, since the sim built this network and ran this very discovery.
 */
export function reconstructRoute(network: Network, sessionCode: string, from: number, plan: Plan<LiftTerms, unknown>): LiftRoute {
	const nonceToTally = buildNonceToTally(network, sessionCode)
	const tallyPath: number[] = []
	const route: number[] = [from]
	let current = from
	for (const link of plan.path) {
		const tally = nonceToTally.get(link.nonce)
		if (tally === undefined) {
			throw new Error(`reconstructRoute: nonce ${link.nonce} resolves to no tally for session ${sessionCode}`)
		}
		const { stock, foil } = network.tallies[tally]
		const next = stock === current ? foil : foil === current ? stock : undefined
		if (next === undefined) {
			throw new Error(
				`reconstructRoute: tally ${tally} (stock ${stock}, foil ${foil}) is not incident to entity ${current} — non-contiguous walk`,
			)
		}
		tallyPath.push(tally)
		route.push(next)
		current = next
	}
	return { tallyPath, route }
}

/** The `nonce → tally index` map for one session, recomputed from every tally's `linkIdForTally`. */
function buildNonceToTally(network: Network, sessionCode: string): Map<string, number> {
	const map = new Map<string, number>()
	for (let i = 0; i < network.tallies.length; i++) {
		map.set(makeNonce(sessionCode, linkIdForTally(i)), i)
	}
	return map
}

/**
 * Build a **circular** {@link QueryOutcome} directly from the known graph: find the shortest simple cycle
 * through `origin` and encode it as a one-plan outcome whose `path` nonces are this `sessionCode`'s, ready
 * for {@link reconstructRoute} + {@link runLiftForOutcome}. Returns `undefined` when `origin` is on no cycle.
 *
 * The plan carries real `members` in ring order — `origin` as `[P,V]` (participant + its own self-vote), every
 * other ring entity as `[P]` — because the node-driven mint (`net.proceed` → `mintRecord`) folds `plan.members`
 * straight into the record and throws on an empty participant or voter set. A discovered linear plan gets these
 * members (including the originator's self-vote) from discovery's return trip; a manager-built ring has no
 * discovery return trip, so this stand-in supplies them directly (a legitimate god-view: the manager wiring the
 * clearing route until the protocol-found loop is wired into this path by `feat-tallysim-clearing-trace`). Members are walked in the same order as the
 * cycle tallies so `mintRecord`'s modular link formula (`participant i → participant (i+1) mod n`) lines each
 * path link up with its endpoints.
 *
 * The discovery *sweep* runner already has a node *find* a cycle back to itself over the decentralised protocol
 * (§ Discovery simulation); wiring that protocol-found loop into the circular *consensus* path here is the
 * follow-on `feat-tallysim-clearing-trace`. Until then, constructing the ring straight from the graph the
 * simulator already holds is the stand-in, so the circular *consensus* path (and "a ring routes around a
 * non-relayer") is exercisable now. The `from` passed to {@link reconstructRoute} must equal `origin`.
 */
export function buildCircularOutcome(network: Network, sessionCode: string, origin: number): QueryOutcome | undefined {
	const cycle = findCycleThrough(network, origin)
	if (!cycle) {
		return undefined
	}
	const path = cycle.map((tally) => ({ nonce: makeNonce(sessionCode, linkIdForTally(tally)), intents: {} }))
	const members: DependentMember[] = [{ types: [PART, VOTER], address: { key: entityName(origin) } }]
	let current = origin
	for (const tally of cycle) {
		const { stock, foil } = network.tallies[tally]
		const next = stock === current ? foil : stock
		if (next !== origin) {
			members.push({ types: [PART], address: { key: entityName(next) } })
		}
		current = next
	}
	return { sessionCode, plans: [{ path, members }], found: true }
}

/**
 * Build a **direct** (single-tally, no-discovery) {@link QueryOutcome} straight from the known graph: find
 * the tally joining `from` and `to` and encode it as a one-plan outcome whose single `path` nonce is this
 * `sessionCode`'s, ready for `reconstructRoute` + `runLiftForOutcome`. Returns `undefined` when no tally
 * joins the pair. The sibling of {@link buildCircularOutcome}, and the same legitimate god-view: the manager
 * supplying the route a node already knows — a payment to an existing tally partner needs no route search.
 *
 * The session code is the caller's to mint — it must be a **structurally valid** self-expiring session code
 * (tallynet's consensus validates every record's session code; a plain label string is refused — the trading
 * driver mints a deterministic counter-derived one, see `mintDirectSessionCode` in `trading-run.ts`).
 * `InMemoryNetwork.proceed` explicitly supports a lift whose session never ran discovery ("Settlement does
 * not depend on the nonce map" — see its jsdoc in `tallynet/src/testing/network.ts`), and the sim side
 * recomputes nonces from the session code (`reconstructRoute`), so any valid code is consistent end-to-end.
 * Members follow the circular stand-in's shape: `from` as `[P,V]` (the originator self-votes), `to` as `[P]`.
 *
 * Takes the FIRST tally joining the pair in tally-array order. The profiled generator never creates parallel
 * tallies (one tally per unordered pair, globally — see `population/generate.ts` `wireEdges`), so on a
 * profiled network that first tally is the only one; a hand-built network with parallel tallies gets the
 * earliest, deterministically.
 */
export function buildDirectOutcome(network: Network, sessionCode: string, from: number, to: number): QueryOutcome | undefined {
	const tally = network.tallies.findIndex((t) => (t.stock === from && t.foil === to) || (t.stock === to && t.foil === from))
	if (tally === -1) {
		return undefined
	}
	const path = [{ nonce: makeNonce(sessionCode, linkIdForTally(tally)), intents: {} }]
	const members: DependentMember[] = [
		{ types: [PART, VOTER], address: { key: entityName(from) } },
		{ types: [PART], address: { key: entityName(to) } },
	]
	return { sessionCode, plans: [{ path, members }], found: true }
}

/** One incident edge as an entity sees it: the tally index crossed and the entity on the far end. */
export interface IncidentEdge {
	tally: number
	other: number
}

/**
 * Every entity's incident tallies, in **tally-array order** (so the cycle search is deterministic). A tally
 * `{ stock, foil }` is listed under both endpoints; a self-loop (`stock === foil`, which generators avoid)
 * is listed once and can never form a cycle (it would need a second distinct edge back).
 *
 * Exported for the trading driver's partner enumeration (`sim/trading-run.ts` walks a payer's partners in
 * this same tally-array order), so the deterministic ordering lives in exactly one place.
 */
export function incidentTallies(network: Network): IncidentEdge[][] {
	const incident: IncidentEdge[][] = Array.from({ length: network.entityCount }, () => [])
	network.tallies.forEach((tally, index) => {
		incident[tally.stock].push({ tally: index, other: tally.foil })
		if (tally.foil !== tally.stock) {
			incident[tally.foil].push({ tally: index, other: tally.stock })
		}
	})
	return incident
}

/**
 * The shortest simple cycle through `origin`, as an ordered list of tally indices (first found on a length
 * tie, iterating each entity's incident tallies in tally-array order). A cycle uses each edge at most once
 * and each interior entity at most once, needs at least two distinct edges (so it handles a 2-cycle over
 * **parallel** tallies between the same pair), and never passes back through `origin`. `undefined` when
 * `origin` lies on no cycle.
 *
 * NOTE: a depth-first search, bounded by `visited` to simple paths and pruned against the best cycle so far.
 * It is exponential on a dense graph — fine for the small hand-built rings this serves (the
 * clearing-discovery stand-in), but NOT for large generated networks; a real finder replaces it later.
 */
function findCycleThrough(network: Network, origin: number): number[] | undefined {
	const incident = incidentTallies(network)
	const visited = new Set<number>([origin])
	const pathTallies: number[] = []
	let best: number[] | undefined

	const visit = (current: number): void => {
		for (const { tally, other } of incident[current] ?? []) {
			if (pathTallies.includes(tally)) {
				continue // each edge at most once (also rules out retracing the arrival edge)
			}
			if (other === origin) {
				// Closing the loop: valid only with at least one prior edge (two distinct edges in all).
				if (pathTallies.length >= 1) {
					const cycle = [...pathTallies, tally]
					if (best === undefined || cycle.length < best.length) {
						best = cycle
					}
				}
				continue // never recurse through the origin
			}
			if (visited.has(other)) {
				continue // keep interior entities distinct (a simple cycle)
			}
			if (best !== undefined && pathTallies.length + 2 >= best.length) {
				continue // this branch's shortest possible cycle can't beat the incumbent
			}
			visited.add(other)
			pathTallies.push(tally)
			visit(other)
			pathTallies.pop()
			visited.delete(other)
		}
	}
	visit(origin)
	return best
}
