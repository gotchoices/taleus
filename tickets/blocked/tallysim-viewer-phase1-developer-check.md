description: Hands-on check that phase 1 of the tally-network viewer works end to end before it's called done.
prereq: feat-tallysim-sample-trace-event-times
files: packages/tallysim-viewer/docs/ux.md, packages/tallysim-viewer/src/app/shell.ts
----

Phase 1 of the TallySim viewer (the start card, the four bundled sample payments, the live legend, the pinned
inspector and the top-left camera toolbar) is built and every automated check passes. But its browser-only
parts have only ever been machine-built, never watched by a person. Agents are headless, so a human has to
look. The agent has already generated and bundled the sample payments, so this is a few clicks and a look —
about 5 minutes.

**Before you start — one known caveat.** The four bundled sample traces currently record *every* event at
`time: 0` (the simulator that made them is synchronous, so its clock never advances). Because of that,
**autoplay and the scrub/timeline bar are visible no-ops on this data**: the committed end-state appears all
at once instead of spreading over ~20 seconds. This is expected and is not a bug in the viewer — it resolves
itself the moment traces carry real per-event times. Everything else works: the step-by-step `[>]` stepping,
and every click, inspect and camera check below. So when a step says "watch a sample payment", expect to see
the finished end-state, not a 20-second animation.

Run it: in a terminal, `yarn workspace tallysim-viewer dev`, then open the address it prints.

1. The page shows three cards. Press **Watch a sample payment**. → A 30-entity network appears with the
   committed route drawn (teal, then green) and the outcome line reading "Committed…". (The green end-state
   shows at once — see the caveat above; you are not meant to watch it animate.)

2. Look at the bottom-left corner of the graph. → A legend is shown whose rows change from hop colours to
   "promised" / "committed" as the payment plays.

3. Press **[|<]** (jump to start), then press **[>]** five times. → One message advances per press, and the
   narration sentence above the transport buttons changes each time. (Stepping works even though autoplay
   does not animate on this data.)

4. Click any entity on the green path. → The right-hand inspector names it, its role in the payment, and a
   timed list of what happened to it. Click a line in that list. → The timeline jumps to that moment.

5. Click a tally (a link) on the path. → The inspector shows its two partners, the capacity each way, and its
   payment state ("promised… settled").

6. In the top-left toolbar press **Fit**; scroll the wheel to zoom; drag the background to move; press
   **Rotate L**; then press **0**. → The view zooms, moves, turns, and (on 0) returns to the starting frame.

7. Press **?**. → An overlay opens listing every control and every colour.

8. Open **Open ▾ ▸ Samples ▸ A payment that is voided**. → The path flashes crimson and clears; step 5 of the
   task panel reads "Voided".

9. Open **Open ▾ ▸ Samples ▸ No path exists**. → The search spread stops; step 2 reads "No path found".

10. Open **Open ▾ ▸ Samples ▸ 2,000 entities**; press **Play**; then press **Fit to payment** in the toolbar.
    → The view frames just the coloured part of the network, out of the crowd.

11. Hover the greyed-out **Long run** tab in the top bar. → A hint appears saying why it is disabled (it needs
    a world with trading).

Anything that looks wrong or confusing: tell the agent in a sentence or two and it files the fix.
