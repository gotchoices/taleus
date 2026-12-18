/**
 * Oracle check — the pure, **headless** "could this payment ever have routed?" comparison shown when a
 * payment search ends having found no usable route (ux.md § Step 2 / § Step 4). The viewer already holds the
 * loaded {@link Network}, so this runs the whole-graph {@link Oracle} (from `tallysim`) **in the browser** —
 * never a service call — and turns the result into one plain-English sentence the step-2 wiring drops
 * straight into `PaymentStepModel.noPath.comparison`. No DOM, no live service: just the ground-truth
 * comparison and its wording. The viewer wiring that *shows* this lives in the capstone ticket
 * `tallysim-viewer-live-faults-oracle`.
 *
 * ── Why the verdict is always one of three stories ───────────────────────────────────────────────────
 * The lift protocol guarantees **found ⊆ oracle**: the real `tallynet` search never finds a route the
 * oracle denies. So on a genuine "no path found", the whole-network check can only honestly report:
 *
 *   1. **depth-shortfall** — a single capacity-feasible route *exists* but is deeper than the search looked
 *      (shortest `N` hops, `N > searchedDepth`). The search's depth bound, not the network, is the reason.
 *   2. **capacity-shortfall** — no single route carries the amount at *any* depth, and even ignoring depth
 *      the max s→t flow is below the amount. The network genuinely cannot carry this much between them.
 *   3. **none** — the whole-network check finds no *network-level* reason for the failure. Two sub-cases,
 *      told apart by which field is set:
 *        - `shortestHops` set: a route exists *within* the searched depth, so the network could have carried
 *          it — the live search (conservatism) or an active fault that removed capacity the loaded network
 *          still shows blocked it. The capstone adds the fault-aware wording; this module states the
 *          network truth ("a path exists within the searched depth").
 *        - `maxFlow` set: no single route exists, yet the aggregate max-flow is ≥ the amount — the amount
 *          could only move split across more than one route, which a single-path lift cannot do.
 *
 * ── Self-payment (clearing a loop back to the payer) ─────────────────────────────────────────────────
 * When `from === to` the payment is a **cycle**, not a path (shortest loop length ≥ 2, never 0). The
 * oracle's `routeExistence` delegates to `selfPayment` for this. The wording speaks of a "loop back to the
 * payer", never "a path to the recipient". `maxFlow(from, from)` is 0 (an s→t flow needs a distinct sink),
 * so it is **not** consulted for a self-payment — a no-loop verdict is reported structurally.
 *
 * ── Infinity capacities ──────────────────────────────────────────────────────────────────────────────
 * An unlimited tally has `Infinity` capacity. The oracle treats `Infinity >= amount` as always-sufficient
 * and returns `Infinity` from `maxFlow` on an all-unlimited path; both are passed through here untouched
 * (never clamped to a finite number) — a payment that routes over an unlimited path is never a capacity
 * shortfall. (In this module's flow a reached `maxFlow` is always finite: an all-unlimited augmenting path
 * is a single unlimited route, which `routeExistence` would already have found, so `maxFlow` is only
 * consulted once no such route exists.)
 *
 * ── The generous depth bound ─────────────────────────────────────────────────────────────────────────
 * The oracle is run at a *generous* bound rather than the searched depth: `network.entityCount`. A simple
 * path visits each entity at most once (≤ `entityCount` hops) and a simple cycle has ≤ `entityCount` edges,
 * so the entity count is a safe upper bound on any route/loop length — and, unlike `Infinity`, a finite
 * non-negative integer the oracle's `maxDepth` guard accepts.
 *
 * NOTE: `maxFlow` (Edmonds–Karp, O(V·E²)) and the bounded BFS run **once per search end, on the no-route
 * path only** — never per frame — so the cost is fine even on the 2,000-entity sample. If a caller ever
 * drives this per frame, cache the result per (network, from, to, amount) instead.
 */

import { Oracle, type Network } from 'tallysim'

/** Which of the three stories the whole-network check tells (see the module header). */
export type OracleCheckKind = 'depth-shortfall' | 'capacity-shortfall' | 'none'

/** The whole-network verdict the step-2 wiring renders directly (via {@link OracleCheckResult.text}). */
export interface OracleCheckResult {
	/** The story: a too-deep route, a capacity shortfall, or no network-level cause. */
	kind: OracleCheckKind
	/** Shortest hop count of the route/loop the check found; set whenever the network has a route. */
	shortestHops?: number
	/** Max s→t flow (Edmonds–Karp); set on `capacity-shortfall` and the aggregate `none` case (not for self-payments). */
	maxFlow?: number
	/** A plain-English sentence, ready to drop into `PaymentStepModel.noPath.comparison`. */
	text: string
}

/** What {@link checkNoRoute} needs: the loaded network, the payment, and how deep the search looked. */
export interface OracleCheckInput {
	/** The network the viewer holds — the whole-graph check runs on this, in the browser. */
	network: Network
	/** The paying entity (`query.from`). */
	from: number
	/** The recipient entity (`query.to`); `from === to` is a self-payment (clear a loop back to the payer). */
	to: number
	/** The payment amount. Must be a finite number > 0; a degenerate value is guarded, not passed to the oracle. */
	amount: number
	/** The depth the search ran to (`query.depth`), compared against the oracle's shortest route/loop. */
	searchedDepth: number
}

/**
 * Compare a no-route search end against the whole-network ground truth and return the plain-English verdict.
 * Pure and non-throwing: a degenerate amount or out-of-range endpoint yields a safe "could not run" result
 * rather than an exception into the UI, and a non-integer/negative searched depth is normalised for display.
 * See the module header for the three stories and the self-payment / Infinity handling.
 */
export function checkNoRoute(input: OracleCheckInput): OracleCheckResult {
	const { network, from, to, amount } = input
	if (!endpointsInRange(network, from, to) || !isPayableAmount(amount)) {
		// Degenerate input (the oracle would throw on it). The capstone only calls this on a real payment,
		// so this is a defensive guard, not a path the UI reaches; report it plainly rather than throwing.
		return { kind: 'none', text: 'The whole-network check could not run for this payment.' }
	}

	const searchedDepth = normaliseSearchedDepth(input.searchedDepth)
	const isSelf = from === to

	const oracle = Oracle.fromNetwork(network)
	const bound = generousDepthBound(network)
	const route = oracle.routeExistence(from, to, amount, bound) // a self-payment delegates to selfPayment

	if (route.exists) {
		const hops = route.shortestLength ?? bound // shortestLength is present iff exists; `?? bound` satisfies the type
		return hops > searchedDepth
			? depthShortfall(isSelf, hops, searchedDepth)
			: routeWithinDepth(isSelf, hops, searchedDepth)
	}

	// No single capacity-feasible route/loop exists at any depth.
	if (isSelf) {
		// `maxFlow` has no distinct sink for a self-payment (it returns 0), so report the loop structurally.
		return noLoopForAmount(amount)
	}
	const flow = oracle.maxFlow(from, to)
	return flow < amount ? capacityShortfall(amount, flow) : noneAggregate(amount, flow)
}

/** A finite, non-negative integer hop bound ≥ any simple-path / simple-cycle length in the graph. */
function generousDepthBound(network: Network): number {
	return Math.max(0, network.entityCount)
}

/** Coerce the searched depth to a non-negative integer for comparison/display (it is never handed to the oracle). */
function normaliseSearchedDepth(searchedDepth: number): number {
	if (!Number.isFinite(searchedDepth)) {
		return 0
	}
	return Math.max(0, Math.trunc(searchedDepth))
}

/** Both endpoints must be valid entity ids for this network (the oracle throws otherwise). */
function endpointsInRange(network: Network, from: number, to: number): boolean {
	const inRange = (id: number): boolean => Number.isInteger(id) && id >= 0 && id < network.entityCount
	return inRange(from) && inRange(to)
}

/** The amount must be a finite number > 0 (the oracle rejects a non-positive or non-finite amount). */
function isPayableAmount(amount: number): boolean {
	return Number.isFinite(amount) && amount > 0
}

/** Render an amount / flow figure plainly; an unlimited (`Infinity`) figure reads as "unlimited". */
function amountText(value: number): string {
	return value === Infinity ? 'unlimited' : String(value)
}

/** "No path found." / "No loop found." — the lead clause, depending on whether the payment is a self-payment. */
function lead(isSelf: boolean): string {
	return isSelf ? 'No loop found.' : 'No path found.'
}

/** "a path" / "a loop back to the payer" — the subject the whole-network check speaks about. */
function subject(isSelf: boolean): string {
	return isSelf ? 'a loop back to the payer' : 'a path'
}

/** Verdict 1: the network has a route/loop, but it is deeper than the search looked. */
function depthShortfall(isSelf: boolean, hops: number, searchedDepth: number): OracleCheckResult {
	return {
		kind: 'depth-shortfall',
		shortestHops: hops,
		text: `${lead(isSelf)} The whole-network check says ${subject(isSelf)} exists (${hops} hops) but the search depth was ${searchedDepth}.`,
	}
}

/** Verdict 3a: the network has a route/loop *within* the searched depth, so the cause is the search or a fault, not the network. */
function routeWithinDepth(isSelf: boolean, hops: number, searchedDepth: number): OracleCheckResult {
	return {
		kind: 'none',
		shortestHops: hops,
		text: `${lead(isSelf)} The whole-network check says ${subject(isSelf)} exists (${hops} hops) within the searched depth of ${searchedDepth} — the network could carry it, so the live search or an active fault, not the network, blocked it.`,
	}
}

/** Verdict 2: no single route carries the amount at any depth, and the aggregate max-flow falls short too. */
function capacityShortfall(amount: number, flow: number): OracleCheckResult {
	return {
		kind: 'capacity-shortfall',
		maxFlow: flow,
		text: `No path found. The whole-network check says no path can carry ${amountText(amount)} (max ${amountText(flow)}).`,
	}
}

/** Verdict 2 for a self-payment: no loop back to the payer can carry the amount (max-flow is meaningless for `from === to`). */
function noLoopForAmount(amount: number): OracleCheckResult {
	return {
		kind: 'capacity-shortfall',
		text: `No loop found. The whole-network check finds no loop back to the payer that can carry ${amountText(amount)}.`,
	}
}

/** Verdict 3b: no single route carries the amount, yet the aggregate max-flow could — only split across more than one route. */
function noneAggregate(amount: number, flow: number): OracleCheckResult {
	return {
		kind: 'none',
		maxFlow: flow,
		text: `No path found. The whole-network check finds no single route that can carry ${amountText(amount)}; the network's total capacity between them is ${amountText(flow)}, but only split across more than one route.`,
	}
}
