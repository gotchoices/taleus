description: Short hands-on recheck of the viewer items the phase 1 and phase 3 checks found wrong, once their fixes land.
prereq: bug-tallysim-viewer-focus-neighbourhood-hops, tallysim-viewer-lens-magnification, tallysim-viewer-help-overlay-backdrop, tallysim-viewer-task-step1-header
files: packages/tallysim-viewer/docs/ux.md
----

Only the items that failed before. About 5 minutes. Run `yarn workspace tallysim-viewer dev` and open the address it prints.

1. Open **Open ▾ ▸ Samples ▸ 2,000 entities** and press **Play**. → The search spreads out hop by hop from 477, each
   hop a clearly different colour, the coloured tallies drawn **over** the grey ones, and a frame where the search
   reaches 923 before promising starts.
2. With Focus on **Payment**, look at the dimmed crowd. → The dimmed tallies stay behind the coloured route and are
   faint, not covering it.
3. Click an entity on the path, then switch **Focus ▾ ▸ Neighbourhood** between **1**, **2** and **3 hops**. → Each
   step shows visibly more of the network around it.
4. Hold **Shift** over a dense cluster and scroll. → The lens zooms in and out (entities spread apart). Hold
   **Shift + Alt** and scroll. → The lens changes size.
5. Press **?**. → The help panel is easy to read; the graph does not show through it.
6. Look at the task panel. → The top says who pays whom and how much as a heading; the numbered steps start at Search.

7. (Live, needs the service — the agent starts it.) **Build a network and pay** → Generate (scale-free, ~60) →
   pick two distant entities → **Search** → click a path in the list. → The whole route lights up, **including the
   last tally into the recipient**.

Anything still wrong: tell the agent in a sentence or two.
