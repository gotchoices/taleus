description: A TallyNet settlement node can do the same money step twice — set value aside twice, or release it twice — when its own timers fire while the host is handing it a message for the same payment, because nothing inside the node keeps one payment's work in single file.
architecture: packages/tallynet/docs/integration.md#-3-ports-the-host-supplies
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/docs/integration.md, packages/tallynet/src/reference-host/per-code-queue.ts, packages/tallynet/src/reference-host/member-host.ts
repro: static
----

Found by the integration dry run (`tallynet-reference-host`, question log items 14 and 22), from reading
`src/settlement/node.ts`; not yet reproduced.

## The defect

The guide (§ 3 *Idempotence and ordering*) makes the host serialize every call into the node per
`transactionCode`, because `ingest`/`advance` read, merge and save across `await`s. But the node starts
work for a lift on its own, outside any host queue:

- a driver deadline timer runs `advance` (node.ts ≈ 1220–1227);
- a recovery timer runs `onRecoveryTick` → `pullFacts` → `ingest(reply, peer)` → `advance` and a forced
  push (≈ 1270–1316);
- `start` and `abort` call `ingest` internally (≈ 565, 639), and `start` keeps running `advance` after
  its push has told peers the code — so a peer's reply can be ingested concurrently (item 22).

The node holds no lock of its own. Each money step is check-then-act across `await`s: the promise hold
checks "already signed" (≈ 821) and holds (≈ 1049); a release reads the lock (≈ 1096), calls the host's
`release` (≈ 1132), then writes the lock (≈ 1138). A timer `advance` interleaving with a queued `ingest`
can therefore call `resource.promise` twice, or `resource.release` twice for one tally.

It never shows in the in-repo tests because `MemorySettlementStore` settles in microtasks only, so each
`ingest` runs to completion before a timer can interleave. A durable store with real I/O (the engine's)
opens the window. The reference host's `per-code-queue.ts` NOTE records that it cannot wrap the node's
own re-entry.

## Expected

One lift's work is single-file no matter who starts it — host call, driver timer, recovery timer. The
natural site is the node itself (a per-`transactionCode` chain around its public entry points and timer
callbacks, with internal nested calls unlocked), which would also retire the host's ordering duty in § 3.
Watch for nested re-entry (`start` → `ingest` → `advance`; recovery → `pullFacts` → `ingest`) and for a
recovery tick awaiting a pull on a virtual timer while holding the lift's turn.

Confirm first: a test with a store whose operations each cross a macrotask (or a deferred promise the
test releases by hand) and a driver timer due while an `ingest` is mid-save, asserting `promise` and
`release` each run once per tally.

## Second arm — work that outlives `dispose()` (dry-run question 72)

Same site, same cause: the node's own async continuations run with no gate. Found by
`tallynet-dry-run-restart` (reference host, `reference-network.ts` `crash` NOTE), `repro: static`.
`dispose()` clears the driver and recovery timers, but a recovery tick already awaiting `pullFacts` resumes
when the reply lands: `onRecoveryTick` goes on to `ingest` the reply, `advance` (which can call the host's
`resource` hold), push, and `scheduleRecoveryTick` — re-arming a timer on a node `dispose()` was meant to
have silenced. Under `realClock` that is a clean shutdown that leaves a timer holding the process open; in a
takeover (`tallynet-dry-run-takeover`) or an in-process restart it is a discarded instance writing into the
store and hold its successor now owns.

Expected: a disposed node is inert — whatever entry point or continuation the per-lift chain above wraps
checks it first, so a late reply is dropped (traced or logged once) and nothing re-arms. A test: dispose
while a recovery pull is in flight on the `VirtualClock`, let the reply land, assert no trace, no hold call
and `pendingTimers` 0.
