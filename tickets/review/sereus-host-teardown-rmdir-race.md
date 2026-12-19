----
description: A Sereus party now finishes its background disk writes before shutdown returns, so stopping a party and deleting its folder no longer races a live write (which intermittently crashed a test on Windows and leaked async work past every test's end).
files: packages/taleus-core/src/api/types.ts, packages/taleus-core/src/api/engine.ts, packages/taleus-sereus/src/store.ts, packages/taleus-sereus/src/store.test.ts, packages/taleus-sereus/src/node/host.test.ts
difficulty: medium
----

# Review: a party's shutdown leaves no in-flight disk writes

## What the fix does (what to review)

The store provider (`CadreStoreProvider` in `taleus-sereus/src/store.ts`) attaches every strand the
node offers through fire-and-forget promises. Each attach's disk-writing step is `node.addStrand(...)`,
which drives block I/O under `<party>/blocks/`. Nothing used to wait for those, so a party stopped and
its folder removed could race a live write (Windows `rmdir` → `ENOTEMPTY`), and the attach's promise
chain outlived the test (Jest open-handle warning).

Three coordinated changes close it:

1. **New optional lifecycle method on the store contract.**
   `taleus-core/src/api/types.ts`: `StoreProvider.stop?(): Promise<void>` — "release anything the
   provider is doing of its own … so the host can stop the node and remove its folder with nothing in
   flight." Optional, so providers that hold nothing (the mock) need not implement it.

2. **Core engine calls it on close.**
   `taleus-core/src/api/engine.ts` `TaleusEngine.close()` now does `await this.env.store.stop?.()`
   after the stores close. Teardown order is always engine-then-node (both in the test and in
   production `apps/cli/src/party.ts`), so the provider is quiesced **before** `node.stop()`.
   Chain that reaches it: `EngineModel.stop()` → `session.stop()` → `engine.close()` → `store.stop()`.

3. **The provider implements the quiesce.** In `store.ts`:
   - The three constructor event handlers are now named arrow-field methods (`onDiscovered`,
     `onStrandError`, `onStrandStarted`) so `stop()` can `node.off(...)` the exact functions.
   - A `stopped` flag; `onDiscovered` no-ops once set (and the constructor drain breaks on it).
   - Every `node.addStrand(...)` launch is tracked in a `Set` (`tracked()`, added on call, removed on
     settle). `stop()` removes the listeners, then `await Promise.allSettled([...launches])`.
   - **Deliberately** tracks only `addStrand` (the block-writing phase), *not* the `whenStrandWritable`
     wait that may follow it — that wait writes no blocks and is bounded by `firstSyncPatienceMs`
     (default 240 s), so awaiting it in teardown would hang for up to 4 minutes on a syncing strand.
     This split is the crux; confirm the reasoning holds.

4. **Test teardown uses the production stop path.**
   `host.test.ts` `stopParty` now calls `await stopPartyNode(party.node)` instead of
   `party.node.stop()`. `stopPartyNode` (`host.ts`) closes the `FileRawStorage` block-store handles and
   gives the node its settle window — matching `apps/cli/src/party.ts`. The `afterAll` `rm` is
   unchanged (no retry/backoff/delay — forbidden by the ticket's constraints).

## How it was verified (and how to re-verify)

A green run alone is **not** proof — the race is timing-dependent (triage saw ~10 clean runs while the
symptoms were present on every one). So the repros were watched to **fail without the fix** and pass
with it.

- **Deterministic unit test** — `packages/taleus-sereus/src/store.test.ts` (fast, ~1.5 s, no node).
  A stub node holds an attach in flight by hand. Asserts: `stop()` does not resolve while `addStrand`
  is unresolved and resolves once it settles; it awaits *every* in-flight attach, not just the first;
  it removes the listeners (a later `strand:discovered` starts no attach); a failed attach does not
  reject teardown.
- **Integration repro** — a new case in `host.test.ts`:
  "stops a restarted party only after its in-flight attach has settled". It restarts a party over a
  node whose `addStrand` is held open (test-only `withGatedAddStrand` proxy; `party.node` stays the
  real node), proving at the host level that `stopParty` does not resolve until the attach settles.

**Pre-fix behaviour confirmed:** temporarily commenting out the `await Promise.allSettled(...)` in
`stop()` makes 3 of the new assertions fail (`store.test.ts:123`, `:144`; `host.test.ts:187`) and the
worker-leak warning reappears. Restored before handoff.

Commands (run from `packages/taleus-sereus`; `cross-env` not needed — set the env var inline):

```
NODE_OPTIONS=--experimental-vm-modules npx jest src/store.test.ts 2>&1 | tee /tmp/store.log
NODE_OPTIONS=--experimental-vm-modules npx jest src/node/host.test.ts 2>&1 | tee /tmp/host.log
```

Results observed: `store.test.ts` 4/4 pass; `host.test.ts` 2/2 pass across 3 consecutive runs — **no
`ENOTEMPTY`, no `attaching … failed`, no "Jest did not exit"** in any run. `yarn build` clean in
`taleus-core`, `taleus-model`, `taleus-sereus`; `yarn lint` clean in all three.

## Honest gaps / what to scrutinize

- **Combined-run worker warning.** Running `store.test.ts` and `host.test.ts` *together* in one jest
  invocation prints "A worker process has failed to exit gracefully and has been force exited." Each
  suite run **alone** is completely clean (no force-exit, no open-handle warning). This looks like a
  libp2p-socket / worker-pool artifact from the integration suite under parallel workers, **not**
  introduced by this change (the change only *adds* draining). Worth a second opinion: if the reviewer
  can show it is a real leak the quiesce missed, that is a finding.
- **The integration repro's `entered >= 1` assumption.** The gated test assumes a restart re-attaches
  its held strand via `addStrand`. If cadre-core ever hands a restarted strand to the provider already
  writable, attach takes its fast path and the wait would time out. Parked as a `NOTE:` at the site
  (`host.test.ts`, the `waitUntil('the restart begins re-attaching the tally')` line). Tripwire, not a
  task — flagging here so it lands in the review's findings index.
- **`if (this.stopped) break` in the constructor drain** (`store.ts`) is effectively dead code: `stop()`
  cannot run during the synchronous constructor, so `stopped` is never true mid-drain. Kept as
  ticket-mandated defensive code (the real guard is in `onDiscovered`); drop it if the reviewer
  prefers.
- **Broader suite not run here.** `strands.test.ts` (very slow, multiple real formations) exercises the
  same provider and now calls the new `stop()` via its `afterAll` `engine.stop()`. Reasoned safe —
  by teardown all attaches have long settled, so `allSettled([])` resolves instantly — but it was not
  run in this ticket (wall-clock). A reviewer with time should run the full `yarn test` in
  `taleus-sereus` once.
- **Mock provider.** `taleus-model`'s mock/fixture store does not implement `stop` (correctly — it
  holds nothing); the optional method means nothing there needed changing. Confirm no other
  `StoreProvider` implementation wanted a `stop`.

## Scope confirmation

Cross-platform (no `process.platform` guard). No retry/backoff/delay around `rm`. No `.only`/`.skip`,
no weakened assertions. No refactor of the provider or node lifecycle beyond the quiesce path, its
one-line engine wiring, the optional interface method, and the test teardown alignment.
