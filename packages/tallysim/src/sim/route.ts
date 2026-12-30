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
 * (the discovery originator); `linkIdOf` names each tally's link (the sim's `T<i>` unless the entity names its
 * tallies otherwise, as the real record entity does by CID). Throws if a path nonce resolves to no tally for `sessionCode`, or if a tally
 * is not incident to the current entity (a non-contiguous walk) — either signals a route-reconstruction
 * bug, since the sim built this network and ran this very discovery.
 */
export function reconstructRoute<TTerms, TPayload>(
	network: Network,
	sessionCode: string,
	from: number,
	plan: Plan<TTerms, TPayload>,
	linkIdOf: (tally: number) => string = linkIdForTally,
): LiftRoute {
	const nonceToTally = buildNonceToTally(network, sessionCode, linkIdOf)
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
function buildNonceToTally(network: Network, sessionCode: string, linkIdOf: (tally: number) => string): Map<string, number> {
	const map = new Map<string, number>()
	for (let i = 0; i < network.tallies.length; i++) {
		map.set(makeNonce(sessionCode, linkIdOf(i)), i)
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
	return cycle ? ringOutcome(network, sessionCode, origin, cycle) : undefined
}

/**
 * Encode an ordered tally cycle through `origin` as a one-plan {@link QueryOutcome}: the path nonces for this
 * `sessionCode`, and real `members` in ring order — `origin` as `[P,V]` (participant + its own self-vote),
 * every other ring entity as `[P]` — exactly the member shape {@link buildCircularOutcome} documents. The one
 * shared tail of the two ring builders (circular stand-in and clearing), so they cannot drift.
 */
function ringOutcome(network: Network, sessionCode: string, origin: number, cycle: readonly number[]): QueryOutcome {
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
 * The node-local policy/state a clearing-loop search consults — handed in by the trading driver so this
 * module stays free of store/profile dependencies. `capacity` reads the LIVE shared store (not the model's
 * setup balances); `joins` reads each entity's own `clearing.joinsOthers`; `closingRoom` is how much more the
 * ORIGIN may accrue on a given tally (its `clearing.bound` minus its current signed position there).
 */
export interface ClearingLoopView {
	/** Live directed capacity for value flowing `from` → the other endpoint across `tally`. */
	capacity(tally: number, from: number): number
	/** Whether `entity` relays others' clearing lifts (its own `clearing.joinsOthers`). */
	joins(entity: number): boolean
	/** How much more the origin may accrue on `tally` before hitting its own `clearing.bound`. */
	closingRoom(tally: number): number
}

/**
 * Build a **clearing** circular {@link QueryOutcome}: the shortest simple cycle through `origin` whose FIRST
 * hop is `firstTally` in the shed direction (origin → its partner), whose every hop has live directed
 * capacity ≥ `amount`, whose every interior entity relays (`view.joins`), and whose closing hop leaves the
 * origin within its own `bound` (`view.closingRoom ≥ amount`). Returns `undefined` when no such loop exists
 * (the origin's attempt is then **counted** `no-loop`, not failed). The clearing sibling of
 * {@link buildCircularOutcome} and the same legitimate god-view stand-in: the loop is built from the graph
 * the simulator holds, not protocol-found — `feat-tallysim-clearing-trace` swaps the protocol-found loop in
 * internally, with no change to the driver's call site.
 */
export function buildClearingOutcome(
	network: Network,
	sessionCode: string,
	origin: number,
	firstTally: number,
	amount: number,
	view: ClearingLoopView,
): QueryOutcome | undefined {
	const cycle = findClearingCycle(network, origin, firstTally, amount, view)
	return cycle ? ringOutcome(network, sessionCode, origin, cycle) : undefined
}

/**
 * The cycle search behind {@link buildClearingOutcome}: {@link findCycleThrough}'s bounded DFS with the first
 * hop pinned to `firstTally` and three extra prunes — per-hop live capacity ≥ `amount`, interior entities
 * must relay (`view.joins`, including the first hop's partner), and the closing hop must satisfy
 * `view.closingRoom ≥ amount`. Deterministic (incident tallies in tally-array order); shortest cycle wins,
 * first found on a length tie. Same exponential-on-dense-graphs caveat as `findCycleThrough` — fine for the
 * small simulated economies this serves until the protocol-found loop replaces it.
 */
function findClearingCycle(
	network: Network,
	origin: number,
	firstTally: number,
	amount: number,
	view: ClearingLoopView,
): number[] | undefined {
	if (view.capacity(firstTally, origin) < amount) {
		return undefined
	}
	const { stock, foil } = network.tallies[firstTally]
	const start = stock === origin ? foil : foil === origin ? stock : undefined
	if (start === undefined || start === origin || !view.joins(start)) {
		return undefined // firstTally not incident to origin, a self-loop, or a partner that relays nobody's lifts
	}
	const incident = incidentTallies(network)
	const visited = new Set<number>([origin, start])
	const pathTallies: number[] = [firstTally]
	let best: number[] | undefined

	const visit = (current: number): void => {
		for (const { tally, other } of incident[current] ?? []) {
			if (pathTallies.includes(tally)) {
				continue // each edge at most once (also rules out retracing the arrival edge)
			}
			if (view.capacity(tally, current) < amount) {
				continue // a hop the live store cannot carry is never taken (the fast store would throw on booking)
			}
			if (other === origin) {
				// Closing the loop: the origin accrues `amount` on this tally, so its own bound must leave room.
				if (view.closingRoom(tally) >= amount && (best === undefined || pathTallies.length + 1 < best.length)) {
					best = [...pathTallies, tally]
				}
				continue // never recurse through the origin
			}
			if (visited.has(other) || !view.joins(other)) {
				continue // keep interior entities distinct, and only through entities that relay others' lifts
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
	visit(start)
	return best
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
