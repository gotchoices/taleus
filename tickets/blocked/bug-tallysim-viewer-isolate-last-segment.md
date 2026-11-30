description: In the network viewer, a reported bug says that clicking a found payment path highlights the whole route except the last step into the recipient. Three agent runs proved the data and math are correct and the recipient's step IS in the data; the only thing left is a human looking at a real browser to confirm whether the bug is even still there.
prereq:
files: packages/tallysim-viewer/src/graph/marks.ts, packages/tallysim-viewer/src/graph/lens.ts, packages/tallysim-viewer/src/graph/render.ts, packages/tallysim-viewer/src/replay/paint.ts, packages/tallysim-viewer/src/replay/routes.ts, packages/tallysim-viewer/src/replay/routes.test.ts
difficulty: medium
----

## Why this is blocked (what a human needs to do)

This bug cannot be advanced further by an agent. Every part that turns a found
payment path into lit graph edges has been read in full and proven correct — twice
statically, once empirically against a live simulated payment, and now locked by an
automated regression test. The recipient's final edge **is** present in the data at
every layer. So one of two things is true, and **only a person looking at the running
app can tell which:**

- **(a) The bug is already gone.** The original report is months old; viewer work has
  landed since. The symptom may simply no longer happen.
- **(b) The bug is purely visual** — something in the browser's WebGL drawing (zoom,
  node magnifier, level-of-detail fading), not in the data. That is a different,
  narrower fix than the original report assumed.

An agent under this automation harness can't run the interactive dev server and eyeball
a WebGL canvas, so this needs a human. It is a verification gate, not a code task.

### The one manual check (a few clicks)

1. In `packages/tallysim-viewer`, run `yarn dev` and open the printed URL.
2. **Build** tab → **Generate** a network (any sizeable one; the scale-free generator
   with ~60 entities works well).
3. **Search** for a payment between two distant nodes until the "paths found" list
   populates.
4. **Click a found path** in that list to isolate it (the rest of the graph dims; the
   chosen route lights up green).
5. **Look at the last segment — the edge going into the recipient node.** Is it lit
   green like the rest of the route, or dark?

### What your answer decides

- **Last segment is lit (bug gone):** close this out. The regression guard is already
  in place (see below). Move the ticket to `review/` (or straight to `complete/`) noting
  the symptom did not reproduce.
- **Last segment is dark (bug real, and it's visual):** move the ticket to `fix/` with
  that confirmation. The suspects are render-only (listed below) — a much tighter hunt
  than the original "off-by-one in the data" guess, which has been ruled out.

## What's already been done (so a reopen doesn't redo it)

- **A regression guard is landed** in
  `packages/tallysim-viewer/src/replay/routes.test.ts` (describe block "isolate overlay
  lights EVERY route segment — payer through recipient"). It feeds a real de-anonymised
  3-hop found plan (and a settled-lift header route) through the actual decode →
  highlight-overlay bridge and asserts an edge is lit for every hop **including the
  recipient's**. It passes today — it exists so any *future* off-by-one in that bridge
  is caught automatically. `yarn test` (464 tests) and `yarn build` are green with it.

- **The data path is fully cleared** — the found plan genuinely reaches the recipient:
  - Live empirical run (via the simulator's MCP tools): a 3-hop payment produces a plan
    whose path has exactly 3 link nonces → decodes to 3 edges and 4 nodes ending at the
    recipient. The recipient's edge is present in the plan data.
  - Every pure layer read in full and correct: the de-anonymiser (`core/deanonymise.ts`),
    route reconstruction (`replay/routes.ts`), the highlight-overlay builder
    (`replay/paint.ts` `isolateOverlay` — loops *all* tallies, no truncation), the graph
    model (`graph/model.ts`), and the edge render-reducer (`graph/render.ts`). None drops
    the last segment.
  - The upstream protocol (tallynet/tallysim) was confirmed to append the final hop; the
    once-suspected `bug-terminus-nomination-dropped-in-peermatch` is a voter-nomination
    bug, unrelated to the path, and is a confirmed red herring here.
  - A short final segment would also break many existing green tests — further evidence
    there is no data off-by-one.

## If reopened as a render-only fix — the suspects (not yet read)

These are the browser-drawing paths that could make a correct final edge *look* dark.
They have **not** been read yet (there was no point until the bug is confirmed to exist):

- `graph/marks.ts` (`setOverlay`) — the node-mark layer. Check it doesn't iterate route
  segments with a `< nodes.length - 1` loop that would skip the last one's glyph.
- `graph/lens.ts` / `applyLens` — the node magnifier displaces positions; confirm it
  can't leave the recipient (or its incident edge) visually detached/unstyled.
- **Camera zoom after isolate** — isolating fits the camera to the route's nodes; on a
  short route this zooms in tight. Verify the recipient's edge/arrowhead isn't clipped at
  the viewport edge (would read as "not lit"). Caveat: this would likely hit the payer's
  edge too, so a recipient-*only* symptom argues against it.
- **Level-of-detail timing** — the camera fit animates and the edge reducer re-runs on
  refresh; check there's no one-frame window where the just-isolated last edge paints
  unstyled.
