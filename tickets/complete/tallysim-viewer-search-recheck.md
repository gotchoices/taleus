description: Short hands-on recheck of the viewer's search colouring, Focus switching and lens picking once their fixes land.
prereq: bug-tallysim-viewer-follow-other-issuers, bug-tallysim-viewer-search-hop-colours, bug-tallysim-viewer-focus-stuck-on-path, tallysim-viewer-lens-fine-control
files: packages/tallysim-viewer/docs/ux.md
----

About 5 minutes. Run `yarn sim` (starts the simulation service and the viewer; the service's first start builds for
~40 s) and open http://localhost:5173/.

1. **Build a network and pay** → Generate (scale-free, ~60) → pick two distant entities → **Search**. → The search
   plays out by itself; each ring out from the payer is a clearly different colour, the legend lists exactly the
   rings shown, and the last tally into the recipient is lit.
2. Click a found path, then **Proceed**. → The settle plays out; the route turns green, the left panel shows
   "Settle n of n promised" and "Outcome Committed".
3. Open **2,000 entities**; switch Focus Payment → Path → Off → Neighbourhood 2 (with an entity selected) → Payment.
   → The view changes every time. Press **Fit**: the network fills the pane and nothing sits under the legend.
4. Hold **Shift** over a dense cluster, magnify far in, then move the mouse slowly. → The view inside the lens moves
   smoothly enough to settle the cursor on one entity and click it; the inspector names that entity.
5. With the viewer open in live mode, tell the agent "go": it generates a network and runs one payment over MCP
   (the agent needs its own MCP session to the same service — it will start one). → Your graph redraws to the
   agent's network, the form shows its payer/recipient/amount, the search and settle play out, and the Activity
   strip shows each step as an **agent:** line.

Anything still wrong: tell the agent in a sentence or two.

## Resolution (2026-12-05)

Developer ran the click check with `yarn sim`: search, proceed/settle and Fit behave as described (not exhaustive).
