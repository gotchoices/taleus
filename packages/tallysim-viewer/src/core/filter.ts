/**
 * **Filter** — the pure rule deciding which entities and tallies the network viewer's Filter menu hides, so a
 * payment on a 2,000-entity network can be narrowed to just the entities and tallies the developer cares about
 * (ux.md § Large networks item 3). A sibling to `core/focus.ts`: pure, headless, no DOM, no sigma, no colour.
 * {@link applyFilter} returns **which** entity ids and tally indices land in the hidden sets (and the shown /
 * total entity counts the toolbar count chip reads); turning those into node keys / `edgeKeyForTally` strings
 * and `hidden: true` overlay styling is the replay-tier wiring's job, exactly as it is for Focus.
 *
 * ── Filter vs Focus (two independent hide channels) ────────────────────────────────────────────────
 * Focus answers "what part of *this payment* am I studying?" (it dims/hides relative to the payment's reach).
 * Filter answers "which entities/tallies do I want on screen at all?" — it is **network-level**: it applies even
 * at t = 0 and with nothing selected, independent of any payment. The wiring **unions** the two hidden sets
 * before painting (hide wins over dim). This module knows nothing of Focus or of the payment.
 *
 * ── Only the criteria whose data exists (the availability rule) ────────────────────────────────────
 * ux.md's full menu is: by profile; tallies ≥ N; capacity ≥ X; online only; bad actors; clogged only. But the
 * loaded network in phase 3 carries only entity id, tally count (degree) and edge capacities — profiles, online
 * status, bad-actor flags and clogged history do not exist until later phases. So, exactly like the legend's
 * "Colour by" omitting Profile/Balance until the data carries them, {@link availableCriteria} returns only the
 * criteria the loaded data can support. In phase 3 that is **Tallies ≥ N** and **Capacity ≥ X**; the rest are
 * *absent* (not shown greyed) until their channel flag flips true. This is what satisfies ux.md's "profile
 * filter appears when profiles exist".
 *
 * ── The rules ──────────────────────────────────────────────────────────────────────────────────────
 *   - An entity is **hidden** iff it fails **any** active criterion — in phase 3, tally count < `minTallies`.
 *   - A tally is **hidden** iff it fails capacity (`totalCapacity < minCapacity`; an unlimited tally — a
 *     non-finite total — always passes capacity, never a `NaN`-compare) **or** either endpoint entity is
 *     hidden (a tally cannot float with a hidden end — this keeps the drawn graph free of dangling edges).
 *   - Empty criteria ⇒ `active: false`, empty hidden sets, every entity shown.
 *
 * ── The count chip ─────────────────────────────────────────────────────────────────────────────────
 * `shownNodeCount` / `totalNodeCount` feed the toolbar's "showing M of N" chip, which counts **entities**
 * (ux.md). The count is purely the filter's doing — it ignores Focus dimming — so the chip's meaning stays
 * stable as future criteria (profile, online, …) land: always "entities shown / entities total".
 */

/** Which filter criteria the developer has set. An absent field is that criterion *off* (never a `0` threshold). */
export interface FilterCriteria {
	/** Hide an entity with fewer than this many tallies (degree). */
	minTallies?: number
	/** Hide a tally whose total capacity is below this; an unlimited tally always passes. */
	minCapacity?: number
	// later-phase criteria join here as their data lands: profiles?: Set<string>; onlineOnly?: boolean;
	//   badActorsOnly?: boolean; cloggedOnly?: boolean — see availableCriteria + the ux.md table.
}

/** A stable id per filter criterion — drives which menu rows the shell builds (only the available ones). */
export type FilterCriterionId = 'minTallies' | 'minCapacity' | 'profile'

/** One entity, by id, with the degree (tally count) the Tallies ≥ N criterion reads. */
export interface FilterEntity {
	id: number
	tallyCount: number
}

/** One tally's endpoints (by entity id) and its total capacity (`Infinity` for an unlimited tally). */
export interface FilterTally {
	index: number
	a: number
	b: number
	/** Total swing `stockCreditLimit + foilCreditLimit`; `Infinity` (non-finite) for an unlimited tally. */
	totalCapacity: number
}

/** What {@link applyFilter} needs — the entity/tally universe and the chosen criteria. No graph object. */
export interface FilterInput {
	entities: readonly FilterEntity[]
	tallies: readonly FilterTally[]
	criteria: FilterCriteria
}

/** Which entity ids and tally indices the filter hides, plus the entity counts the count chip reads. */
export interface FilterResult {
	hiddenNodes: Set<number>
	/** Hidden tally indices. */
	hiddenEdges: Set<number>
	/** Entities that pass the filter — the "M" in "showing M of N". */
	shownNodeCount: number
	/** Every entity — the "N" in "showing M of N". */
	totalNodeCount: number
	/** True iff any criterion is set (the chip shows only while active). */
	active: boolean
}

/** The channel flags that decide which criteria the loaded data can support (phase-1/3: no profiles). */
export interface FilterChannels {
	/** Entities carry a profile the Filter can group by (phase 3: false; phase 4 onward: true). */
	hasProfiles: boolean
	// future: hasOnline, hasBadActors, hasCloggedHistory — each unlocks its criterion the same way.
}

/**
 * Which criteria the loaded data can support, in a fixed menu order. The two structural criteria the phase-3
 * network always carries (Tallies ≥ N, Capacity ≥ X) are always present; a data-gated criterion (profile, …)
 * appears only once its channel flag is true — absent, never greyed, until then.
 */
export function availableCriteria(channels: FilterChannels): FilterCriterionId[] {
	const ids: FilterCriterionId[] = ['minTallies', 'minCapacity']
	if (channels.hasProfiles) {
		ids.push('profile')
	}
	return ids
}

/** Any criterion set? An absent field is off; a present numeric threshold (even `0`) counts as set. */
function criteriaActive(criteria: FilterCriteria): boolean {
	return criteria.minTallies !== undefined || criteria.minCapacity !== undefined
}

/** Does this entity fail an active entity-level criterion (phase 3: the tally-count floor)? */
function entityFails(entity: FilterEntity, criteria: FilterCriteria): boolean {
	return criteria.minTallies !== undefined && entity.tallyCount < criteria.minTallies
}

/** Does this tally fail the capacity floor? An unlimited (non-finite) total passes any finite threshold. */
function tallyFailsCapacity(tally: FilterTally, criteria: FilterCriteria): boolean {
	// `Infinity < anyFinite` is false, so an unlimited tally passes; a `0`-capacity tally fails a positive floor.
	// Never a NaN-compare: `totalCapacity` is always a number (finite or `Infinity`).
	return criteria.minCapacity !== undefined && tally.totalCapacity < criteria.minCapacity
}

/** Decide which entities/tallies the filter hides. Pure — see the module header for the semantics. */
export function applyFilter(input: FilterInput): FilterResult {
	const { entities, tallies, criteria } = input
	const totalNodeCount = entities.length
	if (!criteriaActive(criteria)) {
		return { hiddenNodes: new Set(), hiddenEdges: new Set(), shownNodeCount: totalNodeCount, totalNodeCount, active: false }
	}
	const hiddenNodes = new Set<number>()
	for (const entity of entities) {
		if (entityFails(entity, criteria)) {
			hiddenNodes.add(entity.id)
		}
	}
	const hiddenEdges = new Set<number>()
	for (const tally of tallies) {
		// Hide a tally that fails capacity OR has a hidden endpoint — the latter keeps the drawn graph free of
		// dangling edges (an edge to nowhere).
		if (tallyFailsCapacity(tally, criteria) || hiddenNodes.has(tally.a) || hiddenNodes.has(tally.b)) {
			hiddenEdges.add(tally.index)
		}
	}
	return {
		hiddenNodes,
		hiddenEdges,
		shownNodeCount: totalNodeCount - hiddenNodes.size,
		totalNodeCount,
		active: true,
	}
}
