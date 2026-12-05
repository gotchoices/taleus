description: Add a test proving the slow, realistic simulator and the fast simulator agree end-to-end when a circular credit swap actually completes — today they are only compared on the single-step move, never on a full loop.
prereq: feat-tallysim-trading-clearing
files: packages/tallysim/src/sim/real-entity.ts, packages/tallysim/src/sim/real-entity.test.ts, packages/tallysim/src/sim/trading-run.ts, packages/tallysim/src/sim/trading-run.test.ts
difficulty: medium
----

## What this is

The simulator has two interchangeable tally stores: a **fast** one (`sim/ledger.ts`, plain in-memory
arithmetic) and a **real** one (`sim/real-entity.ts`, which drives the actual signed-strand machinery). Many
behaviours are checked for *parity* — the two stores must produce byte-identical balances for the same run —
so experiments can use the fast store for speed and trust it matches the real protocol.

The clearing tier (`feat-tallysim-trading-clearing`) added a new store operation, `TallyStore.settle` (a
direct balance move outside any lift — the stand-in for a direct chit), used by both the clearing relay
margin and the call-due sweep. That operation **is** covered for parity at the store level: the same
signed-arithmetic settle is asserted on both the fast store (`ledger.test.ts`) and the real store
(`real-entity.test.ts`), including the endpoint, bounds, and fractional-amount guards.

What is **not** covered is a full committed clearing lift driven end-to-end on the *real* store. The existing
real↔fast parity fixture is a 2-entity pair, where no clearing loop can form (every clearing attempt there is
`no-loop`), so the parity run exercises the new path only trivially. A 3-entity triangle (the shape
`trading-run.test.ts` already uses for the fast store) run through the real store would prove that a real
committed clear — the circular lift's booking **plus** the relay-margin reverse settles **plus** the call-due
sweep — lands on exactly the balances the fast store produces.

## Why it's deferred, not urgent

The risk is low: the real store's `settle` is already parity-tested in isolation, the circular consensus path
itself is real-entity-tested (`real-entity.test.ts` circular lifts), and the fast-store triangle clearing is
fully hand-verified. So a divergence would require the *composition* of already-matching pieces to differ —
unlikely but not impossible (e.g. bigint vs number rounding interacting with the per-hop `i·fee` margin on a
longer loop). This is regression-coverage hardening, not a known defect.

It is `debt-` rather than fixed inline because a real-store triangle fixture is real work: the real store
needs identity/consensus wiring per entity, and the test must assert balance-by-balance equality against the
fast run over the same seed, matching the determinism discipline the trading-run tests already use.

## What would close it

A parity test that runs the `triangleSource` fixture (or an equivalent 3-entity loop) through **both** stores
for a few periods with a non-zero relay margin and a call-due policy that fires, and asserts the per-tally
settled balances (and the period metrics) are identical across the two. Pin the seed; document why the
topology guarantees a committed clear so the test is not seed-fragile.
