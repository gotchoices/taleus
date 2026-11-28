----
description: Let one running simulation server hold several independent tally-network simulations at once, so multiple AI agents can each drive their own without stepping on each other, instead of today's one-simulation-per-process limit.
files: packages/tallysim-server/src/world-host.ts, packages/tallysim-server/src/mcp-server.ts, packages/tallysim-server/src/bin.ts
----

Today the `tallysim-server` process hosts exactly **one** simulation: one `World`, one dispatch queue, one
loaded network. That mirrors the engine's current "one payment attempt at a time" constraint and keeps the
host a thin shell. It means that to run several independent simulations you spawn several processes.

A natural future want: **one server, many isolated worlds** — e.g. several agents (or several experiments)
each driving their own network/payment over the same transport, without one agent's `generate`/`proceed`
resetting another's attempt. This would need:

- a notion of a world **handle / session id** threaded through the tool calls (or a per-connection world),
- one dispatch queue **per world** (the current single queue serialises the single world; isolated worlds
  should run concurrently, not behind one global lane),
- disk confinement that keeps each world's `save` output separate under the root.

This is a **capability**, not a defect — the single-world host is correct for its current scope. File only if
and when multi-tenant driving becomes a real need; it touches the host's core shape, so it wants its own design
pass (likely a `plan/` ticket) rather than being bolted on.

Deferred from the 8.23 `tallysim-server-mcp` review, where the one-world constraint was confirmed intentional.
