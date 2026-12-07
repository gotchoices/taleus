---
description: The trading simulation now throws away each payment's bookkeeping as soon as it is done, which keeps memory low — but no test checks that it still does this, so a future edit could quietly bring the hoarding back and nothing would notice.
files: packages/tallysim/src/sim/trading-run.ts, packages/tallysim/src/sim/real-entity.ts, packages/tallynet/src/testing/network.ts
---

## Background

The memory-release work (`debt-tallysim-trading-memory-release`, completed) made the trading driver evict each
lift's history the moment the lift is booked. Two eviction calls live in `trading-run.ts`:

- `ctx.sim.net.dropSession(found.sessionCode)` in `driveOneOff` — drops the session's discovery contexts from
  every node (plus the consensus nonce-map entries).
- `ctx.store.releaseLift?.(result.sessionCode, result.tallyPath)` at both commit sites (`classify`'s commit
  branch, `clearOnce`) — drops the lift's settled strand pledges and idempotency entries.

The eviction *primitives* are unit-tested (`dropSession`, `pruneSettled`, `releaseLift`). What is NOT tested is
that the driver keeps *calling* them.

## The gap

If a future refactor dropped either eviction call, nothing would fail:

- The byte-identity gate (`experiments/verify.sh`) would still pass — eviction removes only data nothing reads
  again, so outputs are identical with or without it.
- The memory regression surfaces only in a manual, out-of-band re-measurement (`--mem` on a trading run), which
  is not part of `yarn test` and is run deliberately by a human, not on every change.

So the ticket's entire deliverable — a flat memory curve — has no automated regression guard. This is debt, not
a bug: the code is correct today; the risk is silent regression later.

## What's needed (specification, not a plan)

A cheap automated assertion that a representative trading run leaves its stores empty (or near-empty) after the
run — i.e. that eviction actually happened end-to-end, not just that the primitives work in isolation.

The obstacle, and why this is backlog rather than inline: the run's store/network live inside `generatePeriods`
and are not exposed. The work includes a small design decision about the right seam — options a future
implementer should weigh:

- a test-only hook or return value from `generatePeriods` exposing final store/context sizes (e.g. a count of
  live `MemoryParticipantStore.contexts` across nodes and live `RealStrand` pledges after the run);
- or a spy/wrapper injected around the sim network so the test can assert `dropSession`/`releaseLift` were
  invoked once per discovery lift / per booked lift;
- or asserting the post-run invariant directly (contexts map empty for every completed session, no settled
  pledge retained).

Keep it in-suite and fast (small entity/period counts, like the existing trading-run unit tests) — it is a
wiring guard, not a memory measurement. Must not perturb the byte-pinned outputs.

## Not in scope

Evicting the consensus `MemoryTrxStore` (the residual grower) — that is a separate, scale-gated tripwire
already recorded in `trading-run.ts` § Memory release and `real-entity-scale/README.md`.
