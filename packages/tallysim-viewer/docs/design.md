# TallySim Viewer design

The **TallySim Viewer** is a static, server-less browser app that *shows* a simulated Taleus tally network:
entities as nodes, tallies as edges, a payment search lighting up the graph as it spreads outward, and the
routes it finds. It is a **development tool** — a window onto what `tallysim` records — not part of the
Taleus client (`taleus-app`). It may be published to the web later, so it stays a **static build with no
server**: everything runs in the browser from files a developer loads.

What the user sees and does (modes, screens, legends, phased change list): [ux.md](ux.md).

This document is the canonical design and grows one ticket at a time. It currently covers the **core tier**
— the platform-neutral, headlessly-tested logic that loads and interprets a recorded run — the **graph tier**
(the `graphology` model, the seeded worker layout, and the `sigma` renderer), the **app shell** (the top bar —
world name + `Recorded` badge, Open/Save menus, the `One payment | Long run | Experiments` mode tabs, Help and
theme — over a five-region graph layout and a separate Experiments layout), the **replay tier** (the transport
that plays a payment search across the graph), the **sweeps view** (parameter-sweep charts), the **live-run
tier** (generate + search a network through a local simulation service), and the settled **stack decision**.

Read first: [`packages/tallysim/docs/design.md`](../../tallysim/docs/design.md) (the simulator whose output
this viewer reads — especially its *Trace & replay format* and *Discovery simulation* sections) and
[`packages/tallynet/docs/design.md`](../../tallynet/docs/design.md) (the lift protocol whose trace events the
viewer animates).

## What it reads

The viewer consumes exactly the artefacts `tallysim`'s CLI produces, so a recorded run **replays
identically** in the browser:

- a **trace** — a versioned NDJSON file (one `header` line, one `network` snapshot line, then one
  `tallynet` `TraceEvent` per line) recording one discovery run and the queries it issued;
- **sweep output** — JSON-lines (one `SimRunRecord` per line) and a CSV summary, for the connectivity-vs-metric
  charts.

It never re-implements a parser for these: it wraps `tallysim`'s `parseTrace` / `parseSimJsonLine` and reuses
the model's `Infinity ↔ null` serialisation convention.

## Core tier (`src/core/`)

Pure TypeScript modules with **no browser imports** (no `window`, `document`, canvas, sigma), each unit-tested
under jest with no DOM. Doing the logic first (TDD) keeps the rendering tickets focused on rendering.

| Module | Responsibility |
|---|---|
| `trace-index.ts` | Wrap `parseTrace`; index one trace into per-session, time-ordered event lists + global time bounds. Incremental-friendly (a builder accepts events in chunks for the live-run case). |
| `deanonymise.ts` | Map an anonymised trace nonce back to the exact tally edge (the load-bearing decoder — see below). |
| `timeline.ts` | A pure playback state machine: transport reducers + the derived "active set" (lit nodes/edges, discarded tracks, found plans) at any `currentTime`. Each lit edge records whether a query **received** over it (reached the far node) and every prune reason seen on it; `active.pruned` is the **discarded** set only (pruned && never received) — see § Search hops vs. discarded tracks. |
| `steps.ts` | The pure **five-step payment model** (`deriveSteps`): from a session's header entries + its active set at a `currentTime`, says which of the five steps (Payment, Search, Paths, Settle, Outcome) is current, each step's collapsed summary, the settle sub-phase checklist, and the outcome line. The replay tier binds a thin DOM over it (§ Replay tier). |
| `hops.ts` | Pure **hops-from-payer** maps (`deriveHops`): each entity's breadth-first distance from the payer over the undirected tally graph (payer = 0; graph-unreachable entities absent); a **tally→reach-hop** map (every tally → the hop of its *farther* endpoint, the paint colour) so a ring's tallies and that ring's nodes share a step; the recipient's **final-hop tallies** (incident to the recipient, other end at hop R−1) so the paint tier can light the peer-matched recipient from the graph; and the older tally→asker-hop map the inspector's "asked at hop" still reads. Computed from the **network**, not the event `depth` field — in a real trace `depth` is a node's own local search depth, not its hop from the payer (every first `query-received` is `depth: 1`), so hops 0/1/2 are indistinguishable by it; BFS also keeps the shorter hop for a twice-reached entity with no min/max bookkeeping. The paint tier maps the raw hop onto the ramp (hop N → step N−1; the payer at hop 0 is ring-only) and intersects with the active set to colour only what is lit now; `presentHopSteps` tells the legend which ramp steps are on screen. |
| `focus.ts` | Pure **Focus rule** (`computeFocus`): the toolbar's Focus setting (Off / Payment / Path / Neighbourhood 1–3) in, the entity ids and tally indices to hide or dim out. Payment dims the complement of the payment-touched set; Path hides everything off the selected path but keeps the path's direct tallies (any tally with an endpoint on the path); Neighbourhood BFS-keeps the selected entity out to k hops and hides the rest (a tally shown iff both endpoints kept). `inert` flags a mode with no data to act on (no payment / nothing isolated / nothing selected) so the wiring falls back to Off. No graph object — adjacency is injected as a `neighbours(id)` function. The browser wiring that turns these sets into hide/dim styling is a separate replay-tier ticket; see ux.md § Large networks item 1. |
| `inspector.ts` | Pure **pinned-panel content** (`deriveInspector`): from a selection (entity id or exact tally index) + the active set/hops/lift at a `currentTime`, returns the details-panel data — what it is, role in the payment, per-tally Balances rows, and a timed "what happened to it" list (each event run through `narration.ts`). Fields the trace does not carry (profile, live balance, pending holds) are absent optionals, never shown empty; a rejected tally with no wordable reason omits the reason rather than leak a code. A tally reads `rejected` only when it is a **discarded track**; a search hop that merely dropped a loop-back candidate gets a soft `droppedCandidateNote` instead (§ Search hops vs. discarded tracks). Reuses narration/timeline/hops/resolver; the DOM ticket renders it. |
| `legend.ts` | Pure **live legend-row set** (`deriveLegend`): from the current step, the "Colour by" setting, and a struct of channel flags derived at the head, returns the ordered legend rows on screen right now as plain data (`channel` + `variant`, no colours resolved — the panel resolves those from the palette). Hop-ramp rows while colouring by hops; promised/committed/voided rows each once their event lands in the settle steps; a rejected row that appears on the first rejection and persists; profile/balance omitted until the data carries them; structural + role + vote-badge rows as they become live. A function of *derived* state, so no core→replay import. |
| `sweep-data.ts` | Read sweep JSON-lines + CSV to a common `SweepTable` (rows + role-classified columns), then to tidy chart series (`{seriesKey, points:{x,y}[]}`) — with non-finite **and** distribution-`count:0` values read as a gap (never `0`), repeated seeds collapsed to a mean per cell, and series aligned onto a shared x-axis. See § Sweeps view. |
| `file-kind.ts` | Pure `classifyFileKind(fileName, head) → FileKind` (`trace` / `sweep-jsonl` / `sweep-csv` / `setup` / `network` / `state` / `unknown`): from a **head** sample of a dropped file, decides what it is — content-first (the first record's `kind` marker or its shape), extension only as a tiebreak. The page-level drop path routes by it; see § App shell. |

### The de-anonymiser insight

Trace events carry an anonymised `nonce`, **not** a link/edge id. In `tallynet` a nonce is
`makeNonce(sessionCode, linkId)` — the protocol hides a peer's link from relays by design, because only the
link's owner holds the `linkId`. A relay therefore cannot tell which tally a nonce refers to.

The **viewer is not a relay** — it holds the whole network. So it can invert the hash it could never invert
on the wire: for a given `sessionCode` it recomputes `makeNonce(sessionCode, linkIdForTally(i))` for **every**
tally `i` and builds the reverse map `nonce → tally index`. Both ends of a tally derive the same nonce from
the same function, so the mapping is exact. Then:

- every nonce-bearing event (`query-sent`, `query-received`, `candidate-pruned`, `plan-returned`,
  `late-answer-folded`) resolves to an exact **edge**;
- a found plan's `path` (a list of link nonces) resolves to an exact **edge sequence**, which — walked from
  the known originator (`query.from`) across each tally's two endpoints — yields the exact **node path** the
  lift would take.

The reverse map is built lazily per session and cached (sessions are few). An unresolvable nonce or a
non-contiguous walk is surfaced as an explicit sentinel (`undefined`), never silently dropped — for a
well-formed trace of a network the viewer holds, either would signal a bug.

### Playback model

`timeline.ts` is a **pure reducer** the replay UI binds to; it owns no clock (the UI ticket drives time). The
transport state is `{currentTime, playing, speed}`; the **active set** at a `currentTime` is *recomputed* from
every event with `time ≤ currentTime`. Recompute-from-scratch is correct whether the UI scrubs forward or
backward — the property that makes backward seeking trivially right. Nodes and edges accumulate (the explored
subgraph grows with time); each keeps the furthest round/depth seen, and an edge also records its last event
kind. A `late-answer-folded` event re-touches an already-lit edge at a later round in place — not dropped, not
duplicated. The model emits only plain data (node ids, edge = tally index, rounds, prune reasons); all colour
and rendering belong to the graph tier.

## Graph tier (`src/graph/`)

The bridge from a loaded `tallysim` `Network` to an interactive WebGL view, split so the DOM-free modules stay
unit-tested and only the renderer and the mark overlay need a browser:

| Module | Responsibility |
|---|---|
| `model.ts` | Build a `graphology` `MultiDirectedGraph` from a `Network` (headless, jest-tested). |
| `layout.ts` + `layout-worker.ts` | Seed deterministic positions, then relax with ForceAtlas2 in a Web Worker; expose a "settled" signal. |
| `render.ts` | The `sigma` 4 renderer: reducers for styling, hover tooltips, node search, WebGL-missing fallback (browser-only, not jest-tested). |
| `marks.ts` | The DOM role-ring / vote-badge overlay drawn over sigma's nodes — the marks a reducer cannot produce (browser-only, build-gated, not jest-tested). |
| `mark-style.ts` | The pure (no `sigma`, no `document`) single source of truth for how each role **ring** and vote **badge** draws: `RING_SPECS` / `BADGE_FIELDS`. Both `marks.ts` (render tier) and `replay/legend-swatch.ts` (legend tier) read it, so a drawn mark and its legend swatch can never disagree. |

### Graph model

One **node per entity**, one **directed edge per tally**. The key conventions are the load-bearing contract
the later replay ticket relies on, so they live in exactly one place (`model.ts`):

- **Node key** = `entityName(id)` — the entity id as a string (`"0"`, `"1"`, …), the same bijection trace
  events use. The search box therefore looks a node up by the id the user types, with no extra mapping.
- **Edge key** = `linkIdForTally(i)` = `"T{i}"` — the *same* id the tally's discovery link carries, so a
  decoded tally index maps straight to a sigma edge key (no side table).
- **Orientation** is graphology-directed **stock → foil** (`source = entityName(stock)`,
  `target = entityName(foil)`). The renderer draws the arrowhead at the target, so an arrow always points from
  the stock holder to the foil holder — a fixed, readable encoding of a tally's orientation.
- Each edge carries **both directed capacities** (`capStockToFoil`, `capFoilToStock`) verbatim from
  `tallysim`'s capacity model — never re-derived here. A direction may be `0` (a valid state: a balance at a
  credit bound) or `Infinity` (an unlimited limit). Multi-edges (two tallies between one pair) and self-loops
  are permitted; the renderer curves parallels apart so they stay separable.

### Edge-capacity encoding

The renderer, not the model, maps those capacities (and each entity's degree) to pixels — all of it in a sigma
reducer reading a mutable `palette` closure var and ranges (edge total-swing, node degree) computed **once** at
setup, so a theme switch repaints without recomputing anything structural:

- **Finite edge** → its **total swing** `capStockToFoil + capFoilToStock` is log-normalised across the finite
  edges and drives **thickness only** (1…5), drawn in a neutral `tallyResting` grey. Capacity carries **no hue**
  — colour is reserved for the replay tier's payment state.
- **Unlimited edge** (either direction `Infinity`) → a **distinct hue** (`palette.edgeUnlimited`) and a
  **fixed, moderate thickness that is strictly below the finite maximum**. This is the headline requirement: an
  `Infinity` tally must never masquerade as a merely-large finite one, so its thickness deliberately does not
  sit at the top of the finite scale.
- **Node size** → each entity is sized by its **degree** (its tally count), log-normalised across the graph over
  a small px span kept deliberately **below** the overlay/lit node sizes, so an active (hovered / picked /
  settled / isolated) node always reads bigger than even the busiest resting hub. Hubs draw larger, leaves
  smaller — a structural channel the now-colour-free tallies leave free.
- **Orientation arrowhead**: every edge draws `head: 'arrow'` at the target (the foil) — the stock → foil
  direction is always visible.
- **Zero is not missing**: a direction with `0` capacity is still a present edge (drawn with its arrowhead).
  Absence of a tally is the only thing that removes an edge.
- **Hover / search** ride sigma's built-in per-item **state** (`isHovered` / `isHighlighted`), not attributes:
  a lit edge/node switches to `palette.highlight`, thickens, and rises in the depth order. The replay ticket's
  "lit route" will use *custom* state (`customNodeState` / `customEdgeState`), which composes with this because
  the two never touch the same flags.

### Role rings and vote badges (the DOM mark overlay)

The replay tier marks some entities with a **role ring** (who pays, who receives, who votes, who is offline or
slow, who faulted) and **vote badges** (`C` committed, `V` voided, `!` equivocated, `↓` pull-recovered). sigma 4's
default node program draws a **filled dot** — it has no stroke, dash, or glyph — so a ring or a letter **cannot
be produced by recolouring a node in a reducer**. `marks.ts` draws them instead, and `paint.ts` feeds it the
marks as plain names (one `ring`, zero-or-more `badges` per node); the render tier only maps a name → a palette
colour → a mark, so it still owns none of the replay's meaning.

- **Mechanism — a DOM overlay, chosen over the alternatives.** Three options can add a stroke/glyph sigma won't:
  a **DOM/HTML overlay**, a **custom WebGL node program**, or a **dependency** (`@sigma/node-border`-style). No
  `@sigma/*` border package is installed (sigma `4.0.6` alone), and a custom shader program is the heaviest
  option for a dev tool. The overlay wins: no new dependency, no shader work, and only the handful of nodes a
  payment actually marks ever get an element, which bounds the cost. `marks.ts` appends one
  `<div class="tsv-mark-layer">` over the graph container and reconciles one `.tsv-mark` div per marked node.
- **How a mark lands on its node (the sigma 4 facts).** `sigma.getNodeDisplayData(key)` returns the node's
  **post-reducer** display data — `x`/`y` in **framed-graph** coords plus its current `size` (so the mark tracks
  any overlay / picked / hover / consensus size boost for free). `sigma.framedGraphToViewport(displayData)`
  converts those to viewport pixels — the **same** call sigma's own label-placement loop uses, which is what
  makes a mark sit exactly where sigma drew the node (plain `graphToViewport` would **not**, as the cached coords
  are framed). `sigma.scaleSize(displayData.size)` is the node's on-screen pixel radius (tracks zoom); the ring
  diameter is `2 * (radius + 3px)`, centred by CSS `translate(-50%, -50%)`. A reposition runs on every
  `sigma.on('afterRender', …)` (camera move / zoom / `refresh()`), so the layer follows the graph.
- **Dense gating, in lock-step with labels.** A mark is hidden when its node's `scaleSize(size)` falls below
  `sigma.getSetting('labelRenderedSizeThreshold')` (default 6) — the *exact* per-node test sigma uses to decide
  whether a label renders — so marks appear and degrade together with labels (zoom out until labels vanish and
  the marks vanish too). Off-viewport marks are culled (viewport `{x,y}` vs `getDimensions()` ± a margin), so a
  zoomed-in view does not keep off-screen elements positioned.
- **offline / slow are rings now, not fills.** The old sleeping/late node *recolour* fills are gone; `paint.ts`
  emits them as `offline` / `slow` **rings**, which `marks.ts` draws (solid, in `sleeping` / `late`). The three
  `roleRing` rings (payer / recipient / voter) share one ink and are told apart by **shape** — solid / double /
  dashed — not colour (`double` needs ≥3px, which the thick width gives). Every ring is outline-only, which is
  also what gives `offline` its hollow centre.
- **Re-theme and teardown.** `setPalette` re-resolves every live mark's ring border and badge-chip colours from
  the new palette and restyles in place — no reposition, since geometry is theme-independent — so a theme toggle
  repaints the marks with no layout jump. `destroy()` sets a `destroyed` flag (guarding any stray `afterRender`
  that fires between teardown and `sigma.kill()`) and removes the layer div; `render.ts` calls it **before**
  `sigma.kill()` (which then drops the `afterRender` listener). The graph container persists across loads
  (`shell.ts` only clears its children), so removing the one layer div is what keeps marks from leaking.
- **The outline-only compose caveat (the one honest divergence).** The intended compose order is fill → hop/state
  overlay → role ring/badge → hover/selection accent, accent on top. The canvas fill composition in `nodeStyle`
  (fill → overlay → accent) is unchanged. The DOM ring is physically *above* the whole canvas — including the
  hover/selection accent — but it is **outline-only** (transparent centre), so it never masks the accent: the
  node's highlight fill and boosted size show straight through the ring, and the ring grows with that boosted
  size. So the accent still reads on top; the ring only frames it. This is the single place the DOM mechanism
  diverges from a literal pure-canvas layering, and it is acceptable.

### Camera controls

The camera chrome is **split across two tiers**: `render.ts` exposes the camera operations as {@link GraphView}
methods (it no longer owns any on-screen chrome), and `shell.ts` owns the **top-left view toolbar**, the page-wide
keyboard shortcuts, and the one-time gesture strip. The split is deliberate — the toolbar's Find box is wired to
the shell's search, Focus/Filter/Lens are shell-level phase-3 stubs, and a shell-owned toolbar survives
`teardown()` (which does `graph.textContent = ''`, wiping anything parented to the graph container).

- **Camera ops on `GraphView`** (built against sigma's `Camera` — `x`, `y`, `angle`, `ratio`, `animate()`,
  `zoomIn()`/`zoomOut()`, `reset()`): `zoomIn`/`zoomOut`, `fit`, `reset`, `rotate(delta)`, `pan(dx, dy)`, and
  `fitToNodes(keys)`. The insight that avoids manual bounding-box math for the whole-graph fit: sigma auto-scales
  the node extent to fit the normalized frame `{x: 0.5, y: 0.5, ratio: 1}` (`DEFAULT_CAMERA_STATE`), so that state
  *is* "whole graph, fitted" — **Fit** is `camera.animate({x: 0.5, y: 0.5, ratio: 1})` (keeps the current rotation),
  **Reset** is `camera.reset()` (that state plus `angle: 0`, the camera's state right after mount). A rotated
  non-square graph can have its corners clipped by Fit's axis-aligned re-frame — an accepted dev-tool trade-off.
  When the bottom-left legend panel is showing, Fit and Fit to payment nudge that frame (`graph/legend-fit.ts`):
  the smallest slide right/up or gentle zoom-out that keeps every framed node out from under the legend, checked
  against the nodes' projected positions — a layout that leaves the corner empty is not moved at all.
- **Fit to payment.** `fitToNodes(keys)` animates to the axis-aligned bounding box of the given nodes' display
  positions (centre + a padded span as the `ratio`, floored by a minimum span so a one-node frame does not
  over-zoom). The ratio↔normalised-span mapping is approximate — a "frame the touched part" for a dev tool, not a
  pixel-perfect fit. *Which* nodes is the replay controller's job (`controls.ts`'s `touchedNodeKeys`): the isolated
  route if one is selected, else the union of the active search-reached entities, the settlement route members and
  the payer/recipient — the **active set** (what the payment reached by now), deliberately *not* the static
  whole-component reachable set, which on a well-connected graph is the entire network. The shell's `fitToPayment`
  calls `ReplayControls.fitToPayment()`, which returns `false` when there is nothing to frame (no trace, or an empty
  active set) so the shell falls back to a whole-network `fit()` — never an empty frame. It also **runs
  automatically** when a search ends (the head first reaches the first plan-found time, latched once per selection,
  reset on a payment change) and when a path is selected (`toggleLiftIsolate` turning isolate on).
- **Top-left toolbar** (`shell.ts`): `[+] [-] [Fit] [Fit to payment] [Rotate L] [Rotate R] [Reset] | Find |
  [Focus ▾] [Filter ▾] [Lens]`, in a `#tsv-toolbar-host` that is a sibling of the graph cell (`grid-area: graph`,
  pointer-events through) so it survives teardown, mirroring `#tsv-legend-host`. **Focus** is a live control — a
  native `<select>` (`Off / Payment / Path / Neighbourhood 1–3 hops`, the hops an `<optgroup>`) whose change calls
  `ReplayControls.setFocus`; it preselects **Payment** when a loaded payment has more than 300 entities (else Off),
  and each inert option's `title` says what enables it (per the disabled-control house rule). Filter/Lens are still
  disabled phase-3 stubs (each with a "Large networks (phase 3)." title). The Find box moved here from the task
  panel; its miss note sits inline under the input.
- **Page-wide keyboard shortcuts** (`shell.ts`, one `keydown` listener on `window`, added once at mount): `+`/`=`
  zoom in, `-`/`_` zoom out, `F` fit, `P` fit-to-payment, arrow keys pan (step scaled by the camera's current
  `ratio`), `[`/`]` rotate, `0` reset, `/` focus Find, `Esc` clear selection (+ the pinned inspector), `Space`
  play/pause, `.`/`,` step forward/back, `?` toggle Help. A **text-field guard** (`document.activeElement` is an
  `input`/`textarea`/`select`/`contentEditable`) makes the keys inert while the Find box or any field is focused, so
  typing never pans/zooms/steps. This replaces the old container-scoped listener — the keys now work anywhere on the
  page, not only while the graph canvas has focus. Reset (not Fit) takes `0` because it is the more complete action
  — Fit stays reachable via its button/`F` for "re-frame without un-rotating".
- **One-time gesture strip.** A dismissible full-width strip across the top of the graph names the mouse gestures
  ("Drag to move. Scroll to zoom. Click anything to inspect it. Press ? for all controls."), persisted dismissed via
  the `tallysim-viewer:camera-hint-dismissed` `localStorage` key (same try/catch pattern as `theme.ts`'s
  `storeTheme`). While shown it drops the toolbar below it (`.tsv-has-strip`); dismissing removes the strip and
  restores the toolbar to the top. It replaces the old bottom-right gesture hint, leaving the bottom-left corner to
  the legend.
- **Cleanup gotcha.** The renderer no longer owns a container `keydown` listener (and the graph container is no
  longer made focusable with `tabIndex`), so there is nothing container-scoped to tear down on a reload. The
  page-wide listener lives in the shell and is added **once** at mount (there is no shell teardown today); it must
  not be added per load, or the keys would double-fire.

### Level of detail (automatic)

The renderer draws **automatically at a detail suited to the zoom** so a payment on 2,000 entities reads like one
on 30 (ux.md § Large networks item 4). The genuine *decisions* are the pure, jest-tested `core/lod.ts` (a sibling
of `core/focus.ts` / `core/filter.ts`); only the raw sigma thresholds live in `render.ts`.

- **Bands.** `detailBand(cameraRatio, { near, mid })` maps sigma's camera `ratio` (1 at the whole-graph fit,
  *shrinking* as you zoom in) to `far` / `mid` / `near`. The one tunable place is `render.ts`'s `DETAIL_THRESHOLDS`.
  `render.ts` tracks the band in a `currentBand` closure var seeded from the post-mount ratio and updated on the
  camera's `updated` event; it only acts when the band **changes** — stepping `labelRenderedSizeThreshold` and
  calling `sigma.refresh()` (a plain camera move re-renders but does **not** re-run the reducers, so an
  arrowhead/thickness change needs the refresh). Within a band, zoom just pans/scales — no refresh, no thrash. One
  clear threshold per boundary; hysteresis is deferred until flicker is actually observed.
- **Labels.** An **important** node keeps its label at any zoom; the rest fall back to sigma's size/zoom gate. The
  node reducer forces `labelVisibility: 'visible'` when `isImportantNode(entityId(key), overlay.important)` (else
  `'auto'`); a hovered/searched node is already forced by the existing `lit` path. The `important` entity-id sets
  (payer, recipient, on the isolated path, participant voters, the pinned entity) are built **once per overlay** by
  `paint.ts`'s `buildOverlay` and ride on `ReplayOverlay.important`; `render.ts` adds the hovered node. The band
  also steps the global `labelRenderedSizeThreshold` (near → more labels, `mid` → sigma's default, `far` → a
  practically infinite gate, so only the force-visible important labels survive) — which realises "all labels once
  zoomed in enough that they fit".
- **Arrowheads + thickness + untouched hairlines.** Below `near` the edge reducer sets `head: undefined` (no
  arrowhead) and thins every **untouched** resting tally to one hairline (`HAIRLINE_SIZE`) in a low-alpha neutral
  (`withAlpha(tallyResting, HAIRLINE_ALPHA)`) — collapsing the finite-thickness spread — so the payment's touched
  tallies, which keep their colour and width, read at any zoom. "Touched" is an explicit `OverlayEdgeStyle.touched`
  flag `paint.ts` sets at every payment-keying site (searched / pruned / promised / committed / isolate); the
  Focus/Filter folds preserve it. At `near`, `head: 'arrow'` and the log-normalised `edgeBaseVisual` thickness are
  restored. **Untouched-alpha source (documented, single):** a resting untouched tally recedes via
  `withAlpha(tallyResting, …)`; a tally a Focus/Filter fold already **dimmed** (`color === palette.dimmed`) keeps
  that recessive dim colour and is only *thinned* (at the hairline band, now also faded — `withAlpha(dimmed, …)`),
  so a dimmed untouched tally stays faintly visible (never double-applied into invisibility) and the network's
  shape still reads.
- **Translucent crowd at every band.** Beyond the zoomed-out hairline, both reducers recede the **resting and
  dimmed** crowd to `withAlpha(…, RECESSIVE_ALPHA)` (≈ 0.4) at the `near` band too — but **only while a payment
  overlay is active** (a loaded trace; `overlay !== undefined`). With no trace the crowd stays fully opaque, as
  before. This makes the coloured route read *through* a dense network at any zoom, not only when zoomed out. Nodes
  recede at every band (there is no node hairline); edges recede at `near` and collapse to the faded hairline below
  it. A node's role ring/badge is drawn **opaque** over the receded dot by `marks.ts`, so an important entity stays
  clearly marked even as its fill recedes. Hovered/selected/picked items and anything the payment touched are exempt.
- **Role rings (marks).** `marks.ts` gates a ring on `labelRenderedSizeThreshold` in lock-step with labels, **except**
  an important node — whose ring (payer / recipient / voter) persists at any zoom, so a payer's ring is never lost
  in a zoomed-out crowd. It reads the same `overlay.important` set and calls `isImportantNode`. Off-viewport culling
  still applies to every mark; `offline`/`slow` rings (whole conditioned sets, not important) still degrade with
  labels.
- **Message dots (dormant).** `dotsAsColourOnly(count, cap = 200)` is the policy for ux.md's "above 200 simultaneous
  messages, draw the tally colour change only". There is **no per-message dot animation yet** (the payment unfolds
  through timed tally colour changes; live per-message stepping is phase 5), so the function is wired + tested but has no caller; a `NOTE:` in
  `paint.ts` marks the future dot-draw site. The rule activates with phase-5 live stepping.

### Lens (magnifying loupe)

A graphical **magnifying loupe** lets the viewer hold a local-zoom region over a dense patch of the drawn network.
The whole distortion lives **inside** the lens radius `R`: an inner **core** disc is a genuine, uniform
`magnification`× zoom, and a **transition ring** out to `R` compresses to pay for the core's magnification, reaching
the boundary with both the same position (`R ↦ R`) and the same slope (1) as the untouched outside — so a tally
crossing the boundary stays an unbroken line, and nothing at or beyond `R` moves (there is **no external rim band**).
The profile is a uniform core on `[0, a]` + a **Gregory–Delbourgo monotone rational cubic** transition on `[a, R]`
(C1 at both joins, invertible by bisection); `CORE_FRACTION` fixes the core's share of the output radius (0.6 — the
one knob for how hard the ring compresses). The radial maths is **pure and jest-tested** (`graph/lens.ts`,
`lensTransform` / `lensInverse`); it changes **displayed positions only**, never the layout or the model.

This **replaced** an earlier boundary-pinned **Sarkar–Brown fisheye** with an external compression band. The reason:
Sarkar–Brown pins the boundary and spreads the inside toward that fixed rim, so the net magnification across the disc
is ~zero (the centre spreads but past a small inner radius everything compresses) and cranking `magnification` makes
it worse — it "does not magnify in a meaningful way". A plain cubic-Hermite transition does not work either (it folds
over — dips below zero — for `magnification > ~4`, for any core fraction); the rational cubic has no forced polynomial
oscillation and stays monotone with margin across the whole range. Do not restore either; see `graph/lens.ts`.

- **Display-only, in the node reducer.** The lens is applied in `render.ts`'s node reducer: after the resting +
  overlay + hover style is computed, `applyLens` overwrites the node's display `x`/`y`. **The reducer works in
  sigma's graph space** — at reducer time `data.x`/`data.y` are the raw layout coords, and sigma normalises
  whatever the reducer returns — so the apply path is **graph → viewport (`graphToViewport`) → `lensTransform`
  (in viewport px) → viewport → graph (`viewportToGraph`) → returned as the node's display `x`/`y`**. Writing
  graph coords (never framed) is what makes sigma redraw the node exactly at the lensed viewport position. A
  hidden node is not lensed; `lensTransform` is identity at and beyond `radius`, so a node outside the region keeps
  its layout position for free.
- **Hit-testing — decision taken.** No hand-inversion. sigma's WebGL **pick framebuffer** is rebuilt from the
  reduced (lensed) node coords on every render, so a click/hover lands on the **drawn (enlarged) entity** under
  the cursor with no `lensInverse` in the render path (`lensInverse` is unused in the renderer — it exists in
  `lens.ts` for any future caller that must map a display point back to a layout point). The `partialGraph`
  refresh deliberately does **not** pass `skipIndexation`, because the moved x/y require the pick index and label
  grid to rebuild.
- **Edges and marks ride for free.** Edges are not transformed: the edge shader reads endpoint positions from the
  node data texture by node index at draw time, and a node-only partial refresh updates those positions — so
  edges follow the lensed endpoints on the GPU with no edge reducer. Marks (`marks.ts`) read
  `getNodeDisplayData`, which returns the normalised (lensed) framed coords, and reposition on `afterRender`
  (a `refresh()` emits one) — so rings/badges ride the lensed positions unchanged. Neither file needs a lens code
  path.
- **Perf — reducer work is near-lens-only.** `setLens` scans all nodes once (a `graphToViewport` + distance test)
  to find the near-lens set, then re-runs the reducer only over that set (∪ the nodes that just left it) via
  `partialGraph`. The reducer work is bounded by the near-lens set; per-frame cost is still O(N) (this scan, plus
  sigma's `processNodes` rebuilding the full node-position texture each refresh) — fine at the dev tool's scale.
  The tunable clamps live in `render.ts` (`LENS_RADIUS_*` / `LENS_MAGNIFICATION_*` — magnification is **1.5–8** —
  exported for the gesture layer's wheel handlers).
- **Normalisation frozen while active.** `computeNodeExtent` reads the post-reducer (lensed) coords, so under the
  default auto-rescale the lensed positions would feed back into the auto-extent and shift the whole graph.
  `setLens` pins the bbox (`setCustomBBox(rawNodeExtent(graph))`) on activation and restores it
  (`setCustomBBox(null)`) on clear — freezing the auto-fit for the duration of a gesture, which removes the
  feedback and keeps the `graphToViewport`/`viewportToGraph` round-trip exact (no activate-time jump, no drift).
  The freeze reads the graph's raw `x`/`y` node attributes (`rawNodeExtent`), **not** `sigma.getBBox()`, because
  the latter can return positions still mid-relaxation (the layout worker is running) or already lens-displaced —
  either would freeze a wrong extent on first activation. A lens engaged *while* the layout is still settling is
  still frozen against the transient extent, so `GraphView.resyncLensFraming()` (called from the shell's
  `layout.onSettled` callback) re-freezes from the settled positions once the worker stops.
- **Camera coupling.** The lens params are viewport px against the **current camera**, so a caller that moves the
  camera while the lens is active must re-call `setLens` with fresh params (the gesture layer's `mousemove`/`wheel`
  path does this naturally; a *pure* camera move needs an explicit re-call).
- **2D only.** This is the 2D sigma view's lens; a lens for the future 3D view is left to
  `feat-tallysim-viewer-3d` — nothing 3D is built here.

The Shift-hold gesture, toolbar toggle, the **wheel-magnifies / `Alt`+wheel-resizes** controls (both settings
remembered for the session), and the on-screen ring are the **gesture layer** (a separate piece); this tier exposes
only `GraphView.setLens(params | undefined)`.

### "Arranging network…" indicator

While a freshly-loaded network settles into its layout, the shell shows a small, non-blocking **"Arranging
network…"** overlay over the graph (ux.md § Large networks item 4). It is a `#tsv-arranging` element in the `graph`
grid cell (a sibling of the renderer host, like `#tsv-legend-host` — so `teardown()`'s `graph.textContent = ''`
never removes it), shown the moment `renderNetwork` starts the layout and hidden on `runLayout`'s `onSettled`.
`layout.ts` **guarantees** `onSettled` fires — immediately for an edgeless graph, else at its capped time budget —
so the indicator can never strand on "Arranging…" forever; `teardown()` also clears it at the head of every load so
two loads never stack it. The graph stays interactive underneath (ForceAtlas2 runs in a worker); a trivially- or
instantly-settled graph may only flash it, which is fine. Its colours follow the theme via the chrome CSS vars.

### Worker layout + seeding

ForceAtlas2 is a physics relaxation whose final shape depends on where nodes **start**, and it is O(n log n)
per iteration — too heavy for the main thread at thousands of nodes. So:

- **Seeded start.** Initial positions are a pure function of the node set and the network's `meta.seed`:
  `seedPositions` lays nodes on a jittered phyllotaxis spiral driven by a deterministic `mulberry32` PRNG keyed
  off that seed. The same network therefore always relaxes from the same start to (modulo worker float drift)
  the same layout — the property that lets a replay of the *same* network line up frame-to-frame.
- **Off the main thread.** `layout-worker.ts` runs ForceAtlas2 in a `graphology-layout-forceatlas2` Web Worker
  that streams positions back onto the shared graph; sigma, bound to the same graph, re-renders as they arrive
  (it listens to graphology's attribute-update events). Pan/zoom stay responsive while the cloud settles.
- **The "settled" signal.** `runLayout` iterates for a size-scaled, capped wall-clock budget, then stops and
  fires `onSettled` — the stable-layout signal the replay ticket waits on before animating. An **edgeless graph
  settles immediately** (no forces to relax, so the worker never starts) and thus can never hang.

## App shell (`src/app/`)

`shell.ts`'s `mountShell` builds the **top bar**, a fixed **five-region graph layout**, and a separate
**Experiments layout**, and owns the one data path this tier needs: **load a network → draw it → search it**.

- **Top bar.** Left to right: the **world name** (the loaded network's `meta.generator` in phase 1; "TallySim
  Viewer" before a load) and a **`Recorded`** badge shown whenever a trace with ≥1 session is loaded; an
  **Open ▾** menu (**Samples** — the four bundled traces; **Recent** — an empty submenu held for a later
  ticket; and Choose file(s)…); a **Save ▾** menu (Setup / State disabled with "Phase 4.";
  Network / Output, below); the **mode tabs**; a **Help (?)** button; the theme toggle. The menus are built by a
  small `createMenu` helper whose items are rebuilt on each open (so Save enablement is always live); a single
  `document`-level click listener, added **once at mount**, closes any open menu on an outside click.
- **Mode tabs** (`One payment | Long run | Experiments`) replace the old `Graph | Sweep` toggle. **One payment**
  (default) shows the graph + replay view; **Experiments** shows the sweep view (re-fitting the chart on show —
  uPlot measures 0×0 while hidden); **Long run** is a disabled, inert tab (hint "Needs a world with trading
  (phase 6)."), never activated by click or keyboard.
- **Five-region graph layout** (graph modes only): a CSS grid of a **task panel** (left, 300px), the **graph**
  (centre), a collapsible **inspector** (right, 320px; its collapsed state is remembered in `localStorage`, same
  pattern as `theme.ts`), and a full-width **bottom bar** under the three. The **bottom bar** holds the replay
  **transport**: the plain-English narration line for the current head event, the `[|<] [<] [Play] [>] [>|]`
  controls (step by message, jump by phase) + a speed select, a **phase-segmented timeline** (search | promise |
  vote | settle), and the collapsible event log — all built by `replay/controls.ts`. In phase 1 the task panel
  houses the network summary and the **five-step payment walkthrough** (the controller drives
  both the task-panel steps and the bottom bar off one clock). The **inspector** shows `core/inspector.ts`'s derived
  content for the pinned entity or tally — what it is, its role in the payment, per-tally Balances rows, and a timed
  "what happened to it" list — re-derived each frame at the head so a scrub updates it live (future events never
  appear); nothing pinned shows a neutral empty state. It is driven by the replay controller's **selection bus** (see
  § Replay tier). (The Find-entity box, a transitional tenant of this panel, now lives in the top-left view
  toolbar — see § Camera controls.) **Experiments** keeps its own two-region layout (sweep pickers +
  chart).
- **Legend panel** (over the graph, bottom-left): a small panel `replay/controls.ts` drives off the same clock,
  listing **only the encodings currently on screen** — the rows `core/legend.ts`'s `deriveLegend` returns for the
  current step + head, re-derived each frame, so they come and go as the payment moves from search to settlement
  (a cheap signature skips the rebuild on a frame that changes nothing). Each row's colour is resolved from the
  active palette by its channel + variant (a theme switch repaints the swatches with no layout recompute). The
  header carries a **Colour by** chooser (Hops from payer / Payment state — profile/balance omitted while a
  phase-1 trace carries neither) that also drives the graph's entity fill, and a collapse toggle whose state is
  remembered in `localStorage` (default open). The panel is a **sibling of the graph** (a child of `graphLayout`
  in the `graph` grid cell), never a child of the renderer host, so `teardown()`'s `graph.textContent = ''` cannot
  wipe it. It owns the bottom-left corner outright — the camera chrome now sits at the top of the graph (the view
  toolbar and the one-time gesture strip; see § Camera controls), not in this corner.
- **Empty↔loaded chrome (`showView`).** Before a world is loaded the shell is in the **empty** state: the graph
  layout collapses to a single column (a `tsv-empty` class hides the task panel, inspector and bottom bar), the
  top bar hides the Save menu (nothing to save yet) but keeps Open / mode tabs / Help / theme — the **Experiments**
  tab draws its own charts and stays reachable without first loading a one-payment trace — and a **start card**
  overlays the graph region. The start card is a **sibling of the graph** (a child of `graphLayout` in the `graph` grid cell),
  never a child of the renderer host, so `teardown()`'s `graph.textContent = ''` cannot remove it. It offers three
  choices — **Watch a sample payment** (the one primary; loads the commit sample), **Build a network and pay**
  (reveals the retained live form, the `build` state), **Open a file** (the file picker) — plus a More-samples
  line (void / no-path / large enabled; the not-yet-built ones disabled with a why-hint) and a drop hint (a file
  dropped anywhere on the page opens by its content — see **Drag-and-drop** below). A successful load switches to
  the `trace` state (the full chrome); the live form shows only in `build`.
- **Open / load.** Open ▸ Choose file(s)… triggers a hidden file input; the picked file is read as text, threaded
  with its **name** into `loadTraceText(fileName, text)`, and handed to `indexTrace` (wrapping `parseTrace`)
  inside a `try/catch`. A version/format error surfaces in a **banner** under the top bar, by file name, never
  the console — and because parsing happens **before** any teardown, a bad file leaves the prior view intact. The
  shell tears down any prior view/worker, builds the graph, mounts the renderer, and starts the seeded layout with
  `network.meta.seed`.
- **Bundled samples.** The start card and Open ▸ Samples load the four bundled traces in `public/samples/`
  (commit, void, no-path, large). Under `base: './'` those files are copied to the `dist/` root, so the shell
  fetches each with a URL **relative to the current document** — `new URL('samples/' + file, document.baseURI)` —
  which keeps a `dist/` served from any subpath working (a leading-slash URL would break a subfolder deploy). The
  fetched text flows through the same `loadTraceText` path a chosen file uses. Only the commit sample autoplays
  (slow); the rest load paused. The old in-page 3,000-entity `sample-network.ts` (a no-payment network for the
  removed "Load sample" button) is gone.
- **Drag-and-drop (any file, anywhere on the page).** `window`-level `dragover` + `drop` listeners (added once at
  mount, both `preventDefault` — so the browser does not open the file in a new tab and the sigma WebGL canvas
  does not swallow the drop) read the dropped file's text and classify it with `core/file-kind.ts`'s
  `classifyFileKind(name, text)` — **by content, never by the mode on screen**. The kind routes: a **trace** →
  `loadTraceText`, then `applyMode('one-payment')` on a clean load (so a trace dropped while the Experiments tab is
  open surfaces in One payment, not behind a hidden graph layout; a malformed drop stays on the current tab); a
  **sweep** (`sweep-jsonl` / `sweep-csv`) → `SweepView.loadText` then `applyMode('experiments')`; a **setup /
  network / state** file → a banner naming its later phase ("…opens in a later phase (phase 4)."); anything
  **unknown** → a banner naming the file (same shape as the Open ▸ Choose-file error path). The full-text readers do their own whole-file parse and surface their own errors — a malformed or
  truncated trace lands in the banner with the prior view intact (parse-before-teardown), and a bad sweep file
  shows its error in the Experiments panel's own status line. A **multi-file** drop opens the **first** file and
  notes the rest in the banner ("Opened `a.ndjson`; ignored 2 more files — drop one file at a time."); extras are never
  silently dropped.
- **Save.** The shell holds two closures — `saveOutput` and `saveNetwork` — and the Save menu enables Network /
  Output iff the matching closure is set (disabled otherwise, with a reason). A loaded trace sets `saveOutput` to
  re-emit its exact text (Save ▸ Output) and has no live network. The **live tier** reports both saveables
  through two `LiveRunHost` callbacks — `setSaveableOutput` (a byte-compatible trace, on run `done`) and
  `setSaveableNetwork` (the kept snapshot as one NDJSON `network` line, on a generated network) — and clears both
  on `invalidate()`. In phase 1 the live form is hidden, so Save ▸ Network is effectively always disabled until
  that form is revealed; Save ▸ Output is enabled by any loaded trace.
- **Live tier reached from the start card.** The live-run form is kept mounted but hidden; the start card's
  "Build a network and pay" option reveals it and lazily connects to the simulation service, which drives the
  whole generate → pick → search → paths → proceed → settle flow (see § Live-run tier). The old
  `File | Live-run` source sub-tab chrome is gone.
- **Help** toggles an overlay (close button + click-backdrop-to-close) **filled** with the full keyboard/mouse
  control table and the complete legend — every channel/variant the viewer can draw, always listed (`app/help-
  content.ts`'s `buildHelpContent`, rebuilt on every theme switch by `applyTheme`). This is static reference
  content, unlike the live bottom-left legend panel, which shows only the rows live for the session being
  studied. The page-wide `?`/`Esc` keys the table documents are bound in the shell (see § Camera controls).
- **One-primary-button rule.** A shell-level `setPrimary` clears the filled `.tsv-primary` style from every other
  button and sets it on one — so exactly one primary action is ever visible. In the empty state the start card's
  "Watch a sample payment" is the one primary. House rule: every control has a `title`; every disabled control's
  `title` says why and what enables it.
- **Search** highlights and centres a node by the entity id typed (a `false` return shows a "not found" hint).
- **Theme** toggles light/dark: `storeTheme` + chrome CSS variables + the renderer's `setPalette` — **no layout
  recompute**, because positions are theme-independent.
- `styles.ts` is a CSS **string** injected via a `<style>` element (a `.css` import would need a module `.d.ts`
  shim under `NodeNext`).

## Replay tier (`src/replay/`)

The replay tier **plays a recorded payment search across the graph**: the frontier lights up round by round,
pruned branches fade, sleeping/late nodes are marked, and the routes the search found are listed. It splits
the same way the graph tier does — the logic is pure and tested; only the transport loop and the panel touch
the browser.

| Module | Responsibility | Tested |
|---|---|---|
| `clock.ts` | The pure rAF-clock math: `advanceClock`, `clampToBounds`, `progressFraction`, `timeAtFraction`. | jest |
| `routes.ts` | Pure found-route reconstruction + the explicit `SessionFoundState` classifier. | jest |
| `trace-route-source.ts` | Build a `ReplayRouteSource` from a loaded trace's `plan-found` events (the loaded-trace twin of the live run's `QueryOutcome.plans` source), so the discovery found-route isolate reconstructs from a recorded trace too. | jest |
| `paint.ts` | Pure `ActiveSet` + hop model + conditions + consensus + isolate → a plain `ReplayOverlay` (hop-ramp fill gated by `colourBy`, per-node role ring + vote badges, **discarded-track** fade, consensus/payment-state layer). Only `active.pruned` (discarded tracks) fade to rose; a received search hop keeps its hop colour (§ Search hops vs. discarded tracks). `OverlayNodeStyle`/`OverlayEdgeStyle` also carry a `hidden?` flag (the Focus **hide** channel), which `buildOverlay` never sets — the Focus fold in `controls.ts` writes it. No sigma. | jest |
| `legend-swatch.ts` | Pure colour-resolution half of the legend swatch (`swatchStyle`): a `LegendRow` → the colour(s)/spec (`SwatchStyle`), no element creation. Reads the **same** sources the painter reads — `core/hops.ts`'s `hopRampIndex` for the hop ramp, and `graph/mark-style.ts`'s `RING_SPECS` / `BADGE_FIELDS` for rings/badges — so the swatch can't drift from the drawn mark. `controls.ts`'s `legendSwatch` is the thin DOM applier over it. | jest |
| `controls.ts` | The single replay controller: the rAF clock + the four regions it drives — the task-panel **five-step walkthrough** (a thin DOM over `core/steps.ts`), the **bottom bar** (narration line, `[|<] [<] [Play] [>] [>|]` + speed transport, phase-segmented timeline, collapsible event log), the bottom-left **legend panel** (the live-row set from `core/legend.ts`, colour resolved from the palette), and the right-hand **inspector** (the one pinned selection re-derived through `core/inspector.ts` each frame, rendered by `inspector-view.ts`). Owns the **selection bus** (below). Binds `core/narration.ts` + `core/phases.ts`. Browser-only. | build + manual (one jsdom jest exception: `controls.test.ts` guards the Find → `pinEntity` → Focus regression) |
| `inspector-view.ts` | Pure DOM builder for the pinned-details panel: renders `core/inspector.ts`'s `InspectorContent` into the inspector body (clickable Balances rows + what-happened lines), omitting every absent optional, all colour from `--tsv-*` vars. No clock, no selection state. | build + manual |

### One clock, one seek path

`core/timeline.ts` is a pure reducer that owns no clock: it derives the "active set" (lit nodes/edges, pruned
candidates, found-plan markers) from a `currentTime` by **recomputing from every event with `time ≤ t`**.
`clock.ts` is the other pure half — given the wall-clock delta between two frames and the speed, it computes
the next head time. `controls.ts` is the only browser piece: each `requestAnimationFrame` tick it advances the
clock, seeks the reducer, builds the overlay (`paint.ts`), hands it to the renderer, re-renders the bottom
bar (the narration line via `headEvent` + `narrate`, the event-log current-event highlight), and re-renders the
bottom-left legend panel (the live-row set for the current step + head). Scrubbing — and
stepping by message (`Timeline.eventTimes`), jumping by phase (`core/phases.ts` `nextPhaseBoundary` /
`prevPhaseBoundary`), or clicking an event-log line — all feed the *same* seek path (a direct time, not a delta),
so backward motion is as correct as forward play: there is no incremental cursor to rewind. The phase-segmented
timeline draws its segment edges from the named `PhaseBoundaries` fields (not the sorted times, so stage labels
stay correct on a reordered trace) mapped through `progressFraction`. A playing clock auto-pauses at the end
(`advanceClock`'s `atEnd`).

### The selection bus (pinned inspector)

The controller holds **one pinned selection** (an entity id or an exact tally index) with **three producers** and
**one consumer**. The producers are a **graph node/edge click** (registered once on the `GraphView`;
`tallyOfEdgeKey` turns a clicked edge back into the exact tally, so parallel tallies stay distinct), an
**event-log line** (which also seeks to that event's time), and a **Balances row** in the inspector itself. All
three call `setPinned`, which stores the selection and repaints. The consumer is the inspector body: every frame
`renderFrame` re-derives `core/inspector.ts` at the current head and rebuilds the panel, so a scrub updates the
pinned entity's history live (pin-survives-scrub) and future events never appear. A what-happened line and an
event-log line share the one seek path (`jumpToTimeAndPin`), so clicking either is as correct backward as forward.
This closes the event-log *"clicking a line … selects the entities involved"* seam (ux.md § Stepping). `clearPinned`
(exposed on the `ReplayControls` handle) returns to the neutral empty state — the hook the shell's page-wide
`Esc` key (§ Camera controls) calls, so it clears selection without re-plumbing the bus.

### Precise edge lighting via de-anonymisation

Edge lighting is **precise, never inferred**. Each session gets its own `Timeline`, built with a
`resolveTally` bound to the whole-network `Deanonymiser` (`deanon.tallyOfNonce(code, nonce)`), so every
nonce-bearing event resolves to the exact tally edge it touched (see *The de-anonymiser insight*). A
`late-answer-folded` event re-touches an already-lit edge in place rather than adding a duplicate (the reducer
keeps the edge's max round for the event log / narration). Edge *colour* is no longer taken from that round:
`paint.ts` colours a tally by the hop of the entity it **reaches** (its farther endpoint — static, from the hop
model), so a re-touch does not change its fill.

### Search hops vs. discarded tracks (the rejected colour)

A tally only reads as the legend's **rejected** colour (muted rose) when it is a **discarded track**; a tally a
query actually crossed is a **search hop** and keeps its hop colour. The distinction is forced by the nonce
being **per-tally, not per-direction**: `makeNonce(sessionCode, linkId)` is identical at both ends of a tally,
so a nonce alone does not encode which way a crossing went — direction lives only in the event's `nodeId`. In a
connected network the search reaches almost every node from one side and then immediately sees the link *back*
as a loop, dropping it with a `candidate-pruned:cycle` that carries the **same nonce** as the real downward hop.
So "any prune touched this tally" is the wrong test — on the bundled samples it paints ~90 % of searched tallies
rejected.

`timeline.ts` instead records, per tally, over all events with `time ≤ cursor`:

- **`received`** — true iff at least one `query-received`, `plan-returned` or `late-answer-folded` resolved to
  the tally. Each means a query/answer actually *arrived at* the far node over it (a `query-received` is emitted
  at the top of every enter/reenter in `tallynet`), so it is the clean "a query reached this node over this
  tally" signal.
- **`pruneReasons`** — every `candidate-pruned` reason on the tally, any direction.

Classification: `received` → **search hop** (hop colour; this subsumes the loop-back case — the far node both
received the downward query and pruned its upward candidate on the same nonce, and received wins).
`!received && pruneReasons` → **discarded track** (rejected colour: a cut link that errored before delivery, a
candidate dropped at the depth ceiling before it was ever sent). Only `query-sent`, no receipt, no prune → a
query **in flight** (hop-coloured, nothing special). `active.pruned` is the discarded set only, so every
downstream reader (`paint.ts`'s pruned fade, `hops.ts`'s `presentHopSteps`, `controls.ts`'s legend `rejected`
flag, `inspector.ts`'s `rejected`) now means *discarded*, never *ever-pruned*. Because the set is recomputed per
cursor, a tally can read as a hop at one moment and rejected at a cursor where only its prune has landed — the
correct scrub-back-in-time behaviour. **Consequence:** all four bundled samples paint **zero** rejected tallies
(every searched tally was crossed); the rejected colour is genuinely rare and needs a crossing that never
reached the far side, which the clean samples never produce — this is the correct post-fix outcome, pinned by a
per-sample colour-class histogram so a future trace that *does* discard a branch shows up loudly.

**Rule alternative considered (not implemented).** A stricter "tree-edge" rule — a tally is a hop only if it was
the edge over which its far node was *first* reached (earliest `query-received`) — is more literally "first
reached the entity on its far side". It agrees with the receipt rule on every bundled sample (both give 0
rejected) and differs only on a *cross edge*: a tally joining two already-reached nodes that still carried a
redundant query, which the receipt rule calls a hop and the tree-edge rule calls rejected. No sample exercises
this. The **receipt rule** is implemented (simpler, needs no per-node earliest-reach bookkeeping, scrubs
cleanly); revisit the tree-edge rule only if a reviewed fault scenario shows a redundant cross edge wrongly
hop-coloured.

### Overlay + palette (how the paint reaches the screen)

`paint.ts` emits a plain `ReplayOverlay` — `{ nodes: Map<nodeKey,{color?,size?,zIndex?,ring?,badges?,hidden?}>,
edges: Map<edgeKey,{color?,size?,zIndex?,hidden?,note?}>, dim? }` — with **no** sigma import, keyed by the one
documented conventions (`edgeKeyForTally`, `entityName`). `OverlayNodeStyle` now carries a `zIndex` (mirroring
`OverlayEdgeStyle`): both the node and the edge z come from the **one pure `core/draw-order.ts` rank**
(`drawRank(category)`), whose ordering is `dimmed < resting < pruned < searched < promised < settled < lit` —
higher draws later, so an active route always paints above the resting/dimmed crowd. sigma 4 honours a node
reducer's `zIndex` exactly as it honours an edge's, so returning it reorders correctly on refresh. `render.ts`
gains `setReplayOverlay(overlay)`; its node/edge reducers compose three layers in order: the resting
capacity/neutral style (at the `resting` rank), then the overlay (the keyed style + its rank, or the `dim` colour
at the `dimmed` rank for everything outside a selected route), then the built-in hover/selection accent (at the
`lit` rank), which **wins on top**. A `hidden` node/edge returns `visibility: 'hidden'` (sigma's default programs
cull it), except a hovered/searched one — the accent forces it visible, so hovering a Focus-hidden item reveals it.
The overlay is a separate channel from sigma's `isHovered`/`isHighlighted` state, so the two never collide.

**The two dim paths keep composing.** They recede differently, by design. The **isolate** view's `dim` (everything
outside the selected green route) is the only path that *sinks the rank*: the renderer keys any un-styled node/edge
to the `dimmed` rank — the lowest — so the isolate crowd draws beneath both the resting network and the route's
marks. The **Focus fold** (`controls.ts`, below) instead only *recolours* its dimmed ids to `palette.dimmed`,
leaving whatever rank they already carry (a background node stays at `resting`; a node Focus dims that was also
roled keeps its `searched` rank, so its ring still reads over the crowd). In both paths the `dimmed` colour plus
the recessive-translucency pass (above) is what fades the fill; only the isolate path also lowers the draw order.

**The Focus fold (large networks).** The toolbar's Focus setting dims or hides the part of a payment the user is
not studying (ux.md § Large networks). The pure rule is `core/focus.ts` (`computeFocus`: which entity ids / tally
indices to hide or dim); `controls.ts` folds its result into the built overlay each frame, right after
`buildOverlay`, inside `computeOverlay` — hidden ids get `hidden: true` (and lose any role ring/badge so
`marks.ts` drops the floating mark), dimmed ids key to `palette.dimmed`. The fold runs every frame because the
payment-touched set grows as the spread advances. It builds the `FocusInput` from state the controller already
holds: the active-set touched ids/tallies, the step-3 `currentIsolate()` for Focus=Path (**one** isolate state —
`isPathIsolated(focusMode, manualIsolate)` ORs Focus wanting Path with the step-3 "Isolate this path" button's
own `manualIsolate` flag, never a parallel isolate), the pinned entity for
Focus=Neighbourhood, and the network-fixed node count / tally endpoints / undirected adjacency (memoised once per
mount). Focus lives in the replay controller for now; **phase-6 Long run will call the same pure `core/focus.ts`
(and later `core/filter.ts`) from its own controller** — only the wiring is replay-tier.

**The Filter fold (large networks).** The toolbar's Filter menu hides every entity/tally that fails a chosen
criterion, independent of any payment (ux.md § Large networks item 3). The pure rule is `core/filter.ts`
(`applyFilter`: a tally-count floor on entities, a total-capacity floor on tallies, plus the dangling-edge rule — a
tally is hidden when either endpoint is). **Phase 3 supports tally-count + total-capacity only**; the rest of ux.md's
menu (profile, online, bad actors, clogged) is gated on later-phase data via `availableCriteria`'s channel flags
(`hasProfiles`, …), exactly as the legend's Colour-by omits Profile/Balance until the data carries them — the row is
*absent*, never greyed, until its flag flips. `controls.ts` folds the result into the overlay in `computeOverlay`
right **after** the Focus fold (`applyFilterFold`), so the two hide channels **union** onto the one `hidden: true`
flag — hide wins over dim, and the fold order is irrelevant. Unlike Focus, Filter is network-level: it is applied with
Focus Off, at `t = 0`, with nothing selected and no payment (it is **not** inside Focus's `off` guard). The toolbar
count chip ("showing M of N") reads `ReplayControls.setFilter`'s returned `FilterResult`, whose `shownNodeCount` /
`totalNodeCount` count **entities passing the filter, ignoring Focus** — so the chip's meaning stays "entities shown /
entities total" as later criteria land. A filter-hidden item is still revealed on hover (the same accent-forces-visible
rule as Focus). **Long-run re-home tripwire** (shared with Focus): the NOTE at `controls.ts`'s overlay fold records
that Focus and Filter both live in the replay controller for now, and phase-6 Long run will call the same pure
`core/focus.ts` / `core/filter.ts` from its own controller — only this wiring is replay-tier.

**What the fill encodes.** The lit-entity fill is the **hop ramp** — `hopScale`, a lit entity coloured by its
breadth-first distance from the payer (hop N → step N−1; the **payer** at hop 0 is **ring-only**, no fill; a lit
tally takes the hop of the entity it **reaches** — its farther endpoint — so a ring's tallies and that ring's
nodes read as one colour; hop ≥ 6 clamps to the last step; a graph-unreachable entity is left unkeyed and rests
neutral). This replaces the old round-lit ramp: **colour means distance-from-payer, not search rounds**. The `colourBy` input gates only this
fill — `'hops'` fills, every other mode (`'payment-state'`, `'profile'`, `'balance'`) rests the fill neutral and
lets the consensus layer be the only colour; the legend's Colour-by dropdown owns the live selection. Each node also
carries, as plain names the render tier draws and colours, one **role ring** (precedence
payer > recipient > fault > offline > slow > voter) and zero or more **vote badges** (`C`/`V`/`!`/`↓`) — so the
old recolour-by-sleeping/late fills are now `offline`/`slow` rings, and colour is never the sole channel (every
ring/badge is backed by a legend row + narration wording). `theme.ts` carries the replay colours in the one
shared palette: the warm, ordinal-validated `hopScale`, a neutral `tallyResting` grey (thickness-only tallies)
and a dark `roleRing` ink, plus `pruned`, `sleeping`, `late` and `dimmed`, each with its own light and dark steps.
The ring/badge channels **reuse** existing palette entries by `legend.ts` variant (fault → `voidFlash`,
offline → `sleeping`, slow → `late`, badges → `committed`/`voidFlash`/`equivocator`/`pulled`).

### Conditions-derived sleeping / late

A trace does not record which nodes slept — it records the scenario. The viewer recompiles the node conditions
to recover them: `compileConditions(index.network, header.scenario.conditions ?? {}, header.scenario.conditionsSeed ?? 0)`
returns `{ conditions, sleeping, late }` (tallysim conditions option **(b)**: the `late` set is returned
alongside `sleeping` so the viewer can render the two distinctly without re-deriving the per-link map).
**Seed note:** the CLI `cli/trace.ts` compiles with `conditionsSeed = scenario.conditionsSeed ?? 0` — *without*
the per-run offset the sweep runner applies — so the viewer must use the same seed to reproduce the exact
sets. Sleeping and late are **markers only**: a sleeping *target* does not mean the query failed (a neighbour
can resolve the peer-match); only a sleeping non-target relay actually blocks. The renderer encodes this as
colour, not as any failure semantics.

The **live path** recovers the same sets the same way: a viewer-driven run has `service-session.ts` compile the
conditions/seed it captured off its own `generate`/`load` command (`ensureIndex`), so the replay renders the
sleeping/late nodes the live run actually used — exactly as a loaded trace does. A foreign-driven run has no
captured conditions, so it compiles the empty set (no markers); see *Conditions ride the build command* below.

### Found routes — the trace-format gap, now closed

`routes.ts` can reconstruct a route's exact node path from its **link-nonce path** via the de-anonymiser —
`reconstructRoute` + `routeEdgeTallies` feed the overlay `isolate`/`dim`. That path data reaches the viewer from
a `ReplayRouteSource`: the live-run source (`service-session.ts`, from `QueryOutcome.plans[i].path`) **and** the
loaded-trace source (`trace-route-source.ts`'s `createTraceRouteSource`, from the recorded `plan-found` events),
so the per-plan reconstruct machinery runs the same on a loaded trace as on a live run. (The step panel drives a
*separate* isolate — step 3's chosen settled-lift route — see below.)

**The trace format now carries found-plan paths (v3).** The `tallynet` `plan-found` event — emitted only by
the originator, the node that drove the search — carries that plan's ordered link **nonces** (`path`) and
per-hop negotiated `terms`. The originator owns the whole plan discovery handed it, so this adds no
disclosure (a nonce is still the anonymised `makeNonce(sessionCode, linkId)` hash); every *other* event stays
path-less. This closed the long-standing gap where a recorded trace could not reconstruct a *found* route's
ordered path without *inferring* it (which the "precise, not inferred" rule forbids). The envelope bumped
`TRACE_FORMAT_VERSION` 2 → 3 with no backwards compat — a v2 file's path-less `plan-found` events are rejected
on read rather than read as if they carried a path.

The **loaded-trace** panel reads those `plan-found.path`s through `trace-route-source.ts`'s
`createTraceRouteSource`, which the shell hands to the mount — so isolating a found route on a loaded trace runs
the same discovery reconstruction a live run does (`controls.ts`'s `currentIsolate()` discovery branch). **Step 3
(Paths) now lists every found route** from that reconstruction — one clickable row per plan (letter + hop count),
isolate-on-select — once the head has reached the first `plan-found` (gated on `PaymentStepModel.paths.foundCount`,
the head-relative count). The markers-only fallback it had before ("N other paths were found (shape not
recorded)") is gone; the honest `SessionFoundState` (loading / searching / no-route / found) still classifies the
live panel, and the collapsed step-3 summary is a truthful count ("3 routes found").

**The gap was already closed for a *settled lift's* route.** A consensus trace records, per settled session, a
`lifts[]` header entry carrying the lift's exact `route` + `tallyPath` (see *Consensus phase* below). So the
chosen route that settled *is* in the format and is drawn precisely — no inference. Discovery's *other* found
plans (a session can find several routes but settle only one) ride the `plan-found` event's `path` too, so the
format carries every found route and the loaded-trace route source draws each.

**The discovery isolate and the settled-lift isolate are distinct.** `isolateRoute(N)` isolates *discovery plan
N* — the originator's ranked winner at index 0 (fewer-voters-first), plan 1 next, … — from the route source. On
a consensus trace this is **not** the same as the settled route: the world's default `proceed` settles the
**shortest** plan (`selectPlan(…, 'shortest')`) and the chosen plan index is not recorded in the trace header. So
`isolateRoute(0)` may light a different route than step 3's "Path A" (the settled lift, from the `lifts[]` entry
via `manualIsolate` / Focus ▸ Path). Both are correct — `select=route:N` means "isolate the Nth found route",
the "Path A" row means "isolate the route that settled" — and a future UI must not conflate them.

**That chosen route is lit *in place* at `plan-found`, not only when isolated** (`paint.ts`'s `foundRoute`
input; `controls.ts`'s `foundRouteToShow`). On a large, well-connected network the discovery spread never
reaches the recipient: the last relay recognises the target by peer-match and emits `plan-found` *without
forwarding*, so the recipient (and the final tally) appear only later in the record-walk, addressed by member
key. Left to the spread alone, the picture would jump from the first hops straight to settlement. So once
`active.foundPlans` is non-empty and a lift is bound, the controller passes the header lift's route to the
painter, which keys it green (`palette.found`) at the `found` draw rank — **above** the searched spread, **below**
the consensus walk, which overwrites each hop as it promises/commits (green → teal → green). The recipient thus
joins the lit route the moment the plan is found, visibly reached before the promise colours walk. This is
distinct from **isolate** (step 3's "Isolate this path"): isolate keys *only* the route and dims the rest;
`foundRoute` keeps the whole graph shown and is suppressed when isolate is on, so the two never double-light.
The same route is folded into Focus=Payment's "touched" sets and into `touchedNodeKeys` (`activeTouchedIds` /
`activeTouchedEdges`), so Focus does not dim the newly-lit recipient and *Fit to payment* frames it.

**The hop encoding also reaches the recipient — with no bound lift.** The green `foundRoute` layer above needs a
bound lift (the header's `TraceLiftEntry`), which only a *settled* run carries; a plain **discovery-only** Search
(the developer's live recheck: pick payer + recipient, Search) has none, so `foundRouteToShow` returns nothing and
the green layer never runs. So the **hop fill itself** lights the recipient and its final-hop tallies the moment a
plan is found, straight from the graph: the recipient is `query.to`, and its "final-hop tallies" are those incident
to it whose other endpoint is one ring closer (hop R−1, from `deriveHops`'s `recipientFinalTallies`). It is gated on
`active.foundPlans` so a scrub back un-lights it, exactly like every other active-set element. Lighting **all**
final-hop tallies (not "the one true route tally") is deliberate and not a "precise, not inferred" violation: this
is the hop/**distance** encoding (how many rings out a tally is), not a route claim — every such tally genuinely is
a final-hop tally by graph distance, while the actual chosen route is shown by the separate green layer when a lift
is bound. When a lift *is* bound, the green found-route composes **over** this hop fill (it runs after the spread in
`buildPaintOverlay`), so a settled run is unchanged; a discovery-only run now shows the recipient in its hop colour
instead of nothing.

### Consensus phase

A v2 trace produced from a scenario with a `consensus` block drives each query's **lift** (the atomic
sign-and-settle across the found route) to settlement and records, per settled session, a `TraceLiftEntry` in
the header's `lifts[]`. The replay tier animates that settlement on top of the discovery spread.

**Why the header entry is needed.** A consensus `TraceEvent` (`record-pushed`, `promise-signed`,
`voter-vote`, `settled`, `resources-released`, …) addresses nodes by their **member key** (a public
per-lift address), not by entity id, and carries no link nonce. Neither the node nor the hop is placeable from
the event alone. The `TraceLiftEntry` closes this: `memberKeys` maps each member key → entity id, and the
index-aligned `route` + `tallyPath` give the `(from, to) → tally` for each hop (hop `i` joins
`route[i] ↔ route[i+1]` on `tallyPath[i]`). `core/trace-index.ts`'s `createLiftResolver` folds those into the
two resolvers (`entityOfMember`, `tallyOfEdge`), the latter keyed by an **order-independent** unordered pair —
so a circular lift's repeated originator, which sits on two *distinct* pairs, stays unambiguous.

**The reducer** (`core/timeline.ts`). A session's `Timeline` is bound to its lift (a `ConsensusBinding`); the
active set then gains a `ConsensusState` recomputed from scratch at each `currentTime` (so a backward scrub
un-settles, exactly like the discovery set). It tracks, per lift: which hops a promise has reached, each member
node's phase (promised < voted < settled, with its `C`/`NC` vote), and the settled `decision` + `settledTime`.
Edge phases follow the decision: **commit ⇒ every `tallyPath` hop is `committed`** (the whole route reads
solid); **void ⇒ only the promised hops are `released`** (flash then clear); **no decision (in-flight /
stalled) ⇒ the promised hops stay `promised`**. A member key the lift did not map lands in `unresolved` (a
malformed-trace sentinel, surfaced, never silently dropped). A v1 / discovery-only trace binds no lift, so the
active set carries no `consensus` key and discovery replay is byte-for-byte unchanged.

**The overlay** (`paint.ts` + `theme.ts`). The consensus layer composes **over** the discovery spread (it is
later in event time, so it wins the hops/nodes it touches) and is **suppressed in isolate mode** (isolate stays
the green route selection). Three palette entries carry it, each with light + dark steps:
`promised` (teal/cyan, promise in flight, keeps capacity thickness), `committed` (solid green, a size boost),
and `voidFlash` (crimson). Nodes mirror this: a `voted` node previews `committed` (vote `C`) or `voidFlash`
(vote `NC`) before the lift settles; a `settled` node is `committed` on commit, or flashes `voidFlash` on void.
The flash window is `VOID_FLASH_MS` of **virtual** (trace) time measured from `settledTime`; after it, a
released hop/node is *not keyed*, so it falls back to its resting/discovery style. (If a `settled` event sits
within that window of the trace's last event, the flash can still show at `t = max` — acceptable.)

**The chosen route and the closed-loop case** (`routes.ts` + `core/steps.ts` + `controls.ts`). When the selected
session has a lift, **step 3 (Paths)** lists every found route it reconstructs (above), and marks the **chosen**
one — the row whose node sequence exactly equals the settled lift's `liftRoute` (classified `path` or `loop` — a
circular lift whose `route` returns to its origin). Selecting the chosen row isolates the settled route via
`liftIsolate` (exact nodes + tallies from the header, no decode) and dims the rest; selecting any other row
isolates that discovery plan via `isolateRoute` — the two never both show active (single-selection). The match is
exact, never "plan 0": the world settles the *shortest* plan, which need not be the route source's ranked winner,
so the chosen row is found by node-sequence match. If nothing matches (a malformed consensus trace, or every found
plan failed to decode), the panel falls back to the lift's own header route as a "Path A — chosen" row, so the
chosen route is never lost. The outcome reads in words at **step 5** (`liftOutcome` → the lift's final decision at
its own `sessionEnd`): a `stalled` lift (no settlement — a tie, or no decision reached) reads as **"Unsettled"**,
never a spinner — the non-spinning `promised` hops already carry that state on the graph. Multiple recorded
payments in one trace are the **step-1 picker**; picking one rebinds that session's timeline and lift.

**The voter model** (`timeline.ts` → `routes.ts`/`paint.ts` → `controls.ts`). On top of the sign-and-settle
animation, the reducer classifies each `voter-vote` and records three member sets, all from the consensus
trace events:

- **Voters, participant vs referee.** A `voter-vote` key is a `participant` when it resolves to a route entity
  (drawn as that route node, with its `C`/`NC` vote) and a `referee` when it does not. An off-route referee is
  resolved **directly** (not through the malformed-key path), so it never pollutes `unresolved`. The side panel
  lists the participant voters (id + vote) and shows `+N referee-only voters (stacked)` for the referees — so a
  stacked voter set *looks* stacked — but they are **not placed on the graph**.
- **Recovered-by-pull members** (`pulled`). A member the push could not reach that fetched the settled outcome
  from a reachable peer (`record-pulled` with `ok:true`; the event is emitted per reachable peer, so the puller
  recovered iff any of its pulls succeeded) takes the `pulled` node accent and a "recovered by pull" panel line.
  The single `settled` event still settles the whole route — `pulled` is an orthogonal marker of *which* member
  needed a pull, not a separate phase. This is how the linear-lift "interior non-relayer" edge case renders:
  **with** contact points the far member recovers (a `pulled` mark); **without**, it simply stays `promised`
  (stuck-pending, greyed, not errored). The viewer shows the **observable consequence** — pull-recovered vs
  stuck-pending — because per-member contact points are not in the trace format.
- **Equivocators and contradictions.** A signer caught emitting both faces (`equivocation-proof-kept.signer`)
  takes the `equivocator` accent; the lift's settled `decision` shows which face won. A member whose outcome
  disagreed with a peer's (`contradiction-detected.nodeId`) takes the `contradiction` accent. Both are backed by
  a panel line, so colour is never the sole channel.

**Format gaps, documented not fabricated.** Off-route referee voters and the nominator links that produced them
do **not** reach the lift record (referees nominated at discovery are not carried into the route — a known
simulator-side gap), so in the current format *all placeable voters are route participants*; an off-route
referee is counted, never drawn, and nominator links are not shown at all. Per-member contact points are
likewise absent from the format, so the "settles vs stalls on a linear lift with a refuser" distinction is shown
as its observable consequence (pull-recovered vs stuck-pending), not as a per-member contact-point flag.

## Live-run tier (`src/live/`)

The live-run tier **runs a payment search in the browser** instead of loading a recorded one: a developer picks
a generator and params, generates a network, clicks a payer and a recipient, runs the real `tallynet` discovery
search, watches it animate, and downloads the run as a trace. It is the tier that finally lights up the **full**
found-routes list (exact-path isolate-on-select) — closing the loop the Replay tier's *trace-format gap* left
open (see § Found routes — and the trace-format gap), because the live source *drives* the search and so holds
each plan's link-nonce path directly.

| Module | Responsibility | Tested |
|---|---|---|
| `build-scenario.ts` | Pure form-values → `SimScenario` + `QuerySpec` translation (the nominal single-query workload, the fixed run seed). | jest |
| `controls.ts` | The panel (the form + the generate → pick → search → paths → proceed → settle flow, driven **through the simulation service** via the `service-client`/`service-session` adapter). Also renders the **Activity** strip — the adapter's issuer-tagged `activity` as "you / agent / cli" command lines in `seq` order (`activityLine` from `service-session.ts`) — and wires Save ▸ Output / Save ▸ Network off the derived state. Browser-only. | build + manual |
| `service-client.ts` | Thin browser `WebSocket` wrapper over the `tallysim-server` frame protocol: connect/send/close, a `disconnected→connecting→connected` state machine, an indefinite reconnect retry on an unexpected drop, and the `?service=`/`localStorage`/default URL resolution (`DEFAULT_SERVICE_PORT`). | jest (reconnect loop) + build + manual |
| `service-session.ts` | The pure live-service adapter: hold the network, mint the trace header/index lazily from the first streamed event's session code, stream events into the index, build the found-route source, and expose issuer-tagged derived UI state. | jest |

### The live simulation service (`service-client.ts` / `service-session.ts`)

A second live source attaches the viewer to a running **simulation service** (`yarn sim:server`, or
`tallysim-server --ws-port <n>` directly) instead of an in-page worker: one websocket, a one-shot `WorldSnapshot`
to render the current state, then an ordered stream of applied commands (every client's — an agent, the CLI, or
this viewer, in strict `seq` order). `service-client.ts` owns the wire (frame parse, connection state, an
indefinite reconnect retry while the service is down); `service-session.ts` is the pure,
jest-tested adapter that maps those frames onto the same `trace-index → timeline → deanon → routeSource` pipeline
a loaded trace feeds. The panel (`controls.ts`) drives the build→pay flow off this derived state — see § The
build→pay flow through the service.

### The build→pay flow through the service

The start card's **Build a network and pay** reveals the live form and lazily opens the socket (a user who never
builds never connects). Because `dispatch` is fire-and-forget (results arrive async as `applied` frames that the
adapter folds into the derived state), the panel is a small phase machine — `idle → generating → ready → searching
→ paths → settling → done` — that dispatches commands and reacts to each state change:

- **Generate** sends `generate`; once its auto-issued `query { what: 'network' }` answers, the panel draws the
  network and wires click-to-pick (phase `ready`).
- **Search** (enabled once a payer + recipient are picked) sends `startPayment` → `discover` → `run`. A
  self-payment (`from === to`) sends `shape: 'circular'`. When `discover` reports a route the panel sends
  `listPlans` (guarded — `listPlans` errors on zero plans, so a no-route run never sends it). When the discovery
  `run` completes the panel mounts the replay (paused) and lists **every found path's exact shape** (letter, hops,
  capacity, voters) from `plans` — the full found-routes list the recorded trace could not carry.
- **Selecting a path** isolates it on the graph (the replay controller's `isolateRoute`, which auto-fits);
  **Proceed with _X_** sends `proceed { planIndex }` → `run` → `query { what: 'metrics' }`. When the settlement
  `run` completes the panel re-mounts the replay (autoplaying the whole run) and shows the outcome + cost (phase
  `done`). **New payment** clears back to `ready`.

Because the replay controller reads the index once at mount, the panel mounts **after** the discovery run and
**re-mounts after** the settlement run (the single clock animates; no second clock is ever opened).

**The Activity strip (who drove each command).** The adapter tags every applied command with its issuer in
`ServiceSessionState.activity`. The issuer is one of `agent` | `cli` | the browser's **own** per-connection label
(`viewer`, or `viewer 2`, … — assigned by the server, carried to the client as the snapshot's `you` and stored on
`ServiceSessionState.you`). The panel renders these as a labelled **Activity** strip in its own left-panel DOM —
`activityLine(entry, you)` maps each entry to a plain line ("you: generate network", "agent: inject fault"),
rendering a command whose issuer equals **this** client's own `you` as "you" and every other (an agent, the cli,
or another browser) verbatim, in `seq` order. Keying off `you` — not the literal `viewer` — is what lets two
people on one world tell their own actions apart; it also drives the panel's own-vs-foreign logic (another
browser's commands flash and are followed exactly as an agent's are). This is deliberately a **sibling command
strip** (ux.md Option B), *not* interleaved into the bottom-bar protocol event log: the two index different axes
(command `seq` vs protocol-event `time`) and answer different questions (who sent what vs what the protocol did).
The strip lives in the panel — which survives the whole run — rather than in the bottom bar, because the replay
controller tears the bottom bar down and re-mounts it on every search/settlement mount; keeping the strip out of
that lifecycle means it never has to be re-fed. A loaded trace file has no live issuers, so it shows no strip. The
`activity` entries carry only the command *kind*, not its params, so a line names the action ("search for paths"),
not its ids ("search 4 → 27") — carrying from/to and the fault target/kind through would let a line read
"agent: entity 12 offline" (faults land in 8.44).

**Service URL.** No port is baked in (`--ws-port` is operator-chosen), so the target resolves in order: a
`?service=ws://host:port` query param, else a `localStorage` override (`tallysim-viewer:service-url`), else
`ws://localhost:8787` (`DEFAULT_SERVICE_PORT`). A live run therefore needs the service running on that port —
`yarn sim:server` (or `yarn sim` to also start the viewer's `yarn sim:viewer` dev server) from the repo root; with
no service the viewer stays replay-only (open a saved output) and the build panel/connection light name the exact
command to start it, retrying the connection every few seconds and going live on its own once the service
appears — no page reload needed.

**The session-code gap.** The service protocol carries the trace's session code on no metadata frame — only on a
streamed `TraceEvent` — so the header + index are minted lazily on the first event-bearing `applied`. A degenerate
zero-event run (`from === to`, `< 2` entities, an edge-less net) has no event to read it from, so its index stays
unbuilt and the disabled replay panel shows.

**Conditions ride the build command.** Network conditions (latency / drop / sleeping / late) and the discovery
budget now ride the `generate`/`load` command as the shared `BuildConditions` fragment — so a live run is no longer
pinned to the one default base latency. For a **viewer-driven** run the adapter captures the
conditions/conditionsSeed/budget it dispatched (they are on no `applied` frame), so `ensureIndex` compiles **that**
set — the replay renders the sleeping/late nodes the run actually used — and `buildHeader` records it, so a
**Save ▸ Output** re-embeds the conditions exactly as a recorded `tallysim trace` of the same seeds would. A
**foreign** (agent/cli) run carries conditions on the wire but leaves no dispatch record on this viewer, so the
adapter falls back to the empty/ideal set: the latency-driven spread still animates (it lives in the streamed event
times), but the sleeping/late rendering may be absent — the same un-recoverable-provenance class as a foreign
generate's recipe (see *headerNetworkSource* above). The form models only a **constant** base latency, so a
Run-it-live rebuild of a recorded *uniform/lognormal*-latency trace re-applies the real recorded spec via the
`load` command (its header's `ConditionsSpec` is threaded straight back through), but the form inputs are not
pre-filled from the loaded scenario — pressing Generate afterwards would fall back to the form's constant default
(deliberately: there is no half-baked distribution → single-input mapping, and capacity is already not synced from
a loaded network either).

### The trace-envelope reuse (a live run is a byte-compatible trace)

The live path reuses the trace machinery end-to-end: the adapter mints the `header` with `buildTraceHeader`, feeds
the streamed events into the **same** `trace-index → timeline → paint → replay` path a file load uses (via the
incremental `TraceIndexBuilder`), and so a finished live run animates through the identical replay. **Save**
rebuilds the NDJSON **client-side** from that accumulated derived state, because the ws `applied` frame for a
`save` strips the trace bytes to presence booleans (the ws-server never floods a viewer with a megabyte trace), so
the browser cannot fetch the trace back over the socket. `service-session.ts`'s pure `reconstructTraceText`
serialises the held header, the kept network snapshot **verbatim** (the authoritative server bytes, which
round-trip exactly, incl. the `Infinity ↔ null` encoding), and one `event` line per recorded event with
`serializeTraceLine` — the same lines the CLI writes. So **Save ▸ Output** (routed through the shell's top-bar Save
menu — the panel owns no Download button) emits a byte-compatible NDJSON trace that, reloaded via Open, replays
identically — it replays the *recorded* events, it never re-runs the search. A generated network is likewise
saveable on its own via **Save ▸ Network** (`reconstructNetworkText`: the kept snapshot as a single NDJSON
`network` line). The panel drives both Save items' enablement off the derived state each frame: Network iff a
network is drawn, Output iff a run produced at least one event (a degenerate zero-event run has no index, so Output
stays disabled).

### The panel and the shell (host contract)

`controls.ts` owns the service session and the form; it does **not** own the graph or the replay panel — the
shell does. The panel defines a `LiveRunHost` the shell implements: `renderNetwork` draws a generated network and
returns the view to wire click-to-pick onto; `mountReplay`/`mountDisabledReplay` swap the replay panel;
`isolateRoute` lights one found route on the graph (the replay controller's discovery isolate seam);
`setPrimary` makes one button the app-wide primary; `setConnection` reflects the service connection in the
top-bar indicator (live state in build mode, a neutral "replay" over a loaded trace, hidden in the empty state);
`palette` hands over the theme; `setSaveableOutput`/`setSaveableNetwork` report the live run's saveable trace /
network to the shell's top-bar Save menu (see § The trace-envelope reuse). The live form feeds the one shared
graph view and replay panel, so a theme toggle re-palettes a live run
for free (the picked payer/recipient marks re-theme with it). Click-to-pick writes into number `from`/`to`
inputs that are the **source of truth** (the editable fallback when WebGL or clicking is unavailable); Search
reads them.

While a trace is loaded over the build view the panel stops driving the shell (so an agent-driven frame or a
reconnect snapshot can never clobber the loaded trace). On an attach/reconnect snapshot the panel redraws the
network and derives a coarse phase from it; a payment already running under another driver cannot be re-animated
here (the World's playback cursor is global and the snapshot carries no recorded trace), so the panel asks the
user to start a New payment instead.

### Follow the world, whoever drives it (agent / CLI)

The build view can either **drive its own payment** or **follow a world someone else drives** — an agent over MCP,
or the CLI, sharing the same World. "Follow" means the panel mirrors the other driver's generate/search/settle onto
the same graph and replay panel, as if the viewer had driven it. The adapter (`service-session.ts`) follows **every**
applied frame, not only the viewer's own, and recovers the provenance a foreign command's `applied` frame does not
carry by issuing **catch-up queries** as the viewer: `query network` after any generate/load, `query payment` after a
foreign `startPayment` (recovering the payer/recipient/amount/depth the `PaymentAnswer` now echoes), and — for a
foreign `discover` that found a route — `listPlans` (the panel's own `listPlans` reaction is gated on the viewer's
`searching` phase, which a foreign-driven payment never enters, so the adapter issues it instead; the viewer's own
discover is left to the panel, so it is never double-sent).

The panel (`controls.ts`) mirrors the derived state onto the shell:

- **A foreign generate/load** redraws the network and **syncs the build form** to it — the generator, entity count,
  seed and generator-specific params are read from `network.meta` so the form shows the network actually on screen
  (e.g. 60 entities after an agent generated 60, not the 200 default). Capacity is a per-tally draw, not recorded in
  `meta`, so the capacity controls are left as the user set them. The sync writes the inputs directly (no `input`/
  `change` event) so it never fires the re-Generate invalidation.
- **A foreign payment** shows the payer/recipient rings as soon as the agent's `startPayment` lands (from the
  recovered `from`/`to`), then mounts the search replay + paths list once `listPlans` + the discovery `run` have
  populated `plans` and the index, and re-mounts (autoplaying) once the settlement `proceed` + `run` produce an
  outcome. These are the **same** `finishSearch` / `finishSettle` mounts a viewer-driven run uses — a foreign run
  animates identically. A viewer button press (Generate / Search / Proceed / New payment) latches off the follow
  state and takes over cleanly. Concurrent *simultaneous* driving (the viewer mid-own-search while an agent also
  drives the same world) stays out of scope.

### Run it live (a recorded output → a live run)

A loaded recorded output can be turned back into a live run: the **Run it live** button (shell top bar, beside the
`Recorded` badge) rebuilds the same world against the live service so the developer can change it and watch it
unfold for real. The shell assembles a `RecordedSetup` (`{ scenario, serializedNetwork, queries }`) from the loaded
index — `index.header.scenario`, `index.header.queries`, and the network **re-serialised** from the decoded
`index.network` via `makeNetworkSnapshot(...).network`. (The trace's raw `SerializedNetwork` line is not kept —
`parseTrace` decodes it on read — so the shell re-serialises; `networkToSerialized` is the exact inverse of the
decode, so the `Infinity ↔ null` sentinel round-trips and an unlimited-credit network rebuilds correctly. Carrying
the raw bytes through `parseTrace`/`TraceIndex` instead would be a cross-package change for a viewer-local feature,
so it was not done — reach for it only if a second consumer later needs the authoritative bytes.)

Pressing the button clears the `Recorded` badge, reveals the build view, lazily connects the service, and calls
`LiveControls.runItLive(setup)`. The panel rebuilds by dispatching **one** of:

- `load { network: serializedNetwork }` — the default. The ws `load` is inline-network only (a browser never asks
  the server to read disk; the recorded bytes travel in the command). This path is also what carries a
  **materialized** scenario: the `{ materialized }` network is never sent as a scenario (JSON cannot encode
  `Infinity`); its re-serialised `null`-sentinel line is sent instead.
- `generate { generator, params, capacity, seed }` — only when the stored `scenario.network` is a bare generator
  recipe (`'generator' in source`). This keeps full provenance, so a later **Save ▸ Output** of the re-run
  re-embeds the recipe rather than a materialized network.

Either command auto-issues `query { what: 'network' }`, so the panel's existing draw reaction (phase `generating` →
`ready`) lights the network identically to a hand-driven Generate. The panel then leaves the user at **step 1**
with the first recorded query (`queries[0]`) pre-filled into the source-of-truth payer/recipient/amount/depth
inputs, ready to press Search — the least-surprising default (it does **not** auto-drive discover/proceed, which
would be brittle because a live re-run can renumber the found plans).

**Connect timing (why the rebuild is deferred).** `connect()` opens the socket asynchronously, and a `send()` while
the socket is still `connecting` is silently dropped. Worse, the server's one attach snapshot (a fresh, empty
world) runs the panel's snapshot-reset, which would stomp a `generate`/`load` dispatched before it back to phase
`idle`. So `runItLive` stashes the setup in `pendingRebuild` and the rebuild is dispatched at the **end of the
attach-snapshot handler** — once the socket is `connected` and the reset is done. The one exception is a socket a
prior build this session already left open: no new snapshot arrives, so the rebuild dispatches immediately.

**Fallbacks.**

- *Older/opaque output.* The `RecordedSetup` assembly (chiefly the re-serialise) is wrapped in `try/catch`; on a
  throw the setup is left undefined and the button shows **disabled with the reason in its title**, leaving the
  recorded replay intact — a malformed `load` is never dispatched. This diverges slightly from the ux.md sketch,
  which pointed at the "Saved by an older version…" *banner*: because the trace did parse and the graph did draw,
  a banner over a visibly-loaded graph would contradict it, so the reason lives in the button's title (right
  beside the badge) instead.
- *Materialized scenario / unlimited credit.* Covered above — the `null`-sentinel network line, never the scenario.
- *No service when pressed.* `connect()` sets the indicator offline and the panel shows the service-down hint; the
  rebuild waits in `pendingRebuild` for a snapshot that never comes. The recorded view has already been replaced by
  the (pre-filled) build form, so the developer can start `tallysim-server` and press Generate. (Keeping the
  recorded graph on screen until the first rebuild frame drew would need a larger reshuffle of the
  connect/teardown order; it was judged not worth it for this pass.)
- *Degenerate / zero-event output.* An output with no recorded queries yields no `RecordedSetup`, so the button is
  disabled with its reason.

### Browser-side outcome checks (oracle + harm by hop)

Two step-level explanations are computed **in the browser on the loaded network** (never a service round-trip),
each **once per outcome / search end, on the relevant path only** — never per frame:

- **The no-route oracle check** (`core/oracle-check.ts`, step 2). When a search ends finding no usable route,
  `checkNoRoute` runs `tallysim`'s whole-graph `Oracle` (a bounded BFS + Edmonds–Karp max-flow) against the
  loaded network and returns one plain sentence: a route exists but deeper than the search looked, no route can
  carry the amount, or the network could have carried it (so the live search or an active fault — not the
  network — blocked it). The viewer already holds the network, so this is a local check.
- **Harm by hop** (`core/outcome-detail.ts`, step 5, faulted runs only). When a payment settled with a fault
  injected, `harmByHop` buckets the chosen route's members by hop distance from the fault(s) (a multi-seed BFS,
  `hopsFromSources`) into 0 / 1 / 2+, and marks the lift-containment pass/fail: a byzantine actor can only alter
  the ledgers of entities it shares a tally with — its direct partners, hop ≤ 1 (principle 5) — so any
  **harmed** member must lie within hop ≤ 1 for containment to hold. "Harm" is **outcome-aware**: it counts the
  members whose settled state *diverged* from the lift's overall outcome, computed from `lift.outcome` plus the
  raw completion counts — on a `commit` the members that did not commit (`cooperatingMembers −
  cooperatingCommitted`), on a `void` the members that *did* commit despite the abort (`cooperatingCommitted`),
  and on a `pending` zero (no decision to diverge from). This is deliberately **not** a raw completion gap: a
  lift is atomic, so on a perfectly correct void *no* member commits and the completion gap equals every member
  — treating that as "stranded/harmed" produced a false ✗ on the most common faulted outcome (a clean void),
  which is the bug this check was rewritten to fix. Under correct protocol behaviour the harm figure is 0 for
  **all three** outcomes (clean commit, clean void, pending), so the ✓ holds everywhere; the ✗ fires only on a
  genuinely torn outcome (broken atomicity) that reached beyond hop 1 — the "break it and see" alarm. It
  measures reach (route members by hop) plus this divergence count, **not** a per-entity value lost — the live
  answer carries no such figure. Step 5 also words the void reason plainly (`voidReasonSentence`) instead of
  printing the raw `VoidReason` code.

  **Pending note.** A tally stays `pending` only when *both* of its partners are absent, and only those two are
  affected. Both are, by construction, within hop ≤ 1 of the cut (a tally fault seeds both endpoints at hop 0; an
  entity fault puts the cut member at hop 0 and its partner at hop 1), so containment holds trivially. Step 5
  reports the held/unsettled state honestly and raises no ✗.

Both are pure `core/` modules (unit-tested headless); the live panel (`controls.ts`) only wires them. The
fault **re-run** that precedes these — injecting or removing a fault re-runs the attempt under a fresh trace —
resets the run-derived index/deanon/routes via `service-session.ts`'s `resetAttempt` on the
`injectFault`/`removeFault` applied frame (the `tallysim-viewer-live-fault-controls` adapter reset), so the
follow-up `run` rebuilds a clean index before either check reads it.

## Sweeps view (`src/sweeps/`)

The sweeps view charts a **parameter sweep**: one measured outcome against one varied parameter, one line per
series. It answers the question `tallysim` exists to ask — e.g. *how does the chance a payment routes
(`pRouteExists` / `pFoundGivenExists`) rise as the network grows more connected (`edgesPerNode`, `meanDegree`)?*
It is the shell's **Experiments** mode tab. Like the other rendering tiers
it splits pure-from-browser: the series maths is the tested `core/sweep-data.ts`; only the loader glue and the
uPlot renderer touch the DOM.

| Module | Responsibility | Tested |
|---|---|---|
| `core/sweep-data.ts` | Read both formats to a `SweepTable`; classify columns; default the pickers; group distribution families; rows → series → mean-per-cell → aligned. | jest |
| `source.ts` | Detect a file's format (extension, else sniff) and dispatch to the right reader; carry an embedded sample sweep. | jest (`source.test.ts`) |
| `chart.ts` | The uPlot line renderer (one line per series, palette colours, gaps, live legend, resize). | build + manual |
| `view.ts` | The panel (file loader + x / metric / sub-field / series-by pickers) wiring the above to the chart. | build + manual |

### Both record kinds, read by the columns present

`tallysim` writes two record shapes and the view reads **whichever columns are present** — it never assumes one:

- an **oracle** `RunRecord` (route-existence experiments): `pRouteExists`, `routeExistsCount`, and a `pathLength`
  distribution;
- a **discovery** `SimRunRecord` (found-vs-oracle experiments): `pFoundGivenExists`, `foundCount`, cost
  distributions (`timeToFirstPlanMs`, `messages`, `nodesTouched`, …), and a `pruneReasons` numeric tally.

Both JSON-lines and the CSV summary flatten to the **same** column vocabulary (`core/sweep-data.ts` flattens the
nested JSON-lines record exactly as `tallysim`'s `serialize-records.ts` flattens it into the CSV), so a sweep
loaded from `.jsonl` and from `.csv` yields identical lines — pinned headlessly by `sweep-data.test.ts`. Each
column is classified as a `dimension` (`generator`/`capacity`), a `param`, the `seed`, or a `metric`, which
drives the pickers: the **x-axis** offers any numeric column that is not the seed (a swept param, or a headline
metric like `meanDegree`); the **metric** offers the scalar metrics plus one entry per distribution family; the
**series-by** offers the dimensions and the other varied params.

### What becomes a gap, and why never `0`

A missing point is always a **line gap**, never a plotted `0` — a `0` would read as a real measurement:

- **Non-finite values** — e.g. an unbounded `maxFlow`, serialised as JSON `null` / an empty CSV cell — are read
  as *absent* by `sweep-data`, so the point is simply omitted.
- **A distribution with no samples** is the load-bearing subtle case. `tallysim`'s `summarizeDistribution`
  reports `count: 0` with *every* scalar a finite **`0`** (not `Infinity`/`NaN`), so plotting `pathLength.mean`
  where `pathLength.count === 0` would draw a spurious `y = 0`. The view guards this with
  `SeriesSpec.gapWhenZeroColumn = ${family}.count`, so that cell becomes a gap — **except** when the chosen
  sub-field *is* `count`, where `0` is a real value and takes no guard.

### Seed handling: mean per cell, not a per-seed scatter

A sweep repeats each `(dimension, param…)` cell over several `seed`s, so a series holds several points at the
same x. The view **averages them to one mean point per `(series, x)` cell** (`meanPerCell`) and notes this under
the pickers. It deliberately does **not** scatter the raw per-seed points: uPlot's aligned-data model holds one
`y` per `x` per series, so coincident-x seeds cannot be shown without faceting, and raw points would clutter a
multi-series line chart. Aggregating-and-documenting is the chosen trade; if per-seed spread ever matters, a
min/max band per cell (a second uPlot series) is the natural extension.

### Rendering (uPlot)

`chart.ts` wraps `uPlot` (see § Stack decision). The series it draws are already tidy (`alignSeries`: a shared
ascending x-axis, `null` for a gap), so it feeds uPlot its `AlignedData` directly. Notes that bit a first
implementation: uPlot defaults the x scale to **time** (disabled via `scales.x.time = false`, since x is a
plain swept number); the legend is relocated below the plot (`legend.mount`) so a tall legend never squeezes the
plot area; `points.show` is on so a single-cell sweep shows its one point; and a `display:none` tab measures
0×0, so the shell calls `relayout()` (→ `chart.resize()`) when the Experiments tab becomes visible. Series colours are
the palette's colour-blind-safe `seriesScale`; the legend/axis text re-themes via the shell CSS variables.

## Stack decision

Settled here so the rendering tickets do not re-litigate it.

- **Graph: `graphology` (data model) + `sigma.js` (WebGL renderer).** The target is "usable at thousands of
  nodes." `sigma.js` renders on WebGL and is purpose-built for large graphs; `cytoscape.js` (canvas) and
  `d3-force` (SVG/DOM) both bog down well before that goal because of per-element DOM/canvas cost, so they are
  rejected for the main graph. `graphology` gives a stable in-memory model and a worker-friendly ForceAtlas2
  layout.
- **Layout: ForceAtlas2 in a Web Worker, seeded.** Run layout off the main thread so the page stays
  responsive; seed initial positions deterministically so replays of the *same* network are stable
  frame-to-frame. (Implemented in the graph-view ticket.)
- **Charts: `uPlot`.** Tiny, fast canvas line charts — right for sweep "metric vs. parameter, one line per
  series." (Implemented in the sweeps ticket.)
- **No heavy UI framework.** Controls are small; plain TypeScript modules and minimal DOM helpers keep the
  bundle lean. Revisit only if the control surface outgrows hand-rolled widgets.
- **Build: Vite + TypeScript**, producing a static `dist/` (`base: './'`, so it serves from any path). `tsc
  --noEmit` is the type-check gate; Vite (esbuild) does the bundling.
- **Accessibility:** colour-blind-safe categorical/sequential scales and light + dark themes (the dataviz
  skill's palette is a good starting point). Threaded through the rendering tickets.

## Dependencies

- **`tallysim`** (`workspace:^`) — the trace/sweep formats, the network model, `parseTrace`,
  `parseSimJsonLine`, `linkIdForTally`, and the node↔entity naming.
- **`tallynet`** (`workspace:^`) — imported directly for `makeNonce` (the de-anonymiser) and the
  `TraceEvent` / `Plan` / `PruneReason` types. `tallysim` does not re-export `makeNonce`, so the viewer
  depends on `tallynet` explicitly rather than relying on hoisting.

## Test hooks

The viewer draws its network and payment entirely on a WebGL canvas. Canvas items are **not** DOM — they cannot
be located by text or CSS selector — so an agent doing a visual check (open the page, click, screenshot, `eval`)
and an automated test both need another way to read out what colour each tally/entity is in right now. The viewer
exposes one such hook.

### `window.__tsv` — the read-only state read-out

A single global, **always present from mount**, installed once as a *getter* (not a per-frame write) so a read is
always current. It reports the viewer's current colour state as plain, serialisable data; it is read-only
instrumentation and never changes rendering or replay. The shape (bump `version` if it ever changes):

```ts
interface TsvReadout {
  version: number                      // 1
  mode: 'replay' | 'live' | 'none'     // 'none' before a trace is loaded, 'replay' for a loaded trace, 'live' for a build run
  cursor: { index: number; total: number; time: number }  // events ≤ head, total events, head time (selected session)
  payer: number | null                 // query.from of the selected session
  recipient: number | null             // query.to
  selected:                            // the one pinned inspector selection
    | { kind: 'entity'; entity: number }
    | { kind: 'tally'; tally: number }
    | null
  focus: 'off' | 'payment' | 'path' | 'nb-1' | 'nb-2' | 'nb-3'
  legendRows: { channel: string; variant?: string; label: string }[]   // the live legend rows on screen now
  tallies: { index: number; colourClass: ColourClass; hop?: number; reason?: string; hidden?: boolean }[]   // every tally
  entities: { id: number; colourClass: ColourClass; ring?: string; badges?: string[]; hidden?: boolean }[]  // every entity
}
```

`colourClass` is the semantic class the paint tier chose, **read back from the same `ReplayOverlay` the renderer
drew this frame** — never a second, parallel paint. The shared `colourClass(color, palette)`
(`replay/colour-class.ts`) reverse-maps an overlay colour against the live palette, the one source of truth both
this read-out and the composed-picture test (`replay/paint-samples.test.ts`) read:

| overlay colour        | `colourClass`                                      |
|-----------------------|----------------------------------------------------|
| `palette.hopScale[i]` | `hop-(i+1)`, clamped to `hop-6plus` at `i ≥ 5`     |
| `palette.pruned`      | `rejected`                                         |
| `palette.found`       | `selected-path`                                    |
| `palette.promised`    | `promised`                                         |
| `palette.committed`   | `committed`                                        |
| `palette.voidFlash`   | `voided`                                           |
| `palette.dimmed`      | `dimmed`                                           |
| anything else / none  | `untouched`                                        |

Two consequences follow from reading the overlay rather than re-deriving: the Focus/Filter dim fold already
recolours hidden-but-dimmed items to `palette.dimmed`, so `dimmed` is recovered for free; and an item the renderer
recedes in **isolate mode** carries no colour of its own, so its class is read off the overlay's dim colour
(`→ dimmed`), with an absent key and no dim reading `untouched`. `hop` on a tally is derived from its class
(`hop-1`→1 … `hop-6plus`→6), omitted otherwise. `reason` is the overlay edge's note with any leading `rejected: `
stripped (a `faulted` note passes through). `ring`/`badges` come straight off the node style. `hidden` is set when
the Focus/Filter **hide** fold dropped the item from the canvas (Focus=Path / Neighbourhood, or an active Filter) —
`colourClass` is then the colour the item *would* carry, not one drawn; honour it to tell "off-screen" from the
`dimmed` recede (which is still drawn, just faded).

The pure body builder is `replay/tsv-readout.ts` (jest-tested, no DOM); the replay controller
(`replay/controls.ts`) stashes the exact overlay + legend rows it drew each frame and builds the body on demand in
`snapshot()`; the shell (`app/shell.ts`) wraps it with `version`/`mode` behind the getter.

### URL parameters — drive a state without clicking the canvas

The same canvas-is-not-DOM problem means an agent cannot *reach* a state by clicking a node. So the viewer reads a
set of optional URL query parameters **once at mount** and applies them **after** a trace is loaded, to jump to a
state the UI can already reach by click. They change nothing a human user sees; they are shortcuts, not new
behaviour. Each parameter is independent and optional:

| param | values | effect |
|---|---|---|
| `sample` | `commit` \| `void` \| `no-path` \| `large` | load that bundled sample |
| `at` | `start` \| `end` \| `<eventIndex>` \| `<phase name>` | seek the replay head: bounds start/end, the selected session's event time at that index (clamped), or the named phase boundary |
| `select` | `<path letter>` \| `entity:<id>` \| `tally:<id>` | path letter `A`→route index 0, `B`→1 (isolate that found route); `entity:` pins the entity (= a node click); `tally:` pins the tally |
| `focus` | `off` \| `payment` \| `path` \| `n1` \| `n2` \| `n3` | set the Focus mode (`n1`/`n2`/`n3` → Neighbourhood 1/2/3 hops) and reflect it in the toolbar |
| `lens` | `<x>,<y>,<mag>` | show the magnifying lens at container px `(x, y)` with that magnification (radius = the default) |

`service=ws://…` is **not** one of them here: `live/service-client.ts` reads `?service=` itself (`resolveServiceUrl`),
so the parser leaves it out entirely and never reports it. Phase names map to `core/phases.ts`'s boundaries:
`search`→`searchStart`, `promise`→`promiseStart`, `vote`→`voteStart`, `settle`→`settleTime`.

The parser is pure and core-tier (`core/view-params.ts`, jest-tested): a query string in, a typed `ViewParams` out,
never a throw. An unknown or unparsable value (`at=bogus`, `focus=n9`, `select=weird`, `lens=1,2`) is **skipped** and
recorded as one human sentence in `notices`; the shell shows the notices in its load banner. `sample` validity is
checked in the shell (the parser does not know the bundled set).

**Applied after load, or held for the first trace opened manually.** The shell parses the URL at mount and holds the
result as a one-shot. A `?sample=` drives the initial load; the params are then applied at the tail of the load
(order: `at` → `focus` → `select` → `lens`). With **no** `?sample=`, the held params wait and apply to the first
trace the developer opens by hand — so `?focus=payment&select=entity:6` (no sample) still takes effect on a manual
open. Because a successful load clears the banner, the parse-time notices (plus any raised while applying — a
lens that cannot show, a recorded-trace path letter past A) are re-shown once the params are applied, so they survive.

**Path letters isolate found routes on a loaded trace too.** A recorded trace now carries every found route's path
(the `plan-found` events, read by `trace-route-source.ts`), so `select=A`/`B`/`C`/… each isolates the Nth found
route — index 0, 1, 2 — the same on a loaded trace as on a live run, with no letter special-cased. An out-of-range
letter (past the found-route count) finds no route and is a silent no-op in `currentIsolate()`. Note this isolates
*discovery plan N*, which on a consensus trace need not be the *settled* route — see § Found routes.

## Testing

- Jest over the headless modules — `src/core/**` (`trace-index`, `deanonymise`, `timeline`, `steps`, `hops`, `legend`, `sweep-data`),
  `src/graph/model.ts`, the pure replay modules `src/replay/{clock,routes,paint}.ts`, and the sweep source
  loader `src/sweeps/source.ts` — with hand-built fixtures, no browser, no sigma.
- `yarn build` type-checks (`tsc --noEmit`) then produces the static bundle (`vite build`) from the app shell.
  The renderer (`render.ts`), the replay transport (`replay/controls.ts`), the sweeps chart + view
  (`sweeps/{chart,view}.ts`) and the shell (`app/**`) are **browser-only** (WebGL, `document`,
  `requestAnimationFrame`, a Web Worker); their gate is the build plus a manual interactivity check (`yarn dev` →
  start card **Watch a sample payment** → pan/zoom/hover/search; Open ▸ Samples / Choose file(s)… → play / scrub / hover a pruned
  edge / step through the five-step panel / isolate the chosen path / reopen a done step; switch to the **Experiments** tab → "Load sample sweep"
  or a file → change the x / metric / sub-field / series-by pickers; confirm the same sweep loaded from `.jsonl`
  vs `.csv` draws the same lines), not jest.
- A **headless-WebGL smoke test** (rendering a trace in a real browser, asserting on the result) is **deferred**
  — it needs Playwright / headless-Chromium and is not reliably agent-runnable; it belongs with CI or a human.
