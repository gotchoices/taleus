description: When an AI agent injects or removes a simulated fault over the simulator's tool interface, the re-run's events do not play out to a watching viewer automatically the way a search or settlement now does — the viewer sits frozen until the agent separately asks to "run".
prereq:
files: packages/tallysim-server/src/mcp-server.ts, packages/tallysim/src/world/world.ts (injectFault/removeFault/rebuildAttempt — read only, for semantics), packages/tallysim-server/src/mcp-server.test.ts
difficulty: easy
----

## Background

Ticket `tallysim-server-mcp-play-on-discover-proceed` (sequence 9.65) gave the MCP `discover` and `proceed`
tools an `play` input (default `true`) so that, right after the command, the server dispatches a follow-up
`run` through the same host — a watching websocket viewer sees the just-recorded events animate without the
agent having to remember a separate `run` call.

The MCP `inject_fault` and `remove_fault` tools have the **same** ergonomic shape but were left out of that
change. In the core `tallysim` `World`, both call `rebuildAttempt()` (`world.ts`), which runs `resetAttempt()`
— setting `this.cursor = 0` and `this.trace = []` — and then replays whichever of `discover` / `proceed` the
attempt had reached, recording a **fresh** trace. So after an agent injects (or removes) a fault:

- the playback cursor is back at 0 and the trace is the new, fault-affected one, but
- the tool returns only `{ faultId }` (or `{}` for remove) with no `cursor`, and no `run` is dispatched,

so a viewer that was mid-animation (or had finished one via discover/proceed auto-play) sees the graph reset
and then **freeze** — no events arrive until the agent manually calls `run`. This is exactly the "agent forgot
`run`, viewer frozen" problem 9.65 set out to remove, just reached through a different command.

## What to build

Extend the same auto-play convenience to the `inject_fault` and `remove_fault` MCP tools:

- Add an optional `play: boolean` (default `true`) to the `inject_fault` and `remove_fault` tool input schemas.
- When `play` is true and the command succeeded (`ok: true`), dispatch a follow-up `run` through the **same**
  `WorldHost` and merge the `run`'s `cursor` into the returned payload — mirroring `discoverAndPlay` /
  `proceedAndPlay` in `mcp-server.ts`. A failing command (bad target, unknown fault id, capability-gated
  refusal) must **not** issue the follow-up `run`, same as the existing helpers' `!result.ok` guard.
- `play: false` holds the cursor at 0 (today's behaviour), for an agent that wants to `step` through the
  re-run slowly.
- Update the two tool descriptions to state the default auto-play and the `play: false` escape, matching the
  wording already on `discover` / `proceed`.

Consider factoring the shared "dispatch, then auto-run unless play:false or failed, merging the cursor" logic
out of `discoverAndPlay` / `proceedAndPlay` into one small helper the four tools share, rather than a third and
fourth near-identical copy — keep it DRY.

## Test strategy

Add to the `discover/proceed auto-play` describe block (or a sibling) in `mcp-server.test.ts`, reusing the
`collectRunFrames(host)` helper as a stand-in viewer:

- `inject_fault` with default `play`, after a committed attempt, advances the cursor to the end of the
  re-run's trace and broadcasts a `run` frame with non-empty `crossed`.
- `inject_fault { play: false }` leaves the cursor at 0 (`cursor` absent from the result) and emits no `run`
  frame.
- A failing `inject_fault` (e.g. a bad-actor fault on a `fast` entity, or an out-of-range target) does not
  issue the follow-up `run`.
- The same three for `remove_fault`.
