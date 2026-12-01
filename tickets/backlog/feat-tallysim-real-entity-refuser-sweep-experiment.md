description: The fast payment engine has a saved experiment showing how fast payments stall as more participants refuse to cooperate; the real engine does not yet have the equivalent, so we only have a unit-test spot-check of that behaviour, not the full curve.
files: packages/tallysim/experiments/commit-vs-found/, packages/tallysim/src/sim/consensus-runner.test.ts, packages/tallysim/docs/design.md
difficulty: medium
----

## Background

The tallysim simulator can run a payment search through two interchangeable "entity"
implementations: a deliberately-simplified **fast** stand-in, and the **real** one backed by the
actual `taleus-core` accounting code. Some scenarios — in particular *refusers* (participants that
agree to a payment and then decline to sign) — are only answerable by the real entity; the fast
entity's capability gate refuses them.

There is a checked-in **experiment** under `packages/tallysim/experiments/` for the fast entity's
cooperative degradation: as the network drops more messages, found routes void at the deadline, and
the experiment records a byte-pinned curve (with a `regenerate.sh` and a README). The **refuser**
sweep — how the probability that a found route actually commits falls as the fraction of refusing
participants rises — used to live alongside it, but moved to the real entity when the capability gate
landed.

## The gap

Closing out the parent feature (`feat-tallysim-taleus-tier`) left the refuser sweep pinned only as a
**unit-test floor property**: `consensus-runner.test.ts`'s `runConsensusSweep — real-entity bad-actor
+ voter sweeps` suite drives a single refuser fraction (`1/6`) and asserts that a refuser on a taken
route produces a clean `refused-promise` void and that the cooperating-completion metric stays a
well-formed fraction in `[0, 1]`. That pins the *mechanism*, but there is **no checked-in experiment**
reproducing the full `0 → 50 %` refuser-fraction curve on the real entity, the way the fast entity's
drop-fraction sweep is reproduced. `docs/design.md` § *Commit vs. found* documents this gap honestly.

The earlier (fast-entity, pre-gate) observation was: refusers void found routes faster than linearly,
with the commit-given-found probability falling from `~1.00` to `~0.05` across `0–50 %` refusers, and
every non-commit a clean `refused-promise` void. That observation is now unverified on the real
accounting engine.

## What this ticket is

Add a real-entity refuser-fraction sweep **experiment** parallel to the existing fast-entity
drop-fraction sweep: a runner that sweeps `consensus.refuserFraction ∈ {0 … 0.5}` on the real entity,
records the commit-given-found curve and the void-reason breakdown, and a byte-pinned README +
`regenerate.sh` matching the conventions of the other experiments under
`packages/tallysim/experiments/`. When it lands, update `docs/design.md` § *Commit vs. found* to point
at the reproduced curve instead of naming the gap.

This is optional analysis coverage, not a defect: the mechanism is already asserted by the unit test
above, and no behaviour is wrong. It exists to bring the real entity's experimental coverage to parity
with the fast entity's.
