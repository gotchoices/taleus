description: A Sereus party now finishes its background disk writes before shutdown returns, so stopping a party and deleting its folder no longer races a live write (which intermittently crashed a test on Windows and leaked async work past every test's end).
files: packages/taleus-core/src/api/types.ts, packages/taleus-core/src/api/engine.ts, packages/taleus-sereus/src/store.ts, packages/taleus-sereus/src/store.test.ts, packages/taleus-sereus/src/node/host.test.ts
difficulty: medium
----

# Complete: a party's shutdown leaves no in-flight disk writes

## What shipped

The cadre store provider (`CadreStoreProvider`, `packages/taleus-sereus/src/store.ts`) attaches every
strand the node offers through a fire-and-forget promise whose disk-writing step (`node.addStrand`)
nothing used to await. A party stopped and its folder removed could therefore race a live write
(Windows `rmdir` → `ENOTEMPTY`), and the attach's promise chain outlived each test (Jest open-handle
warning). The fix makes the provider quiesce before the host stops the node:

1. **New optional lifecycle method** `StoreProvider.stop?(): Promise<void>` on the store contract
   (`taleus-core/src/api/types.ts`). Optional, so providers that hold nothing need not implement it.
2. **The core engine calls it on close.** `TaleusEngine.close()` awaits `this.env.store.stop?.()`
   after the per-tally stores close. Teardown order is engine-then-node everywhere
   (`EngineModel.stop` → `session.stop` → `engine.close` → `store.stop`, then the node stops), so the
   provider is drained before `node.stop()`.
3. **The provider implements the quiesce.** The three constructor event handlers became named arrow
   fields so `stop()` can `node.off(...)` the exact functions; a `stopped` flag makes `onDiscovered`
   no-op once set; every `node.addStrand(...)` launch is tracked in a `Set` and `stop()` awaits
   `Promise.allSettled([...launches])` after removing the listeners. It deliberately tracks only the
   `addStrand` (block-writing) phase, not the `whenStrandWritable` wait that may follow it — that wait
   writes no blocks and is bounded by `firstSyncPatienceMs` (default 240 s), so draining it in
   teardown would hang for minutes on a syncing strand.
4. **Test teardown uses the production stop path.** `host.test.ts` `stopParty` now calls
   `stopPartyNode(party.node)` (closes the block-store handles and gives the node its settle window),
   matching `apps/cli/src/party.ts`.

## Review findings

Reviewed the implement diff (commit `9a3b6400`) with fresh eyes against the live code, then re-verified.

**What was checked and confirmed sound:**
- **Teardown order, test and production.** `EngineModel.stop` (`taleus-model/src/engine/index.ts:62`)
  → `session.stop` (`session.ts:288`) → `engine.close` (`engine.ts:1460`) → `store.stop`. Production
  CLI stops engine then node (`packages/taleus-app/apps/cli/src/party.ts:75-76`); the test's
  `stopParty` mirrors it. The provider is drained strictly before `node.stop()`. ✓
- **The `addStrand`-only / `whenStrandWritable`-not split (the design crux).** Reasoning holds:
  tracking the sync wait would let teardown hang up to 240 s; that wait writes no blocks. The residual
  risk (a `whenStrandWritable` still pending when `node.stop()` runs) is a pure wait, not a block
  write, and the integration repro drives the attach straight to writable so the path isn't exercised
  in teardown. Thoroughly documented at the `tracked()` site. Accepted as the one acknowledged gap.
- **Listener removal is exact** (named arrow fields `off`'d by identity), **`allSettled` swallows a
  failed attach** so teardown never rejects, and the **`launches` Set self-cleans** on settle (no
  unbounded growth). ✓
- **No other production `StoreProvider` wanted a `stop`.** The only two implementations are the cadre
  provider (the only one driving real disk I/O) and `MemoryStoreProvider`
  (`taleus-core/src/api/store-memory.ts`), which holds nothing. The optional method means the memory
  provider and the model's fixtures needed no change. ✓

**Found, no action needed (with reasons — not "looks good"):**
- **Combined-run worker warning (handoff invited a second opinion).** Ran `store.test.ts` and
  `host.test.ts` together under `--detectOpenHandles`: 6/6 pass and **zero open handles reported**,
  no `ENOTEMPTY`, no `rmdir`/`TCPWRAP`/`ECONNRESET`. Confirms the parallel-worker "failed to exit
  gracefully" message is a libp2p socket / worker-pool artifact of the integration suite, **not** a
  leak this change introduced (the change only *adds* awaiting). No finding.
- **Dead-code `if (this.stopped) break` in the constructor drain (`store.ts:177`).** Genuinely
  unreachable — `stop()` cannot interleave the synchronous constructor. Kept: it was mandated by the
  implement ticket for symmetry with `onDiscovered`'s guard (the real guard), is harmless, and keeps
  the "both no-op once stopped" invariant uniform for a future reader. Reviewed and deliberately left
  as-is rather than churned.

**Tripwires (recorded, not filed as tickets):**
- **Passthrough `StoreProvider` test wrappers drop the optional `stop`** — `wrapProvider`
  (`taleus-core/src/api/engine.test.ts`) and `unreadable`/`lateJoin`
  (`taleus-model/src/engine/engine.test.ts`) forward `list`/`open`/`create`/`join` only. Currently
  **unreachable**: both live in packages that cannot import the cadre provider (dependency direction)
  and only ever wrap `MemoryFabric`, which has no `stop`. If a future test in a package that *can*
  import the cadre provider reuses this passthrough shape over it, teardown quiesce would be silently
  skipped and the rmdir race would return undetected. Parked here as knowledge; no code site in this
  diff to tag, and tagging unreachable test code would be clutter.
- The implementer's own `NOTE:` at `host.test.ts` (the `entered >= 1` assumption — a restart that
  re-attaches via `addStrand`) remains at its site. Still valid.

**Tests / lint / build (run from `packages/taleus-sereus`):**
- `store.test.ts` 4/4, `host.test.ts` 2/2, combined 6/6 with `--detectOpenHandles` (no open handles).
- `yarn lint` clean; `yarn build` clean in `taleus-core` and `taleus-sereus`.
- **Not run:** `strands.test.ts` (very slow, multiple real formations). Reasoned safe — it reaches the
  new `stop()` via `afterAll`'s `engine.stop()`, by which time all attaches have long settled so
  `allSettled([])` resolves instantly. Deferred to a full `yarn test` by CI / a human, per the slow-
  suite guidance.

No pre-existing test failures surfaced. No `.only`/`.skip`, no weakened assertions, no retry/backoff
around `rm`, no `process.platform` guard.
