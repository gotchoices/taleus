/**
 * Trust readings for the voter-set acceptance engine: four different ways of asking "which other entities
 * does a party trust as voters?", derived purely from the graph's structure. A party's trust is **not**
 * assumed mutual or shared — each party has its own trusted set, and the acceptance test (`acceptance.ts`)
 * judges a candidate voter set against *every* party's own set.
 *
 * Self-trust is universal: a party always trusts itself (every reading below includes `p` in
 * `trustedVotersForReading(…)(p)`), matching the acceptance rule that a voter which *is* `p` counts as
 * trusted by `p`.
 *
 * ── The four readings ────────────────────────────────────────────────────────────────────────────────
 * - **`partners`** — `p` plus every entity `p` holds a tally with. **Parallel tallies between the same pair
 *   count as one partner** (the far endpoint is deduped), and a self-loop tally (`stock === foil`, which the
 *   generators never produce) adds no partner.
 * - **`partners-of-partners`** — the `partners` set plus every entity one tally further out (a partner of a
 *   partner). Still deduped; still includes `p`.
 * - **`well-known`** — `p` itself plus the network's top `wellKnownFraction` entities by degree (reusing
 *   {@link wellKnownEntities}, so the degree math and its "ties → lower id" rule live in one place).
 * - **`partners+well-known`** — the union of the `partners` set and the `well-known` set.
 *
 * `wellKnownFraction` is required for the two well-known readings and ignored by the other two. This module
 * is platform-neutral (no Node globals) and deterministic: it reads only `network.tallies` (in array order)
 * and `wellKnownEntities`, never `Map`/`Set` iteration order for any decision.
 */

import type { Network } from '../model.js'
import { wellKnownEntities } from '../sim/well-known.js'

/** Which of the four trust readings to build. See the module docstring for each one's meaning. */
export type TrustReading = 'partners' | 'partners-of-partners' | 'well-known' | 'partners+well-known'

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
		default: {
			// Exhaustiveness guard: a new TrustReading value must add its own case here.
			throw new Error(`trustedVotersForReading: unknown reading ${String(reading)}`)
		}
	}
}
