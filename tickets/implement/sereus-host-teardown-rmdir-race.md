----
description: When a Sereus party shuts down, background work that writes its tally files to disk is not waited for, so a test that deletes the party's folder right after shutdown can intermittently crash on Windows, and every run leaks async work past the test's end.
files: packages/taleus-sereus/src/store.ts, packages/taleus-sereus/src/node/host.ts, packages/taleus-sereus/src/node/host.test.ts, packages/taleus-core/src/api/types.ts, packages/taleus-core/src/api/engine.ts, packages/taleus-model/src/engine/session.ts
difficulty: medium
----

# Make a party's shutdown leave no in-flight disk writes

## What's wrong (confirmed during fix triage)

`CadreStoreProvider` attaches every strand the node offers through **fire-and-forget** promises that
nobody tracks or awaits. In its constructor (`store.ts:149-154`):

```ts
options.node.on('strand:discovered', ({ strand }) => {
	void this.attach(strand).catch(err => console.warn(`taleus-sereus: attaching ${strand.Id} failed:`, err))
})
for (const strand of options.node.getDiscoveredStrands().values()) {
	void this.attach(strand).catch(err => console.warn(`taleus-sereus: attaching ${strand.Id} failed:`, err))
}
```

`attach()` → `attachWhenWritable()` → `node.addStrand(config)` drives Optimystic block I/O to disk
under `<party>/blocks/tally-.../`. Nothing in the shutdown path waits for these promises:

- `engine.stop()` → `session.stop()` (`session.ts:283`) → the core engine's `close()`
  (`engine.ts:1448`) closes open `TallyStore`s (a no-op for the cadre store) and clears listeners —
  but **never touches the `StoreProvider`**. The `StoreProvider` interface (`types.ts:840`) has no
  lifecycle/stop method, so the provider's in-flight attaches run on, unawaited.
- `node.stop()` tears down strand instances the node already **registered** (`strandManager.stopAll()`),
  and `addStrand` throws once the node is no longer running — but an `addStrand` call that is *already
  in flight* when stop begins is a race: it can keep writing blocks while, or just after, the node stops.

On restart (`host.test.ts:107`, `startParty(samDirs)`) a fresh provider's constructor re-attaches
sam's existing tally strand, kicking off exactly this block I/O. The test's `afterAll`
(`host.test.ts:73-76`) then `rm`s the temp folder. When a block write is in flight at that moment,
Windows `rmdir` sees a non-empty / in-use directory → **`ENOTEMPTY`**. The crash is timing-dependent
(a race), which is why it does not reproduce on every run.

Two further symptoms fire on **every** run and are the standing, non-intermittent face of the same
defect (both reproduced live during triage; the "Jest did not exit … asynchronous operations that
weren't stopped" warning was confirmed on a passing run of `host.test.ts`):

- Jest: `Jest did not exit one second after the test run has completed.` — the untracked attach's
  promise chain (its `whenStrandWritable` wait and timer, started inside `attachWhenWritable`)
  outlives the test.
- `taleus-sereus: attaching <strand> failed: …` (`store.ts:150`) — an `attach()` still in flight
  during/after teardown.

### Second, contributing defect: the test bypasses the real stop path

Production (`packages/taleus-app/apps/cli/src/party.ts`, `stop()`) shuts a party down with
`await engine.stop()` then `await stopPartyNode(node)`. `stopPartyNode` (`host.ts:85`) is the
function built precisely for this: after `node.stop()` it calls `closeOpened()` to **close the
`FileRawStorage` block-store handles**, and it waits up to `settleMs` for the node's read caches to
release (`host.ts:76-96`; "two caches over one backing store", Optimystic 1.29).

The test's `stopParty` (`host.test.ts:60-63`) instead calls `party.node.stop()` **directly**,
skipping `stopPartyNode` entirely — so the block stores are never closed and the node is never given
its settle window, even though the test restarts a party over the same folder. This is a real
deviation from the production contract, not a cosmetic one; aligning it is part of the fix, **not** a
test-side workaround (it adds no retry/backoff/delay around `rm`).

## Root-cause decision: the fix is fully in-repo (taleus layer)

The triage question — layer (1) in-repo vs (2) upstream cadre-core/Optimystic — resolves to **(1),
entirely in-repo**:

- The untracked fire-and-forget attach is a taleus-sereus defect: nothing awaits it.
- cadre-core deliberately does **not** close the `FileRawStorage` handles on `node.stop()` (that is
  exactly why `stopPartyNode`/`closeOpened` exists in `host.ts`), and `addStrand` already throws once
  the node stops. So there is nothing to contract-change upstream; the in-repo attach-quiesce plus the
  correct use of `stopPartyNode` close the whole gap.

No `blocked/` companion is needed. Installed runtime is `@serfab/cadre-core@1.24.0` (published, not
the `../sereus` workspace).

## The fix

### Part A — give the store provider a quiesce, wired into engine stop

Add an optional lifecycle method to the `StoreProvider` contract and have the core engine call it on
`close()`, so `engine.stop()` quiesces the provider **before** `node.stop()` runs (teardown order is
always engine-then-node, in both the test and `party.ts`).

- `taleus-core/src/api/types.ts`: add `stop?(): Promise<void>` to `StoreProvider` with a doc comment
  ("Release anything the provider is doing of its own — in-flight attaches, event subscriptions — so
  the host can stop the node and remove its folder with nothing in flight. Absent: the provider holds
  nothing to release.").
- `taleus-core/src/api/engine.ts` `close()`: after closing the stores, `await this.env.store.stop?.()`.
  (`this.env.store` is the provider; `this.env` is already used throughout this class.)

In `CadreStoreProvider` (`store.ts`) implement `stop()`:

- Set a `stopped` flag and **remove the node event listeners** it registered in the constructor
  (`strand:discovered`, `strand:error`, `strand:started`) via `node.off(...)`, so no new attach
  starts after quiesce begins. (Keep references to the exact handler functions so they can be
  `off`'d — today they are inline closures; name them or store them.)
- Make the constructor's discovered-strand drain and the `strand:discovered` handler no-ops once
  `stopped` is set.
- **Await the in-flight disk-I/O phase of every attach**, then return.

Design care on what to await — this is the crux:

- The disk-writing work is `node.addStrand(config)` inside `attachWhenWritable` (`store.ts:344-354`).
  The subsequent `whenStrandWritable` is a **pure wait** (no new block writes) bounded by
  `firstSyncPatienceMs` (default **240 s**). `stop()` must **not** await that wait, or teardown would
  hang up to 4 minutes on a strand still syncing.
- So track the `addStrand` promise specifically (e.g. a `Set<Promise<unknown>>` the provider adds each
  `node.addStrand(...)` call to and removes on settle), and have `stop()` `await Promise.allSettled(...)`
  of those. That guarantees no `addStrand` is driving block I/O when `engine.stop()` returns; the
  following `node.stop()` → `stopAll()` then stops the now-registered instance and flushes it.
- Do not reject teardown on an attach that failed — `allSettled`, swallow.

### Part B — the test teardown uses the production stop path

- `host.test.ts` `stopParty`: replace `await party.node.stop()` with
  `await stopPartyNode(party.node)` (import it from `./index.js`, already exported). This closes the
  block-store handles and gives the node its settle window, matching `party.ts`. It is not a
  workaround: no retry, no delay around `rm`.
- Leave the `afterAll` `rm(home, { recursive, force })` exactly as-is (do **not** add retry/backoff/
  delay to it — forbidden by the ticket's design constraints).

## Verifying a race that is not reliably reproducible

A green local run is **not** proof the race is gone (triage saw ~10 consecutive clean runs while the
underlying symptoms were present on every one). Add a deterministic repro first, watch it fail, then
watch the fix clear it.

Preferred deterministic repro — a focused unit test of the quiesce (fast, no 9 s integration run), in
a new `packages/taleus-sereus/src/store.test.ts`:

- Build a stub `StrandNode` whose `getDiscoveredStrands()` returns one strand and whose `addStrand`
  returns a promise that resolves only when the test releases it (and records that it is in flight).
- Construct `cadreStoreProvider({ node: stub, sApp })`; the constructor's drain starts the attach.
- Assert that `provider.stop()` does **not** resolve while `addStrand` is unresolved, and **does**
  resolve once it is released — i.e. `stop()` genuinely awaits the in-flight launch. Assert that after
  `stop()`, a further `strand:discovered` emission starts **no** new `addStrand` (listener removed).

Integration check (the real ENOTEMPTY surface), in `host.test.ts`:

- Add an opt-in way to make an attach provably in flight at teardown — e.g. in the test, wrap the
  node's `addStrand` with a small artificial delay before delegating to the real one (the test
  constructs the node, so this needs no production seam). With the bug present this should reproduce
  `ENOTEMPTY` on teardown reliably (or across a short stress loop of the restart); with the fix it
  must not, and the "Jest did not exit" open-handle warning on `host.test.ts` must be gone.
- Keep any such delay wiring behind the test only; do not ship an artificial delay in `store.ts`.

## Scope / constraints

- Cross-platform: draining in-flight writes before stop resolves is correct on every platform — do
  **not** guard it behind `process.platform`.
- Keep scope tight: the attach-tracking/quiesce path, its one-line wiring in `engine.close()`, the
  optional interface method, and the test teardown alignment. No other refactor of the store provider
  or node lifecycle.
- Do not skip, `.only`, delete, or weaken `host.test.ts` or its assertions.
- No test-side workaround for `rm` (no retry/backoff/delay around it).

## TODO

### Phase 1 — provider quiesce + core wiring

- [ ] Add `stop?(): Promise<void>` to `StoreProvider` in `taleus-core/src/api/types.ts` with a doc comment.
- [ ] In `taleus-core/src/api/engine.ts` `close()`, `await this.env.store.stop?.()` after the stores close.
- [ ] In `store.ts`, name/store the three constructor event handlers so they can be `off`'d; add a `stopped` flag; make the discovered-strand drain and the `strand:discovered` handler no-op once stopped.
- [ ] In `store.ts`, track each in-flight `node.addStrand(...)` promise in a set (add on call, remove on settle); implement `stop()` to remove the node listeners and `await Promise.allSettled(...)` of the tracked launches, swallowing failures.

### Phase 2 — test teardown alignment

- [ ] In `host.test.ts`, import and use `stopPartyNode(party.node)` in `stopParty` instead of `party.node.stop()`; leave the `afterAll` `rm` untouched.

### Phase 3 — deterministic verification

- [ ] Add `packages/taleus-sereus/src/store.test.ts` with the stub-node quiesce test described above (stop() awaits the in-flight attach; no new attach after stop).
- [ ] Add an integration repro in `host.test.ts` (test-only delay wrapping the node's `addStrand`) that reproduces `ENOTEMPTY` before the fix and passes after; confirm the "Jest did not exit" warning is gone.

### Phase 4 — validate (stream output, never silent-redirect)

- [ ] `cd packages/taleus-sereus && NODE_OPTIONS=--experimental-vm-modules npx jest src/store.test.ts 2>&1 | tee /tmp/store.log`
- [ ] `cd packages/taleus-sereus && NODE_OPTIONS=--experimental-vm-modules npx jest src/node/host.test.ts 2>&1 | tee /tmp/host.log` — a few times; confirm no `ENOTEMPTY`, no `attaching … failed`, no "Jest did not exit".
- [ ] `yarn build` in `taleus-core`, `taleus-model`, `taleus-sereus` (type-check the new interface method and wiring); `yarn lint` the touched packages.
- [ ] Note: `jest`/`cross-env` is not on PATH via bare `jest`; invoke with `NODE_OPTIONS=--experimental-vm-modules npx jest …` (env var set inline, no `cross-env` binary needed).
