----
description: A Sereus host integration test tears down its temp folder while the node is still writing files in the background, which intermittently crashes the test with a "directory not empty" error on Windows.
files: packages/taleus-sereus/src/node/host.test.ts, packages/taleus-sereus/src/store.ts, packages/taleus-sereus/src/node/host.ts
difficulty: medium
----

## Failing test

`packages/taleus-sereus/src/node/host.test.ts` — suite "two parties, each a node kept in its own folder",
the single test "form a tally, and a party restarted from its folder comes back holding it".

Reproduce with either:
- `yarn test` at repo root (surfaces in workspace `taleus-sereus`), or
- `yarn test src/node/host.test.ts` from `packages/taleus-sereus/`.

**The test assertions pass.** The suite is reported FAILED during `afterAll` teardown.

## Error output

```
● Test suite failed to run
  ENOTEMPTY: directory not empty, rmdir 'C:\Users\...\Temp\taleus-host-stmsFa\sam\blocks\tally-453770ae512bf4af24a398a6d688de93'
```

Second observed shape (different random temp dir, jan's side):
```
...\taleus-host-wbvljP\jan\blocks\tally-...\LqLqr4Y0gx3qkxgvXlePmuv546SVwLIfYJIXx7ZftpM
```

Two further symptoms fire on **every** run (confirmed live at HEAD `884ee73e`, even on runs where the
ENOTEMPTY does not surface):
- Jest: `Jest did not exit one second after the test run has completed.` / `asynchronous operations that
  weren't stopped in your tests` — i.e. open async handles outlive the test.
- Console warning from `src/store.ts:150`: `taleus-sereus: attaching <strand> failed: ...` — an `attach()`
  still in flight during/after teardown.

## Reproducibility note

The hard ENOTEMPTY is **timing-dependent (a race), not deterministic**. The original report
(`.pre-existing-error.md`, filed by `tallynet-formal-certificate-gated-balance`) saw it on two consecutive
runs. During this triage it did **not** reproduce across ~10 consecutive runs (5× isolated, 3× full sereus
suite, plus 2 others) on the same machine — but the two root-cause symptoms above (open handles + in-flight
attach at teardown) are present on **every** run. So the defect is standing and live; only its destructive
surfacing is intermittent. Do not treat a green local run as proof the race is gone — it must be reproduced
under load or with artificial teardown delay to be verified fixed (see Design constraints).

## Root-cause hypothesis

Teardown (`afterAll`, host.test.ts:73-76) does, per party: `engine.stop()` → `node.stop()` (via
`stopParty`), then `rm(home, { recursive, force })`. The race is that block-store writes under
`<party>/blocks/tally-.../` are **still in progress** when `rm` runs, so Windows `rmdir` hits a non-empty /
still-open-handle directory.

The in-flight work originates in the store provider's **fire-and-forget strand attach**: in
`CadreStoreProvider`'s constructor (`src/store.ts:149-154`) both the `strand:discovered` handler and the
initial `getDiscoveredStrands()` drain call `void this.attach(strand).catch(...)` — untracked promises.
`attach()` → `attachWhenWritable()` → `node.addStrand()` drives Optimystic block I/O to disk. Restarting
sam's party (`startParty(samDirs)` at host.test.ts:107) builds a fresh provider whose constructor re-attaches
sam's existing tally strand, kicking off block writes that can outlive the subsequent `node.stop()`.

Two candidate layers for the root fix:
1. **taleus-sereus (in-repo):** the store provider does not track its in-flight attaches, so nothing —
   neither `engine.stop()` nor the host — can await them before the folder is removed. Giving the provider a
   way to quiesce (await/cancel outstanding attaches, stop reacting to `strand:discovered`) that the host/
   engine stop path invokes would close the taleus-side contribution.
2. **cadre-core / Optimystic (sibling `../sereus`, `../optimystic`):** whether `node.stop()` is contracted to
   flush and release all block-store file handles before it resolves. If `node.stop()` already promises a
   full quiesce, then the leak is purely the untracked attach in (1); if it does not, the fix (or part of it)
   belongs upstream and this ticket should spawn a `blocked/` companion naming that external cause.

Start by instrumenting which writes are still open at `rm` time to decide between (1) and (2); (1) is
in-repo and should be attempted first.

## Suspect files

- `packages/taleus-sereus/src/store.ts:149-154` — fire-and-forget `void this.attach(...)` on
  `strand:discovered` and the initial discovered-strands drain; `attaching` map (line 135) already holds the
  promises but nothing awaits them at stop.
- `packages/taleus-sereus/src/store.ts:309-324, 344-354` — `attach()` / `attachWhenWritable()`, the path that
  drives `node.addStrand()` block I/O.
- `packages/taleus-sereus/src/node/host.test.ts:60-76` — `stopParty()` and `afterAll` teardown ordering.
- `packages/taleus-sereus/src/node/host.ts` — `startPartyNode` / node lifecycle; where a provider-quiesce
  hook would be wired into the stop path.

## Design constraints

- **No test-side workaround.** Do NOT make the fix a retry/backoff around `rm`, a `rm` with added delay, or
  anything that merely hides the race in the test. The test correctly asserts that stopping a party releases
  its folder; the fix must make `engine.stop()`/`node.stop()` actually leave no in-flight disk writes, so the
  subsequent `rm` is safe. (Per repo triage policy, loosening/retrying to green is forbidden.)
- **Do not skip, `.only`, delete, or weaken the test or its assertions.**
- The fix must be **verifiable** given the race is not reliably reproducible: add a deterministic repro first
  (e.g. an injected delay/hook so an attach is provably in flight at teardown, or a stress loop), confirm it
  reproduces ENOTEMPTY, then confirm the fix removes it AND clears the "Jest did not exit" open-handle warning
  on `host.test.ts`.
- Keep scope tight: the attach-tracking / quiesce path and its wiring only. No unrelated refactor of the
  store provider or node lifecycle.
- Cross-platform: the handle-release race is Windows-visible but the fix (draining in-flight async writes
  before stop resolves) is correct behaviour on every platform — do not guard it behind `process.platform`.

## Cross-cutting obligations

None triggered: no determinism edition bump, no byte-format vector, no golden fixture, no migration — this is
a lifecycle/teardown correctness fix with no on-disk format or protocol change.
