/**
 * **Level of detail** — the pure decisions behind the viewer's automatic "show less when zoomed out, more when
 * zoomed in" behaviour (ux.md § Large networks item 4). These are the genuine *rules*, kept here (pure, headless,
 * jest-tested, no DOM / sigma / palette) so the raw sigma thresholds stay the renderer's only un-tested concern:
 *
 *   - {@link detailBand} maps the camera's zoom `ratio` to one of three bands — the renderer gates arrowheads and
 *     tally thickness on it (full detail only at `near`).
 *   - {@link isImportantNode} decides whether an entity keeps its label (and role mark) at *any* zoom, regardless
 *     of the band — the payment-relevant entities the developer must never lose in a 2,000-entity crowd.
 *   - {@link dotsAsColourOnly} is the forward-looking policy for the message-dot degradation (dormant until the
 *     phase-5 live-stepping dot animation exists — see the NOTE at its one wiring site).
 *
 * The thresholds are **not** baked in here: the renderer passes them in as named constants ({@link DetailThresholds}),
 * so there is one tunable place and these functions stay data-driven and testable.
 */

/** A level-of-detail band. Lower camera ratio = zoomed in = more detail; `near` is the most detailed. */
export type DetailBand = 'far' | 'mid' | 'near'

/** The two ratio cut points between the three bands. `near` < `mid`: at or below `near` is the `near` band. */
export interface DetailThresholds {
	near: number
	mid: number
}

/**
 * Map the camera's zoom `cameraRatio` to a {@link DetailBand}. sigma's camera ratio is 1 at the whole-graph fit
 * and *decreases* as the view zooms in, so a smaller ratio means more detail: `ratio ≤ near` is `near` (full
 * detail), `near < ratio ≤ mid` is `mid`, and `ratio > mid` is `far` (least detail). The cut points are inclusive
 * on the lower band, so a ratio sitting exactly on a threshold takes the more-detailed band.
 */
export function detailBand(cameraRatio: number, thresholds: DetailThresholds): DetailBand {
	if (cameraRatio <= thresholds.near) {
		return 'near'
	}
	if (cameraRatio <= thresholds.mid) {
		return 'mid'
	}
	return 'far'
}

/**
 * The entity-id sets that make a node "important" — it keeps its label and role mark at every zoom. Any node that
 * is the selected (pinned) entity, the hovered entity, the payer, the recipient, on the selected path, or a voter
 * is important. `path` and `voters` are sets; the single-value roles may be absent. `hovered` is included for
 * completeness (the renderer may already force a hovered node visible by other means, but the rule lives here).
 */
export interface ImportantNodeSets {
	selected?: number
	hovered?: number
	payer?: number
	recipient?: number
	path: ReadonlySet<number>
	voters: ReadonlySet<number>
}

/** Whether entity `id` is "important" enough to keep its label/mark regardless of the zoom band — see {@link ImportantNodeSets}. */
export function isImportantNode(id: number, sets: ImportantNodeSets): boolean {
	return (
		id === sets.selected ||
		id === sets.hovered ||
		id === sets.payer ||
		id === sets.recipient ||
		sets.path.has(id) ||
		sets.voters.has(id)
	)
}

/**
 * Whether message dots should degrade to tally **colour changes only** at the current in-flight count (ux.md: above
 * 200 simultaneous messages). `true` once `simultaneousMessages` exceeds `cap`. **Forward-looking:** the viewer has
 * no per-message dot animation yet (the payment unfolds through timed tally colour changes; live per-message
 * stepping is phase 5), so this policy
 * is wired but dormant — see the NOTE at its would-be draw site in the replay tier.
 */
export function dotsAsColourOnly(simultaneousMessages: number, cap = 200): boolean {
	return simultaneousMessages > cap
}
