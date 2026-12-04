description: The round magnifying lens in the tally-network viewer often fails to appear the first time it is turned on right after a network loads, because it freezes its view-scaling math using positions that are still shifting while the network's layout settles.
prereq:
files: packages/tallysim-viewer/src/graph/render.ts, packages/tallysim-viewer/src/app/shell.ts, packages/tallysim-viewer/src/graph/layout.ts, packages/tallysim-viewer/src/core/ (new lens-state.ts + lens-state.test.ts)
difficulty: easy
----

## Reproduction / root cause

Confirmed by reading `createGraphView`'s lens code in `packages/tallysim-viewer/src/graph/render.ts` (`setLens`,
~line 717, and `applyLens`, ~line 672) together with the sigma.js internals it drives
(`node_modules/sigma/dist/sigma.cjs.dev.js`) and the force-directed layout in
`packages/tallysim-viewer/src/graph/layout.ts` / `layout-worker.ts`.

Background: sigma.js normalises every node's graph (x, y) into screen space using a "node extent" bounding box
that it recomputes from the **current, already-lens-displaced** node positions on every render (confirmed in
sigma's source: it caches each node's `x`/`y` into `nodeGraphCoords` — the values the extent is computed from —
*after* running our node reducer, i.e. after the lens has already moved them). Left alone, that would create a
feedback loop: the lens's own magnification would keep inflating the box sigma measures the graph against, and
the whole graph would visibly drift/zoom as the lens moves. `setLens` avoids this correctly, by design: the first
time the lens turns on (`lens === undefined` → defined), it calls `sigma.setCustomBBox(sigma.getBBox())` once to
freeze normalisation to a snapshot, and only clears that freeze (`setCustomBBox(null)`) when the lens turns back
off.

The bug: that one-time snapshot (`sigma.getBBox()`) is only correct if the force-directed layout has already
finished moving nodes. `runLayout` (`layout.ts`) seeds nodes on a tight starting spiral and then relaxes them
with ForceAtlas2 in a worker for a size-scaled budget — `settleBudgetMs` is `min(8000, 800 + order·2)` ms, so
anywhere from under a second to 8 seconds — while the shell shows an "Arranging network…" overlay
(`shell.ts` `showArranging`, around line 1050-1057) and keeps calling `sigma.refresh()` as positions stream in.
The lens feature exists specifically for **large** networks (ux.md § Large networks item 6) — exactly the
networks with the longest settle windows — so a developer who reaches for the lens right after a network
loads, which is a completely natural thing to do, has a good chance of engaging it *while nodes are still
migrating outward from the seeded spiral*. The frozen box then captures a transient, soon-stale extent; as
ForceAtlas2 keeps iterating afterward, the real layout drifts further from that frozen snapshot while sigma's
normalisation stays pinned to it, so the lens math (and in bad cases the whole graph's framing) goes visibly
wrong. Turning the lens off restores normal auto-fit (`setCustomBBox(null)`); turning it back on **after** the
layout has settled snapshots the now-stable extent correctly, and since nothing moves afterward it stays correct
— which is exactly the reported "press the Lens button twice and it's fine for the rest of the session" behaviour,
and the "often, not always" framing matches a race against a settle timer rather than a deterministic bug.

(The render-level fix below is the one that actually matters; it lives in `render.ts`, the one module in the
graph tier that is deliberately **not** unit-tested — see its own file-top doc comment — because it touches
`document`/WebGL/sigma directly. Verifying it requires a real browser/WebGL session, not a unit test; see the
manual check at the bottom. The `core/` state-machine piece requested below is a separate, genuinely pure slice
of the lens's on/off behaviour that *can* be unit-tested, and is worth hardening on its own merits, but extracting
it does not by itself fix the first-activation bug — the render-level timing issue is the actual cause.)

## Fix direction

**1. Stop trusting `sigma.getBBox()` for the freeze snapshot.** `sigma.getBBox()` returns whatever sigma most
recently cached, which (per above) can be based on positions still mid-relaxation, or — if a lens happened to be
on during the previous render — on positions the lens itself already displaced. Compute the frozen box instead
from the graph's own raw `x`/`y` node attributes (ground truth, never touched by the reducer), the same way
`nodesWithinLens` and `pickAt` already read positions in this file (`graph.forEachNode` → `attrs.x`/`attrs.y`):

```ts
function rawNodeExtent(): { x: [number, number]; y: [number, number] } {
	let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity
	graph.forEachNode((_key, attrs) => {
		if (attrs.x < xMin) xMin = attrs.x
		if (attrs.x > xMax) xMax = attrs.x
		if (attrs.y < yMin) yMin = attrs.y
		if (attrs.y > yMax) yMax = attrs.y
	})
	return { x: [xMin, xMax], y: [yMin, yMax] }
}
```

Use this in `setLens` in place of `sigma.getBBox()` on the `lens === undefined` → defined transition. This makes
the very first freeze correct no matter when it happens, but it does not by itself stop the box from going stale
if the lens is engaged (and held, e.g. sticky) *during* the settle window and never toggled off/on again.

**2. Re-sync the freeze when the layout settles.** Add a method to `GraphView` (e.g. `resyncLensFraming()`) that,
only if a lens is currently active, recomputes `rawNodeExtent()`, re-freezes it (`sigma.setCustomBBox(...)`), and
does a full `sigma.refresh()` (not a partial/near-lens one — the whole graph's normalisation just changed). Wire
it from the layout's settle callback in `shell.ts`, next to the existing one:

```ts
layout.onSettled(() => showArranging(false))
layout.onSettled(() => state.view?.resyncLensFraming())
```

This makes a lens that was engaged early (and is still showing) self-correct the moment the layout stops moving,
instead of requiring the user to notice it looks wrong and manually toggle it off and back on.

**3. Extract the lens on/off/sticky decision into a pure, unit-tested `core/` module.** Everything that decides
*whether the lens should currently be showing* — today the `lensShiftHeld` / `lensSticky` / `lensPointerInGraph`
/ `lensEligible()` / `lensShowing()` closure variables and logic in `shell.ts` (~lines 475-489, 1287-1383) — is
plain boolean/state logic with no DOM or sigma dependency; it just happens to live inline in the DOM-wired shell.
Pull it into `packages/tallysim-viewer/src/core/lens-state.ts`, mirroring the existing `core/*.ts` +
`core/*.test.ts` pairing (see `core/focus.ts` or `core/lod.ts` for the house style): a small state object/type
plus pure transition functions shell.ts calls into (e.g. `shiftDown(state)`, `shiftUp(state)`,
`toggleSticky(state)`, `pointerEntered(state)`, `pointerLeft(state)`, `isShowing(state, eligible)`), replacing the
loose closure booleans. This does not fix the reported bug on its own (the bug is the render-level bbox freeze
above) but makes the on/off behaviour regression-proof and is what the tests below target.

## TODO

- [ ] Add `rawNodeExtent()` (or equivalent) to `render.ts` and use it for the `setLens` freeze snapshot instead
      of `sigma.getBBox()`.
- [ ] Add `GraphView.resyncLensFraming()` (re-freeze from `rawNodeExtent()` + full refresh, no-op if no lens is
      active); call it from `shell.ts`'s `layout.onSettled(...)` alongside the existing `showArranging(false)`.
- [ ] Extract the lens show/sticky/eligibility state machine out of `shell.ts`'s closures into
      `src/core/lens-state.ts`, and rewire `shell.ts` to drive it instead of the loose booleans.
- [ ] `src/core/lens-state.test.ts`: initial state is off; a Shift-down shows the lens once eligible + pointer is
      in the graph (and does nothing if either is false); Shift-up hides it; the **first** button press turns
      sticky on (and shows it, given pointer-in-graph); a second press turns it back off; a blur/mode-switch-style
      reset clears both Shift and sticky.
- [ ] NOTE (browser-only, not unit-testable): the actual first-activation fix is the `rawNodeExtent`/
      `resyncLensFraming` change in `render.ts` — that file is deliberately excluded from unit tests (WebGL/sigma).
      Verify by hand: load a sample network large enough to have a multi-second settle budget
      (`settleBudgetMs` in `layout.ts` — bigger `order` ⇒ longer), and **immediately**, before "Arranging
      network…" clears, hold Shift (or click the Lens button). Confirm the lens shows correctly right away, stays
      correct as the overlay clears (no jump/garble at settle), and needs no toggle-off/on to look right. Repeat
      once more after the layout has already settled, to confirm the already-working path is unchanged.
