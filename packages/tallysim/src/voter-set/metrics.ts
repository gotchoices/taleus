/**
 * Voter-set run metrics: aggregate a batch of per-route acceptance decisions (from {@link evaluateRoute},
 * each paired with its route's length) into one run summary. A **pure module** — decisions in, a summary out,
 * no oracle / network / filesystem — so it is testable with hand-built batches and the sweep runner
 * (`runner.ts`) reuses it unchanged. Reuses `DistributionSummary` / `summarizeDistribution` from `../metrics.js`.
 *
 * Degenerate cells are guarded the way `../metrics.ts` does: a share over zero routed payments is **0, never
 * NaN**, and a distribution over zero samples reports `count: 0` with zeroed scalars rather than throwing.
 *
 * ── Concentration (how few parties the acceptable sets lean on) ────────────────────────────────────────
 * Over the acceptable routes, count how many of those routes each entity appears in (an entity **covers** a
 * route iff it is in that route's chosen set). Then:
 *   - `topVoterShare` = (max appearances) / (acceptable routes) — the share of acceptable routes whose chosen
 *     set includes the single most-used voter.
 *   - `votersCoveringX`: sort entities by appearances descending (ties → lower id), greedily take entities
 *     until the **union** of the routes they appear in reaches `X%` of acceptable routes, and report the count
 *     taken. This is the simple greedy heuristic, not an optimal set cover — it reads "how few notary-like
 *     parties would it take to be in half / nine-tenths of the acceptable sets".
 * A high concentration means the design leans on a handful of notary-like parties — a structural fact to
 * report plainly, not to fix.
 *
 * The cross-cell `wellKnownFractionNeeded` (smallest swept fraction where `shareAcceptable ≥ 0.9`) is **not**
 * here: it spans cells and is computed in the experiment's analysis (ticket `13.95.3`), never per run.
 */

import { summarizeDistribution, type DistributionSummary } from '../metrics.js'
import type { VoterSetDecision } from './acceptance.js'

/** One routed payment's outcome: its route length (parties = hops + 1) and the acceptance decision over it. */
export interface RouteOutcome {
	/** Number of parties on the route (`route.length`). */
	length: number
	/** The per-route acceptance decision from {@link evaluateRoute}. */
	decision: VoterSetDecision
}

/** Per-length acceptance tally, one entry per distinct route length seen (sorted ascending by the aggregator). */
export interface VoterSetLengthBucket {
	/** The route length (parties). */
	length: number
	/** How many routed payments had this length. */
	routed: number
	/** How many of those had an acceptable voter set. */
	acceptable: number
	/** `acceptable / routed` (0 when `routed` is 0, which never happens for a present bucket). */
	share: number
}

/** The composition of the chosen voter sets over acceptable routes: on-route / outsider / well-known counts. */
export interface VoterSetComposition {
	/** Distribution of how many chosen voters were parties on the route. */
	onRoute: DistributionSummary
	/** Distribution of how many chosen voters were **not** on the route. */
	outsider: DistributionSummary
	/** Distribution of how many chosen voters were in the well-known hub set. */
	wellKnown: DistributionSummary
}

/** How concentrated the chosen voter sets are across the acceptable routes of a run. */
export interface VoterSetConcentration {
	/** How many distinct entities serve as a voter in any acceptable route's chosen set. */
	distinctVoters: number
	/** Share of acceptable routes whose chosen set includes the single most-used voter (0 when none acceptable). */
	topVoterShare: number
	/** Fewest distinct voters whose routes cover ≥ 50% of acceptable routes (greedy; 0 when none acceptable). */
	votersCovering50: number
	/** Fewest distinct voters whose routes cover ≥ 90% of acceptable routes (greedy; 0 when none acceptable). */
	votersCovering90: number
}

/**
 * One voter-set run's aggregated metrics. The **headline** is {@link VoterSetRunMetrics.shareAcceptable}; the
 * route-exists share is provenance only (the fraction of drawn payments that had any route at all).
 */
export interface VoterSetRunMetrics {
	/** Payments that had a route (only these count toward the shares below). */
	routedCount: number
	/** Payments with no route — excluded from the shares, counted separately. */
	noRouteCount: number
	/** `routedCount / (routedCount + noRouteCount)` — provenance, not the headline (0 when no payments). */
	routeExistsShare: number
	/** **HEADLINE**: routes with an acceptable voter set / `routedCount` (0 when no routed payments). */
	shareAcceptable: number
	/** Per-length acceptance, ascending by length — longer routes are expected to fall. */
	acceptableByLength: VoterSetLengthBucket[]
	/** Composition of the chosen sets over acceptable routes. */
	composition: VoterSetComposition
	/** How concentrated the chosen sets are across acceptable routes. */
	concentration: VoterSetConcentration
}

/**
 * Aggregate a batch of per-route {@link RouteOutcome}s (the routed payments) plus a separate `noRouteCount`
 * (payments with no route) into one {@link VoterSetRunMetrics}. Pure and deterministic: every list is walked
 * in index order and the per-length / concentration rankings sort explicitly, so no `Map`/`Set` iteration
 * order decides a value.
 */
export function summarizeVoterSetRun(outcomes: readonly RouteOutcome[], noRouteCount: number): VoterSetRunMetrics {
	const routedCount = outcomes.length
	const totalPayments = routedCount + noRouteCount

	let acceptableCount = 0
	const onRouteSamples: number[] = []
	const outsiderSamples: number[] = []
	const wellKnownSamples: number[] = []
	const byLength = new Map<number, { routed: number; acceptable: number }>()
	// The chosen voter sets of the acceptable routes, in encounter order — the raw input to concentration.
	const acceptableChosenSets: number[][] = []

	for (const { length, decision } of outcomes) {
		let bucket = byLength.get(length)
		if (bucket === undefined) {
			bucket = { routed: 0, acceptable: 0 }
			byLength.set(length, bucket)
		}
		bucket.routed++
		if (decision.exists) {
			acceptableCount++
			bucket.acceptable++
			onRouteSamples.push(decision.onRouteCount ?? 0)
			outsiderSamples.push(decision.outsiderCount ?? 0)
			wellKnownSamples.push(decision.wellKnownCount ?? 0)
			acceptableChosenSets.push(decision.chosen ?? [])
		}
	}

	const acceptableByLength: VoterSetLengthBucket[] = [...byLength.entries()]
		.sort((a, b) => a[0] - b[0])
		.map(([length, { routed, acceptable }]) => ({
			length,
			routed,
			acceptable,
			share: routed > 0 ? acceptable / routed : 0,
		}))

	return {
		routedCount,
		noRouteCount,
		routeExistsShare: totalPayments > 0 ? routedCount / totalPayments : 0,
		shareAcceptable: routedCount > 0 ? acceptableCount / routedCount : 0,
		acceptableByLength,
		composition: {
			onRoute: summarizeDistribution(onRouteSamples),
			outsider: summarizeDistribution(outsiderSamples),
			wellKnown: summarizeDistribution(wellKnownSamples),
		},
		concentration: summarizeConcentration(acceptableChosenSets),
	}
}

/** Build the {@link VoterSetConcentration} over the chosen sets of the acceptable routes (see module docstring). */
function summarizeConcentration(acceptableChosenSets: readonly number[][]): VoterSetConcentration {
	const acceptableRoutes = acceptableChosenSets.length
	if (acceptableRoutes === 0) {
		return { distinctVoters: 0, topVoterShare: 0, votersCovering50: 0, votersCovering90: 0 }
	}

	// Per entity, the indices of the acceptable routes whose chosen set includes it. Chosen sets arrive sorted
	// ascending (from the engine), so routesByVoter is built in a fixed order.
	const routesByVoter = new Map<number, number[]>()
	for (let r = 0; r < acceptableChosenSets.length; r++) {
		for (const id of acceptableChosenSets[r]) {
			let routes = routesByVoter.get(id)
			if (routes === undefined) {
				routes = []
				routesByVoter.set(id, routes)
			}
			routes.push(r)
		}
	}

	// Rank by appearances descending, ties → lower id (explicit sort — never rely on Map insertion order).
	const ranked = [...routesByVoter.entries()]
		.map(([id, routes]) => ({ id, routes }))
		.sort((a, b) => b.routes.length - a.routes.length || a.id - b.id)

	return {
		distinctVoters: routesByVoter.size,
		topVoterShare: ranked[0].routes.length / acceptableRoutes,
		votersCovering50: greedyCoverCount(ranked, acceptableRoutes, 0.5),
		votersCovering90: greedyCoverCount(ranked, acceptableRoutes, 0.9),
	}
}

/**
 * Fewest top-ranked voters whose **union** of covered routes reaches `fraction` of `acceptableRoutes`. Greedy by
 * the pre-sorted `ranked` order (appearances desc, ties → lower id) — a heuristic, not an optimal set cover.
 * Always terminates reaching the target: every acceptable route has a non-empty chosen set, so taking every
 * voter covers every route.
 */
function greedyCoverCount(
	ranked: readonly { id: number; routes: number[] }[],
	acceptableRoutes: number,
	fraction: number,
): number {
	const target = Math.ceil(fraction * acceptableRoutes)
	const covered = new Uint8Array(acceptableRoutes)
	let coveredCount = 0
	let taken = 0
	for (const entry of ranked) {
		if (coveredCount >= target) {
			break
		}
		taken++
		for (const r of entry.routes) {
			if (covered[r] === 0) {
				covered[r] = 1
				coveredCount++
			}
		}
	}
	return taken
}
