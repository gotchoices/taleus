/**
 * **Draw order** — the single pure rank that decides which nodes and edges paint on top of which others, so a
 * payment's coloured route can always be read above the resting/dimmed crowd (ux.md § Large networks). Higher
 * rank = drawn later = on top. Kept here (pure, headless, jest-tested, no sigma / DOM / palette) so both tiers
 * agree on one ordering: the sigma-free {@link import('../replay/paint.js').buildOverlay} stamps the rank on each
 * overlay node/edge, and the renderer ({@link import('../graph/render.js')}) resolves the resting/dimmed ranks for
 * items the overlay never keyed. Sibling of {@link import('./lod.js')} (the zoom-band rules) — this is the single
 * obvious home for the z-ranking those two concerns both touch.
 *
 * The ordering is **dimmed < resting < active**, and within active **pruned < searched < found < promised <
 * settled < lit** — a Focus/isolate-dimmed item sinks lowest, an untouched resting item sits just above it, and
 * anything the payment touched draws above both (a dropped search candidate lowest of the active tier, the
 * hovered/picked item highest of all). The `found` tier is the chosen route lit at `plan-found` (not isolated),
 * drawn above the searched spread yet below the settlement walk so the promise/commit colours overwrite it hop by
 * hop. sigma only *compares* z values, so the absolute numbers are arbitrary — only their order matters.
 */

/** A paint category, mapped by {@link drawRank} to its z-order rank. Higher rank draws later (on top). */
export type DrawCategory =
	| 'dimmed' //   recessive: a Focus/isolate-dimmed node/edge — the lowest layer
	| 'resting' //  recessive: an untouched background node/edge
	| 'pruned' //   active: a dropped search candidate
	| 'searched' // active: a lit/searched spread node/edge, and a role-roled node
	| 'found' //    active: the chosen route lit at `plan-found` (not isolated), under the consensus layer
	| 'promised' // active: a promise/vote in flight
	| 'settled' //  active: committed / void-flash / the isolated route — the top settled tier
	| 'lit' //      the hovered / selected / picked item — always on top

/** The z-order rank of each paint category. Only the ordering is significant (sigma compares, never reads absolutely). */
const RANK: Record<DrawCategory, number> = {
	dimmed: 0,
	resting: 1,
	pruned: 2,
	searched: 3,
	found: 4,
	promised: 5,
	settled: 6,
	lit: 7,
}

/** The z-order rank for a paint category — higher draws on top. See {@link DrawCategory} for the ordering. */
export function drawRank(category: DrawCategory): number {
	return RANK[category]
}
