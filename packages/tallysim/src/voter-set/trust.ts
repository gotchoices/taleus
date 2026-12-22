/**
 * Trust readings for the voter-set acceptance engine: ways of asking "which other entities does a party trust
 * as voters?", derived purely from the graph's structure. A party's trust is **not** assumed mutual or shared
 * — each party has its own trusted set, and the acceptance test (`acceptance.ts`) judges a candidate voter set
 * against *every* party's own set.
 *
 * Four of the readings are **per-party**: {@link trustedVotersForReading} returns a `(p) => Set<number>`
 * accessor the acceptance search consults party by party. The other two — `nomination-backed` and its
 * counterfactual `nomination-backed-no-stall-bond` — are **route-level**: a party's trust there depends on the
 * route's *proposer*, not on `p` alone, so neither has a per-party accessor, and both are handled by a dedicated
 * branch inside `acceptance.ts` (the way `all-participants` is a route-level special case of the voting rule).
 * This module only exports the partner adjacency they reuse, via {@link proposerBackedVoters}.
 *
 * Self-trust is universal for the per-party readings: a party always trusts itself (every one below includes
 * `p` in `trustedVotersForReading(…)(p)`), matching the acceptance rule that a voter which *is* `p` counts as
 * trusted by `p`.
 *
 * ── The readings ────────────────────────────────────────────────────────────────────────────────────
 * - **`partners`** — `p` plus every entity `p` holds a tally with. **Parallel tallies between the same pair
 *   count as one partner** (the far endpoint is deduped), and a self-loop tally (`stock === foil`, which the
 *   generators never produce) adds no partner.
 * - **`partners-of-partners`** — the `partners` set plus every entity one tally further out (a partner of a
 *   partner). Still deduped; still includes `p`.
 * - **`well-known`** — `p` itself plus the network's top `wellKnownFraction` entities by degree (reusing
 *   {@link wellKnownEntities}, so the degree math and its "ties → lower id" rule live in one place).
 * - **`partners+well-known`** — the union of the `partners` set and the `well-known` set.
 * - **`nomination-backed`** (route-level, in `acceptance.ts`) — the nominator-liability reading (13.991). Under
 *   the chain-guarantee design a party accepts any voter the route's *proposer* bonds for, and the proposer may
 *   bond only voters it holds a tally with, so the universally-accepted voter pool is **the proposer's own
 *   partners** — the same partner adjacency `partners` uses. Acceptance therefore turns on the *proposer's*
 *   tally degree, not on every party's neighbourhood. Because that pool depends on the route's proposer, this
 *   reading has no per-party accessor: {@link trustedVotersForReading} rejects it and the logic lives in
 *   `acceptance.ts`; it ignores `wellKnownFraction` (no hubs involved).
 * - **`nomination-backed-no-stall-bond`** (route-level, in `acceptance.ts`) — the 13.992 **counterfactual** to
 *   `nomination-backed`. The chosen panel is identical (the proposer still fills it from its bonded partners),
 *   and the `c7`/`split` tests are judged identically (by the proposer's bond). Only the `stall` test differs:
 *   it is judged by each party's **own `partners` set** over that panel, not by the proposer's bond — the reading
 *   in which the panel-picker's bond does **not** cover a stalled vote, so a party is trusted for a stall only if
 *   the voter is genuinely its own tally partner. It measures what group-voting availability would be lost if
 *   stalls were left uncovered; the chosen design (§ 13.992) *does* bond stalls, so `nomination-backed` is the
 *   reading it supports and this is the "what if it did not" comparison. Route-level (no per-party accessor), and
 *   it also ignores `wellKnownFraction`.
 *
 * `wellKnownFraction` is required for the two well-known readings and ignored by the others. This module
 * is platform-neutral (no Node globals) and deterministic: it reads only `network.tallies` (in array order)
 * and `wellKnownEntities`, never `Map`/`Set` iteration order for any decision.
 */

import type { Network } from '../model.js'
import { wellKnownEntities } from '../sim/well-known.js'

/**
 * Which trust reading to build. The first four are per-party (via {@link trustedVotersForReading}); the last
 * two, `nomination-backed` and `nomination-backed-no-stall-bond`, are route-level and handled in `acceptance.ts`
 * (see the module docstring).
 */
export type TrustReading =
	| 'partners'
	| 'partners-of-partners'
	| 'well-known'
	| 'partners+well-known'
	| 'nomination-backed'
	| 'nomination-backed-no-stall-bond'

/** The two readings that consult the well-known hub set (and therefore need a `wellKnownFraction`). */
const WELL_KNOWN_READINGS: ReadonlySet<TrustReading> = new Set<TrustReading>(['well-known', 'partners+well-known'])

/**
 * Whether a trust reading consults the well-known hub set — i.e. needs a `wellKnownFraction`. The sweep runner
 * (`runner.ts`) reads this to decide which readings sweep the fraction ladder and which run once with no
 * fraction, so the "which readings use well-known" fact lives in this one module, not duplicated at the runner.
 */
export function readingUsesWellKnown(reading: TrustReading): boolean {
	return WELL_KNOWN_READINGS.has(reading)
}

/**
 * Direct-partner adjacency: for each entity, the **set** of far endpoints it holds a tally with. Building it
 * through a `Set` per entity dedupes parallel tallies (two tallies between the same pair ⇒ one partner) and a
 * self-loop (`stock === foil`) contributes no partner. Built once per network; the per-party trust accessors
 * read it. O(tallies).
 */
function partnerAdjacency(network: Network): Set<number>[] {
	const adjacency: Set<number>[] = Array.from({ length: network.entityCount }, () => new Set<number>())
	for (const tally of network.tallies) {
		if (tally.stock === tally.foil) {
			continue // a self-loop is not a partnership with anyone else
		}
		adjacency[tally.stock].add(tally.foil)
		adjacency[tally.foil].add(tally.stock)
	}
	return adjacency
}

/** The `partners` set for `p`: `p` itself plus its direct partners. */
function partnersOf(p: number, adjacency: Set<number>[]): Set<number> {
	const trusted = new Set<number>([p])
	for (const partner of adjacency[p]) {
		trusted.add(partner)
	}
	return trusted
}

/** The `partners-of-partners` set for `p`: the `partners` set plus every partner's partners (deduped). */
function partnersOfPartnersOf(p: number, adjacency: Set<number>[]): Set<number> {
	const trusted = partnersOf(p, adjacency)
	for (const partner of adjacency[p]) {
		for (const far of adjacency[partner]) {
			trusted.add(far)
		}
	}
	return trusted
}

/**
 * Build the per-party trust accessor for `reading`: a function `(p) => Set<number>` giving the entity ids `p`
 * trusts as voters (always including `p`). Partner adjacency and (for the well-known readings) the hub set are
 * computed **once** here; the returned accessor then answers per party, so the acceptance search calls it only
 * for the parties on a route. Each call returns a fresh `Set` the caller may iterate or mutate freely.
 *
 * Throws if a well-known reading is requested without a `wellKnownFraction` — the two other readings ignore it.
 * `wellKnownEntities` already handles the fraction edge cases (`≤ 0` ⇒ empty hub set, so `well-known` leaves a
 * party trusting only itself; `≥ 1` ⇒ every entity, so every party trusts everyone).
 */
export function trustedVotersForReading(
	network: Network,
	reading: TrustReading,
	wellKnownFraction?: number,
): (p: number) => Set<number> {
	if (WELL_KNOWN_READINGS.has(reading) && wellKnownFraction === undefined) {
		throw new Error(`trustedVotersForReading: reading "${reading}" needs a wellKnownFraction`)
	}

	switch (reading) {
		case 'partners': {
			const adjacency = partnerAdjacency(network)
			return (p) => partnersOf(p, adjacency)
		}
		case 'partners-of-partners': {
			const adjacency = partnerAdjacency(network)
			return (p) => partnersOfPartnersOf(p, adjacency)
		}
		case 'well-known': {
			const wellKnown = wellKnownEntities(network, wellKnownFraction as number)
			return (p) => new Set<number>([p, ...wellKnown])
		}
		case 'partners+well-known': {
			const adjacency = partnerAdjacency(network)
			const wellKnown = wellKnownEntities(network, wellKnownFraction as number)
			return (p) => {
				const trusted = partnersOf(p, adjacency)
				for (const hub of wellKnown) {
					trusted.add(hub)
				}
				return trusted
			}
		}
		case 'nomination-backed': {
			// Route-level: a party's trust depends on the route's proposer, not on `p` alone, so there is no
			// per-party accessor to build here. `acceptance.ts` handles it directly, reading the proposer's backed
			// pool via `proposerBackedVoters`. Reaching this is a wiring bug (the runner must branch earlier).
			throw new Error(
				'trustedVotersForReading: "nomination-backed" is route-level (depends on the route proposer); ' +
					'use proposerBackedVoters(network) and evaluateRoute\'s nomination branch, not this per-party accessor',
			)
		}
		case 'nomination-backed-no-stall-bond': {
			// Route-level, like `nomination-backed`: the proposer still picks the panel, c7/split are judged by its
			// bond, and only the `stall` test is judged per-party (by each party's own `partners` set over the
			// panel). None of that is a per-party accessor the search builds here — `acceptance.ts` handles it with
			// the nomination branch and `stallBonded: false`, threading in a `partners` accessor for the stall test.
			// Reaching this is a wiring bug (the runner must branch earlier, as it does for `nomination-backed`).
			throw new Error(
				'trustedVotersForReading: "nomination-backed-no-stall-bond" is route-level (depends on the route ' +
					"proposer, and on each party's own partners for the stall test); use evaluateRoute's nomination " +
					'branch with stallBonded:false, not this per-party accessor',
			)
		}
		default: {
			// Exhaustiveness guard: a new TrustReading value must add its own case here.
			throw new Error(`trustedVotersForReading: unknown reading ${String(reading)}`)
		}
	}
}

/**
 * The nomination-backed voter pool accessor: `(proposer) => Set` of the entities the route's proposer bonds for
 * — its **direct tally partners** — reusing the same {@link partnerAdjacency} the `partners` reading uses
 * (parallel tallies dedupe to one partner, self-loops add none), so the proposer's degree matches the other
 * readings exactly. Built once per network; `acceptance.ts`'s nomination-backed branch calls it per route.
 *
 * The proposer itself is **not** in its own pool (it holds no self-tally with itself, and under the "bond only
 * voters you have a tally with" rule it names *others*). Self-trust still covers the proposer as a voter for its
 * *own* acceptance under the existing engine, but that never helps a multi-party route — the other parties
 * accept a voter only through the proposer's bond — so the universally-accepted pool is exactly the partners.
 * Each call returns a fresh `Set` the caller may iterate or mutate freely.
 */
export function proposerBackedVoters(network: Network): (proposer: number) => Set<number> {
	const adjacency = partnerAdjacency(network)
	return (proposer) => new Set<number>(adjacency[proposer])
}
