/**
 * The single palette/theme module every rendering tier draws from, so the graph view (this ticket) and the
 * later replay and sweep views stay visually consistent and re-theme in one place. Light and dark are both
 * **selected** palettes (the dark set is its own steps, not an automatic inversion), and the colours are a
 * colour-blind-safe set — the validated default from the data-viz palette reference, chosen for CVD
 * separation on each surface.
 *
 * ── What encodes what (graph view) ─────────────────────────────────────────────────────────────────
 *   - **Nodes** are drawn in a recessive neutral fill (colour is not a node channel in the graph view) and are
 *     **sized by degree** (tally count) by the render tier, so hubs read larger than leaves.
 *   - **Edges (finite capacity)** carry total capacity as **thickness only** (log-normalised), drawn in a
 *     neutral grey ({@link Palette.tallyResting}) — no hue; colour is reserved for the replay tier's payment state.
 *   - **Edges (unlimited capacity)** use a distinct violet and a fixed thickness, so an `Infinity` tally never
 *     masquerades as a merely-large finite one (the thickness scale tops out well below it).
 *   - **Highlight** (hover / search selection) is a warm accent that separates from the neutral node/tally fills
 *     and the violet unlimited edges.
 *   - **found** is the replay's "route found" mark (status green); on the shared palette so replay does not
 *     invent a second green.
 *
 * ── What encodes what (replay tier) ────────────────────────────────────────────────────────────────
 *   - **hopScale** is a sequential ramp (6 steps) for *how far from the payer* a lit entity sits: a lit
 *     node is coloured by its breadth-first hop distance (hop N → step N−1; the payer at hop 0 is ring-only and
 *     takes no fill), and a lit tally takes the hop of the entity it **reaches** (its farther endpoint), so a
 *     ring's tallies and that ring's nodes read as one colour. It is a **warm, multi-hue** ramp (deep-purple→magenta→red→orange→amber→
 *     lime-gold) with monotone-increasing lightness — the hue rotation is deliberate: it separates each step
 *     from its immediate NEIGHBOUR (not only from the surface), which a single-hue ordinal ramp could not do
 *     (finding 2: adjacent hops looked too alike). It still separates from the neutral node/tally fills it is
 *     painted over, from the status greens/teals of the payment-state triad, the violet unlimited edge, and the
 *     orange highlight. Each theme has its own steps, chosen for its surface (the dark steps are brighter, not
 *     inverted). Validated by an **adjacent-neighbour contrast** gate (`theme.test.ts`): every adjacent pair
 *     clears a normal-vision and a colour-blind ΔE minimum from the data-viz method — a stronger criterion than
 *     the old ordinal-only (monotone-lightness) check, which is what let neighbours look alike. Hops past the
 *     6th step clamp to it. (This replaces the old round-lit ramp: colour means distance-from-payer, not rounds.)
 *     **NOTE (tripwire)**: the ramp's red step sits close to {@link Palette.voidFlash} (nearest normal ΔE:
 *     light 7.8, dark 6.5) and its orange step close to {@link Palette.highlight} (nearest normal ΔE: light 9.6,
 *     dark 8.3). Fine today — voidFlash is a transient consensus flash on a *settling* route (backed by badge
 *     text + narration) and highlight is a transient hover/selection accent, not a fill — so neither competes
 *     with a resting hop fill at a glance. Revisit if either overlay ever needs to co-read with a resting hop
 *     fill.
 *   - **tallyResting** is the neutral grey a thickness-only resting tally takes (its capacity is the thickness —
 *     colour carries no magnitude here). Deliberately recessive (sub-3:1 contrast is fine — thickness is the
 *     primary channel) and a step apart from {@link Palette.node} so tally and entity read as separate channels.
 *     The render tier (sibling `tallysim-viewer-visual-render`) is the reader that switches tallies to it,
 *     dropping the old blue capacity hue; this ticket only defines the colour.
 *   - **pruned** is the fade a dropped candidate edge takes — a muted rose, deliberately *not* the neutral grey
 *     of a never-reached tally, so "explored then discarded" reads differently from "never touched".
 *   - **sleeping** (a node that never answers) and **late** (a node that answers only after a long delay) are
 *     two distinct dim marks — slate for asleep, gold for late — so the two conditions are told apart. They are
 *     markers only; they carry no "the query failed" meaning (a sleeping *target* can still be resolved by a
 *     neighbour).
 *   - **dimmed** is the recede colour for everything *outside* a selected (isolated) route — near the surface,
 *     so the isolated route stands alone.
 *   - **promised / committed / voidFlash** animate a lift's sign-and-settle phase (the consensus overlay): a
 *     teal/cyan **promised** as a record is pushed over a hop, a solid green **committed** when the whole route
 *     settles, and a crimson **voidFlash** for a brief flash as a voided lift lets its held hops go (and on a
 *     no-commit vote). The triad is chosen to separate from the other roles (grey capacity tallies, warm
 *     hopScale, violet unlimited, rose pruned) and from each other; its one colour-blind-risky pair —
 *     committed (green) vs voidFlash (red) — never co-occurs (commit XOR void) and is backed by the
 *     found-routes outcome **badge** text, so colour is never the sole channel.
 *   - **pulled / equivocator / contradiction** are the voter-model **node** accents, layered over a member's
 *     settled style: indigo **pulled** (a member that recovered by pulling the outcome from a reachable peer),
 *     magenta **equivocator** (a signer that emitted both faces), purple **contradiction** (a member whose
 *     outcome disagreed with a peer's). Each sits in a hue family no *node* uses elsewhere, and — like the
 *     consensus triad — each is backed by the side panel's per-member text, so colour is never the sole channel
 *     even where two of them co-occur. (Off-route *referee* voters have no node; they are counted in the panel,
 *     not drawn — a trace-format gap, see the design doc.)
 *   - **Role rings and vote badges** (the visual-channels work). An entity can carry a role **ring** and zero or
 *     more vote **badges**, drawn by the render tier as marks over the hop fill (so colour is never the sole
 *     channel — each ring/badge is also a legend row + inspector/narration wording). The ring/badge colours are
 *     **reused** from the entries above, each resolved by the `entity-ring` / `entity-badge` legend variant
 *     (`core/legend.ts`), so the render tier and the legend panel pick the same colour:
 *       · ring `payer` / `recipient` / `voter` → {@link Palette.roleRing} (one dark ink; the three are told apart
 *         by the render tier's ring **shape** and the legend label, not by colour);
 *       · ring `fault` (an equivocating "bad actor") → {@link Palette.voidFlash} (ux says *red*; crimson is the
 *         closer read than the magenta equivocator accent);
 *       · ring `offline` → {@link Palette.sleeping}; ring `slow` → {@link Palette.late} (these two conditions move
 *         from a node recolour to a ring in the render tier — the colours are unchanged);
 *       · badge `C` (voted commit) → {@link Palette.committed}; `V` (voted void) → {@link Palette.voidFlash};
 *         `!` (signed both faces) → {@link Palette.equivocator}; `↓` (recovered by pull) → {@link Palette.pulled}.
 *     No colour is new for these channels except {@link Palette.roleRing}; the rest are the reuses above.
 *
 * Persistence: the chosen theme is stored in `localStorage` and defaults to the OS `prefers-color-scheme`.
 */

/** The named themes. */
export type ThemeName = 'light' | 'dark'

/** Every colour role the viewer renders with. Positions are theme-independent, so only colours live here. */
export interface Palette {
	/** The theme this palette is for. */
	name: ThemeName
	/** The graph canvas / chart surface. */
	surface: string
	/** The page plane behind the surface (panels, bars). */
	pagePlane: string
	/** Primary text ink. */
	textPrimary: string
	/** Secondary text ink (labels, muted captions). */
	textSecondary: string
	/** Hairline borders between panels. */
	border: string
	/** Node fill — recessive neutral. */
	node: string
	/** Node label ink. */
	nodeLabel: string
	/** The distinct style for an edge with an unlimited (`Infinity`) capacity in either direction. */
	edgeUnlimited: string
	/** The neutral grey a thickness-only resting tally takes (capacity is the thickness; colour is recessive). */
	tallyResting: string
	/** The dark ink a role ring (payer / recipient / voter) is drawn in; the render tier tells the three apart by shape. */
	roleRing: string
	/** Hover / search-selection accent, applied to nodes and edges alike. */
	highlight: string
	/** The replay's "route found" mark (status good green). */
	found: string
	/**
	 * The hop ramp: a sequential, warm, multi-hue scale (6 steps) a lit entity is coloured by its hop distance
	 * from the payer (hop N → step N−1, so hop 1 → step 0 … hop ≥ 6 → the last step; the payer at hop 0 is
	 * ring-only, no fill). Monotone-increasing lightness AND a rotating
	 * hue, so it separates from the neutral node/tally fills and the status triad AND so each step is clearly
	 * distinct from its immediate neighbour. Validated by the adjacent-neighbour ΔE gate in `theme.test.ts`
	 * (every adjacent pair clears a normal-vision and a colour-blind minimum), not the old ordinal-only check.
	 */
	hopScale: readonly string[]
	/** The fade a pruned (dropped) candidate edge takes — distinct from a never-reached (neutral-grey) tally. */
	pruned: string
	/** A node made to sleep (never answers): a distinct dim mark, told apart from {@link Palette.late}. */
	sleeping: string
	/** A node made late (answers only after a long delay): a distinct dim mark, told apart from `sleeping`. */
	late: string
	/** The recede colour for items outside a selected (isolated) route, so the route stands alone. */
	dimmed: string
	/** A hop with a promise in flight (a record pushed over it, not yet settled): teal/cyan, distinct from the indigo pulled accent. */
	promised: string
	/** A hop (and node) of a committed lift — the whole route reads solid: a success green, its own step. */
	committed: string
	/** The brief flash a voided lift's held hops take as they clear, and a no-commit vote's node: a crimson red. */
	voidFlash: string
	/**
	 * A route member that recovered via a **pull** (the push could not reach it, so it fetched the outcome from a
	 * reachable peer): an indigo-blue accent, layered over its settled node. Distinct from the teal promise and
	 * the green commit; it marks nodes, not tallies.
	 */
	pulled: string
	/** A member caught **equivocating** (signed both faces): a vivid magenta node accent, distinct from the muted-rose pruned fade. */
	equivocator: string
	/** A member that detected a **contradiction** (its outcome disagreed with a peer's): a purple node accent. */
	contradiction: string
	/**
	 * The sweep charts' categorical series colours — one per plotted line. The data-viz reference's eight-hue
	 * categorical set in its validated order (the ordering is the colour-blind-safety mechanism, not cosmetic);
	 * each theme has its own steps for its surface. More than eight series cycle the set (a dev tool; a line
	 * chart uses the adjacent-pair gate, which all eight clear).
	 */
	seriesScale: readonly string[]
}

/** Light theme — validated against the `#ffffff` surface. */
export const lightPalette: Palette = {
	name: 'light',
	surface: '#ffffff',
	pagePlane: '#f9f9f9',
	textPrimary: '#191919',
	textSecondary: '#666666',
	border: 'rgba(11,11,11,0.10)',
	node: '#666666',
	nodeLabel: '#191919',
	edgeUnlimited: '#6a4ce2',
	// Recessive resting-tally grey, a step lighter than the node fill (#666666) so tally and entity read apart;
	// 2.81:1 on white — deliberately recessive, thickness is the data channel. (dataviz: ordinal/neutral; the
	// categorical chroma-floor check is N/A for a neutral.)
	tallyResting: '#9a9a9a',
	roleRing: '#191919', // = textPrimary: a near-black role-ring ink on the light surface.
	highlight: '#f47230',
	found: '#0aac23',
	// Hop ramp (deep-purple→magenta→red→orange→amber→lime-gold). A warm, multi-hue sequential ramp: monotone
	// lightness (L 0.33→0.77) PLUS a rotating hue so each step reads distinct from its NEIGHBOUR, not just from
	// white. Adjacent-neighbour ΔE (theme.test.ts, OKLab ×100): worst normal-vision pair 11.5, worst colour-blind
	// pair 7.0 — both clear the data-viz floors (normal ≥ 8, min-CVD ≥ 6). Lightest step 2.01:1 (clears 2:1).
	hopScale: ['#53006c', '#8b004f', '#bb0c00', '#c66500', '#c99400', '#b2c000'],
	pruned: '#c49ca2',
	sleeping: '#8a94a6',
	late: '#b98f36',
	dimmed: '#dddddd',
	// Consensus triad (light): cyan promise → solid green commit → crimson void flash. Committed is a touch
	// deeper than `found` (#0aac23) so the two greens are not identical where both could show.
	promised: '#0e9fb8',
	committed: '#0a8f3c',
	voidFlash: '#d81e3f',
	// Voter-model node accents (light), each in a hue family not used for a node elsewhere, and backed by the
	// side-panel text so colour is never the sole channel: indigo recovery, magenta equivocation, purple conflict.
	pulled: '#3457d5',
	equivocator: '#c81d97',
	contradiction: '#7a3bd4',
	// Categorical slots 1–8 (blue, orange, aqua, yellow, magenta, green, violet, red), light column.
	seriesScale: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
}

/** Dark theme — its own steps, validated against the `#191919` surface. */
export const darkPalette: Palette = {
	name: 'dark',
	surface: '#191919',
	pagePlane: '#0b0b0b',
	textPrimary: '#efefef',
	textSecondary: '#9c9c9c',
	border: 'rgba(255,255,255,0.10)',
	node: '#9c9c9c',
	nodeLabel: '#efefef',
	edgeUnlimited: '#9887ef',
	// Recessive resting-tally grey, a step darker than the node fill (#9c9c9c) so tally and entity read apart;
	// ~3:1 on the dark surface. (dataviz: neutral — the categorical chroma-floor check is N/A for a neutral.)
	tallyResting: '#686868',
	roleRing: '#efefef', // = textPrimary: a near-white role-ring ink on the dark surface.
	highlight: '#e76624',
	found: '#0aac23',
	// Hop ramp (violet→magenta→red→orange→amber→lime-yellow), its own brighter steps for the dark surface (not an
	// inversion). A warm, multi-hue sequential ramp: monotone lightness (L 0.48→0.93) PLUS a rotating hue so each
	// step reads distinct from its NEIGHBOUR. Adjacent-neighbour ΔE (theme.test.ts, OKLab ×100): worst normal-vision
	// pair 14.6, worst colour-blind pair 7.5 — both clear the data-viz floors (normal ≥ 8, min-CVD ≥ 6). Darkest
	// step (violet) 2.35:1 on #191919.
	hopScale: ['#771acc', '#c90084', '#f92434', '#fd8400', '#fbc400', '#d6fc00'],
	pruned: '#6e5156',
	sleeping: '#6b7585',
	late: '#b9923f',
	dimmed: '#333333',
	// Consensus triad (dark): brighter steps for the #191919 surface, its own values (not an inversion).
	promised: '#34c0d6',
	committed: '#2bb14e',
	voidFlash: '#f0506a',
	// Voter-model node accents (dark): brighter steps of the same three hues for the #191919 surface.
	pulled: '#5c7cfa',
	equivocator: '#f05cc4',
	contradiction: '#a579f0',
	// The same eight hues stepped for the dark surface (data-viz reference's dark column).
	seriesScale: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
}

/** The palette for a theme name. */
export function paletteFor(theme: ThemeName): Palette {
	return theme === 'dark' ? darkPalette : lightPalette
}

const STORAGE_KEY = 'tallysim-viewer:theme'

/** The viewer's starting theme: a stored choice if present, else the OS `prefers-color-scheme`, else light. */
export function initialTheme(): ThemeName {
	const stored = safeGetStored()
	if (stored === 'light' || stored === 'dark') {
		return stored
	}
	if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
		return 'dark'
	}
	return 'light'
}

/** Persist the chosen theme (best-effort — a disabled `localStorage` must not break the app). */
export function storeTheme(theme: ThemeName): void {
	try {
		localStorage.setItem(STORAGE_KEY, theme)
	} catch {
		// localStorage can be disabled/full; theme choice is non-essential, so ignore.
	}
}

/** Read the stored theme, swallowing a disabled/throwing `localStorage`. */
function safeGetStored(): string | null {
	try {
		return localStorage.getItem(STORAGE_KEY)
	} catch {
		return null
	}
}
