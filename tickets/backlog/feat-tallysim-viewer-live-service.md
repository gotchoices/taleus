description: Rewire the browser simulator viewer so that, instead of running its own private copy of the simulation, it connects to the shared simulator service and shows a run an agent or another person is driving live.
files: packages/tallysim-viewer/src/live/, packages/tallysim-viewer/src/live/sim-worker.ts, packages/tallysim-viewer/src/live/sim-protocol.ts, packages/tallysim-viewer/src/replay/controls.ts, packages/tallysim-server/ (the websocket endpoint)
----

The simulator-service work (tess `8.2`, tickets `8.21`–`8.25`) gives the browser viewer a live websocket
endpoint on `tallysim-server` carrying the shared `World` command set: a client sends commands, the host
broadcasts applied commands + new trace events + state to every attached client, each tagged with its issuer
(`agent` / `viewer` / `cli`). That lets a browser **watch and drive a run an agent is driving at the same time**,
which the viewer cannot do today.

Today the viewer runs its **own** simulation in a web worker (`src/live/sim-worker.ts` over the type-only
`sim-protocol.ts`): a one-run-at-a-time `generate` + `run` contract with no issuer, no fault injection, and no
other client. It is self-contained and works for a single local user.

**This ticket**: rewire the viewer's live path onto the `tallysim-server` websocket so the viewer becomes a
true service client — it sends the user's clicks as the shared commands, renders the broadcast stream (its own
and other clients' commands), and shows the issuer of each. Keep the existing local-worker mode as the
server-less fallback (the viewer must still open a saved trace for replay with no service, per `spec.md`
§ Control: "The viewer can still open a saved output with no service, for replay only").

Why it is parked rather than in the `8.2` pass: it spans the viewer package's UI (controls, inspector, the
live/replay seam) and is a sizeable change on its own; the `8.2` tickets deliver and **test** the websocket
protocol with programmatic two-client tests, so the protocol is proven before the UI rewire lands. The author's
planning split for `8.2` lists command set, server/MCP, websocket, CLI and docs — not the viewer rewire — so
this is the intended follow-on.

Open questions for the planner who picks this up:
- Whether the viewer keeps its local worker at all, or always goes through a (possibly in-page) service.
- How "shared driving" surfaces in the UI (who is in control; the spec's optional explicit local/remote mode).
- Reconnect / snapshot UX when a viewer attaches to a world mid-run.
