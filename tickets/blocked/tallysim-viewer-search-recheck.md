description: Short hands-on recheck of the viewer's search colouring, Focus switching and lens picking once their fixes land.
prereq: bug-tallysim-viewer-follow-other-issuers, bug-tallysim-viewer-search-hop-colours, bug-tallysim-viewer-focus-stuck-on-path, tallysim-viewer-lens-fine-control
files: packages/tallysim-viewer/docs/ux.md
----

About 5 minutes. The agent starts the service; run `yarn workspace tallysim-viewer dev` and open the address it prints.

1. **Build a network and pay** → Generate (scale-free, ~60) → pick two distant entities → **Search**. → Each ring
   out from the payer is a clearly different colour, the legend lists exactly the rings shown, and the last tally
   into the recipient is lit.
2. Click a found path. → The whole route lights, including the last tally.
3. Open **2,000 entities**; switch Focus Payment → Path → Off → Neighbourhood 2 (with an entity selected) → Payment.
   → The view changes every time.
4. Hold **Shift** over a dense cluster, magnify far in, then move the mouse slowly. → The view inside the lens moves
   smoothly enough to settle the cursor on one entity and click it; the inspector names that entity.

5. With the viewer open, tell the agent "go": it generates a network and runs one payment over MCP. → Your graph
   redraws to the agent's network, the payer/recipient rings and the search appear as it drives, and the Activity
   strip (visible without scrolling) shows each step as an **agent:** line.

Anything still wrong: tell the agent in a sentence or two.
