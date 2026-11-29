description: Hands-on check that phase 1 of the tally-network viewer works end to end before it's called done.
prereq: feat-tallysim-sample-trace-event-times
files: packages/tallysim-viewer/docs/ux.md, packages/tallysim-viewer/src/app/shell.ts
----

Phase 1 of the TallySim viewer (the start card, the four bundled sample payments, the live legend, the pinned
inspector and the top-left camera toolbar) is built and every automated check passes. But its browser-only
parts have only ever been machine-built, never watched by a person. Agents are headless, so a human has to
look. The agent has already generated and bundled the sample payments, so this is a few clicks and a look —
about 5 minutes.

Run it: in a terminal, `yarn workspace tallysim-viewer dev`, then open the address it prints.

1. The page shows three cards. Press **Watch a sample payment**. → A 30-entity network appears and, over about
   20 seconds, the payment **visibly unfolds**: the route colour spreads out hop by hop (teal, then green) and
   the outcome line settles to "Committed…". You are meant to watch it animate, not see a finished picture.

2. Look at the bottom-left corner of the graph. → A legend is shown whose rows change from hop colours to
   "promised" / "committed" as the payment plays.

3. Press **[|<]** (jump to start), then press **[>]** five times. → One message advances per press, and the
   narration sentence above the transport buttons changes each time.

4. Click any entity on the green path. → The right-hand inspector names it, its role in the payment, and a
   timed list of what happened to it. Click a line in that list. → The timeline jumps to that moment.

5. Click a tally (a link) on the path. → The inspector shows its two partners, the capacity each way, and its
   payment state ("promised… settled").

6. In the top-left toolbar press **Fit**; scroll the wheel to zoom; drag the background to move; press
   **Rotate L**; then press **0**. → The view zooms, moves, turns, and (on 0) returns to the starting frame.

7. Press **?**. → An overlay opens listing every control and every colour.

8. Open **Open ▾ ▸ Samples ▸ A payment that is voided**, then press **Play**. → The route lights up hop by hop,
   then flashes **crimson and clears** as the refuser on the path voids it; step 5 of the task panel reads "Voided".

9. Open **Open ▾ ▸ Samples ▸ No path exists**, then press **Play**. → The search spread ripples outward and then
   **stops at the depth bound** without reaching the recipient; step 2 reads "No path found".

10. Open **Open ▾ ▸ Samples ▸ 2,000 entities**; press **Play** and watch the coloured route spread out across the
    crowd; then press **Fit to payment** in the toolbar. → The view frames just the coloured part of the network,
    out of the crowd.

11. Hover the greyed-out **Long run** tab in the top bar. → A hint appears saying why it is disabled (it needs
    a world with trading).

Anything that looks wrong or confusing: tell the agent in a sentence or two and it files the fix.

## Result (developer, 2026-11-29)

Run through. Everything else passed; findings filed as fixes:

- Step 7, help overlay hard to read over the graph → `8.54-tallysim-viewer-help-overlay-backdrop`.
- Step 10, 2,000-entity sample: only the payer and one hop-1 segment seen, recipient never shown reached, jumps to
  Settle; earlier hops hidden behind grey tallies; hop colours too alike → `8.51-tallysim-viewer-path-visibility`.
- Task panel step 1 reads as a header, not a step → `8.55-tallysim-viewer-task-step1-header`.
- Resting tallies should be translucent / active ones on top → `8.51`.

Rechecks: `tallysim-viewer-phase1-3-recheck`.
