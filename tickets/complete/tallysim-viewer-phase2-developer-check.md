description: Hands-on check that the live-payment half of the tally-network viewer — build a network, pay, inject a fault, save and reload — works end to end before phase 2 is called done.
prereq: tallysim-viewer-run-it-live
files: packages/tallysim-viewer/docs/ux.md, packages/tallysim-viewer/src/live/controls.ts, packages/tallysim-server/src/bin.ts
----

Phase 2 of the TallySim viewer (the live-run tier: build a network and drive a real payment through the
`tallysim-server` simulation service over a websocket, inject and remove faults, save the run and reload it, and
turn a loaded recording back into a live run) is built and its headless parts pass every automated check. But the
browser-only parts — the live panel, the connection light, the graph clicks, Save/Open — have only ever been
machine-built, never watched by a person. Agents are headless, so a human has to look. This needs the service
running alongside the viewer, so the agent starts that first; the rest is a few clicks and a look — about
10 minutes.

**Before you start — the agent starts the service.** The live tier talks to a running `tallysim-server`. The
agent runs `tallysim-server --ws-port 8787` in a terminal and leaves it running (8787 is the viewer's default
port — a different port needs the viewer opened with `?service=ws://host:port` on the URL, or a
`tallysim-viewer:service-url` value set in the browser's localStorage). Keep that terminal open for the whole
check.

Run the viewer: in a second terminal, `yarn workspace tallysim-viewer dev`, then open the address it prints.

1. On the start card, press **Build a network and pay**. → The top-bar connection light goes live (green) and a
   build form appears on the left (generator, capacity, payment fields). If the light is not live, the service is
   not running — tell the agent.

2. Pick a generator and a size (the defaults are fine), then press **Generate**. → A network draws in the middle.

3. Click one entity, then another. → Two rings appear (payer, then recipient), and the readout reads
   "payer N → recipient M". Press **Search**. → The search spreads out across the graph and a "paths found" list
   appears on the left.

4. Click a path in the list. → That one route is isolated on the graph and the view fits to it. 
Press
   **Proceed with A** (the letter of the path you picked). → It settles and an **Outcome** line plus cost rows
   (paths found, messages, members settled…) appear.

5. Press **New payment**, pick a payer and recipient again, press **Search**, and this time — before you Proceed —
   click one entity on a found path and, in the right-hand inspector, use the **Make this entity** group to take it
   **offline**. → The paths list re-runs and changes (a path that used that entity drops), and a **Faults (1)** row
   appears on the left.

6. Select a remaining path and **Proceed** with it. → It settles, and a **Harm by distance** block appears under
   the costs with a pass/fail line ("✓ / ✗ no harm beyond the fault's direct partners"). Press the **✕** on the
   Faults row. → The fault clears and the attempt re-runs without it.
7. In the top bar open **Save ▸ Output** and save the run to a file. Then **Open** that file. → It loads and the
   top bar shows a **Recorded** badge (the connection light now reads neutral "replay"). Press **Run it live**. →
   The **Recorded** badge clears, the connection light goes live again, and the build controls become editable.

8. Generate another network, then open **Save ▸ Network** and save it. **Open** that file. → It loads as a bare
   network at One-payment step 1 (ready to pick a payer and recipient).

9. Watch the **Activity** strip on the left as you drive: each action shows a **you:** line (e.g. "you: search for
   paths"). With the viewer still open, have the agent drive one command from a second client against the same
   service (the agent uses its `tallysim-server` MCP tools — e.g. one `generate`). → An **agent:** line appears in
   the same Activity strip, confirming the two issuers are labelled apart.

Anything that looks wrong or confusing — the light that never goes live, a fault that changes nothing, a saved
file that will not reload, an Activity line with the wrong issuer — tell the agent in a sentence or two and it
files the fix.

## Result (developer, 2026-11-29)

Steps 1–8 run. Findings filed: step 4 route highlight misses the last segment → `8.57-bug-tallysim-viewer-isolate-last-segment`;
step 6 Harm by distance misreads the lift model → folded into `8.50-tallysim-viewer-harm-by-hop-void-false-fail`.
The agent could command and query the shared world over MCP but not follow it live → backlog
`feat-tallysim-server-event-subscription`. Step 9: agent lines appear in Activity ("agent: query state"), but the agent's `generate` did not redraw the viewer → `9.48-bug-tallysim-viewer-follow-other-issuers`; rechecked in `tallysim-viewer-search-recheck`.
