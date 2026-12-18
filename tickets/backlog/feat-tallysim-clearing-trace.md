description: Let the single-run trace tool (and the browser viewer and MCP server that read its traces) record a node searching for a circular debt-clearing loop, not just a payer-to-payee payment.
prereq: tallysim-clearing-discovery
files: packages/tallysim/src/cli/trace.ts, packages/tallysim/src/sim/consensus-runner.ts, packages/tallysim/src/sim/route.ts, packages/tallysim-viewer/, packages/tallysim/docs/design.md
----

## Background

The simulator has three tiers that drive route discovery:

1. The **metrics sweep** runner (`sim/sim-runner.ts`) — runs many queries and reports aggregate numbers. This
   tier now does real clearing-loop discovery (landed in `tallysim-clearing-discovery`): a node runs the real
   protocol to find a circular loop back to itself.
2. The **single-run trace** tool (`cli/trace.ts`) — drives **one** query and records an ordered event stream a
   browser viewer (`tallysim-viewer`) animates and the `tallysim-server` MCP tool replays. This tier is
   **payment-only**: it always draws a payer-to-payee query.
3. The **consensus sweep** runner (`sim/consensus-runner.ts`) — drives found routes through the sign-and-settle
   lift. Its circular mode (`routeShape: 'circular'`) does **not** use the protocol to find the loop; it builds
   the loop straight from the graph as a stand-in (`buildCircularOutcome`) and lifts that.

This ticket wires the real protocol-found clearing loop (tier 1's capability) into the trace/viewer path (tier
2), and optionally retires the graph-built stand-in in the consensus path (tier 3).

## What to build

- **Trace CLI**: let `cli/trace.ts` record a clearing (self-is-target) run. Mechanically this is mostly a
  draw-function swap — `drawCircularOrigins` instead of `drawPaymentQueries` — plus letting the run select the
  workload kind. The trace line format and the viewer's loop decode already handle loop plans (a plan whose path
  returns to the origin); the viewer's `assertValidLoop`-shaped decode exists in the tallynet test suite as the
  reference for the plan shape.
- **Viewer**: confirm the browser viewer draws a loop plan sensibly (the search spreading out and closing back
  on the origin). If the viewer special-cases payer≠payee anywhere, generalise it.
- **Consensus path (optional, can be its own ticket)**: replace `buildCircularOutcome` with a protocol-found
  loop so the consensus sweep lifts a loop the protocol actually discovered, not one minted from the graph. This
  is the last god-view stand-in for circular routes (see `docs/design.md` § god-view stand-ins).

## Notes

The metrics-tier capability and its correctness anchor (the oracle's distinct-tally `clearingLoop` ground truth,
the `found ⊆ oracle` guardrail) already exist, so this is a presentation/trace pass, not new protocol work.
Update `docs/design.md` § Discovery simulation and the trace/viewer sections as the stand-in notes are retired.
