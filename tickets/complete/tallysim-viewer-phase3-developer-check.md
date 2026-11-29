description: Hands-on check that the large-network tools in the tally-network viewer — Focus, Filter, level-of-detail and the magnifying lens — work on a 2,000-entity network before phase 3 is called done.
prereq: tallysim-viewer-focus, tallysim-viewer-filter, tallysim-viewer-level-of-detail, tallysim-viewer-lens
files: packages/tallysim-viewer/docs/ux.md, packages/tallysim-viewer/src/app/shell.ts
----

Phase 3 of the TallySim viewer (the large-network tools — **Focus**, **Filter**, automatic **level of detail**, and the magnifying **Lens**) is built and every automated check passes. But its browser-only parts have only ever been machine-built, never watched by a person. Agents are headless, so a human has to look. The 2,000-entity sample payment was bundled back in phase 1, so this is a few clicks and a look — about 5 minutes.

Run it: in a terminal, `yarn workspace tallysim-viewer dev`, then open the address it prints. Use the **2,000 entities** sample throughout: **Open ▾ ▸ Samples ▸ 2,000 entities** (or the "2,000 entities" link on the start card).

1. Open the **2,000 entities** sample. In the top-left toolbar, open **Focus ▾**. → Because this network has more than 300 entities and has a payment, Focus is already on **Payment**: the part of the network the payment reached is in colour, and the rest is dimmed to a faint background. Set Focus to **Off**. → The whole crowd returns to full strength.

2. With Focus back on **Payment**, open **Focus ▾ ▸ Neighbourhood ▸ 2 hops**, then click one entity on the coloured payment path. → Only that entity and everything within two tallies of it stays drawn; the rest of the network disappears (hidden, not just dimmed). Press **Esc**. → The selection clears and the whole network returns (Focus does not strand you on a blank canvas).
3. Open **Filter ▾**. Set **Tallies ≥** to a number a little above the typical count (try 4 or 5). → Only the better-connected entities and their links remain; a chip near the toolbar reads "showing _M_ of 2,000". Press the chip's **×** (clear). → Every entity returns and the chip disappears.

4. Set **Filter ▾ ▸ Capacity ≥** to a mid value. → Only the higher-capacity tallies (and the entities still joined by them) remain; the chip updates. Clear it again.

5. Press **Fit** to see the whole network, then look at the links and labels. → Zoomed out, most labels are hidden, link arrowheads are gone, and untouched links are faint hairlines — but the payment's own entities keep their labels and the coloured path stays clearly drawn. Scroll the wheel to zoom **in** on a cluster. → Labels, arrowheads and link-thickness differences reappear as you get close.

6. Reload the page and immediately open the **2,000 entities** sample again, watching the graph area the instant it loads. → A small **"Arranging network…"** notice shows while the layout settles, then disappears; the network settles to the same arrangement every time.

7. Move the mouse over a dense cluster and **hold Shift**. → A round lens appears at the cursor, enlarging the entities inside it and gently squeezing those at its rim, with the links still joined up across the edge. **Scroll the wheel while holding Shift**. → The lens changes size (and the page does **not** zoom). Release Shift. → The lens disappears and the graph returns to normal.

8. With the lens held over a cluster, **click** one of the magnified entities. → The right-hand inspector names *that* entity (the click lands on what is drawn under the cursor, through the lens), and its ring/label sit on the enlarged node, not where it used to be.

9. Press the toolbar **Lens** button (no Shift). → The lens turns on and stays on (sticky) and follows the cursor; press **Lens** again to turn it off.

Anything that looks wrong or confusing — a tool that hides the wrong things, a lens that picks the wrong entity, a label that never comes back, a notice that never clears — tell the agent in a sentence or two and it files the fix.

## Result (developer, 2026-11-29)

Run through. Everything else passed; findings filed as fixes:

- Step 1, dimmed tallies come to the front and cover the payment's → `8.51-tallysim-viewer-path-visibility`.
- Step 2, Neighbourhood 1/2/3 hops look the same → `8.52-bug-tallysim-viewer-focus-neighbourhood-hops`.
- Lens magnifies too little; wheel should change magnification as well as size → `8.53-tallysim-viewer-lens-magnification`.

Rechecks: `tallysim-viewer-phase1-3-recheck`.
