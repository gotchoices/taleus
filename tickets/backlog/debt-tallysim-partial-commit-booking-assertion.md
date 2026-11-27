description: When a simulated payment only partly goes through — some parties commit, others are left hanging — the code already books just the committed part correctly, but no test actually checks the resulting balances, so a future change could silently book the wrong parties and go unnoticed.
prereq:
files: packages/tallysim/src/sim/consensus-runner.ts, packages/tallysim/src/sim/ledger.ts, packages/tallysim/src/sim/consensus-runner.test.ts, packages/tallysim/src/sim/ledger.test.ts
difficulty: medium
----

## Background

A committed lift is booked into the two parties' own per-node ledgers by `bookCommittedLift`
(`sim/consensus-runner.ts`). It re-queries **each** distinct route node's own consensus outcome and hands those
verdicts to `bookCommit` (`sim/ledger.ts`), whose per-hop gate books a hop **only when both its endpoints
reached `commit`**. On a *partial* commit — where a lift settles but some route members are left stranded
(`pending`) — this books only the committed prefix and leaves the stranded hops' balances untouched.

## Why this is a gap (and what is already covered)

During review of `tallysim-persistent-nodes-tests-and-docs` the partial path was instrumented and confirmed to
**run correctly end-to-end through real consensus**. The reproducing scenario already exists in the suite:
`runConsensusSweep — … completion cliff` (`consensus-runner.test.ts:213`), i.e. `line(6)`,
`nonRelayerFraction 1/6`, `contactPoints: false`, `consensusSeed 0`, `seed 1`. Observed partial bookings there:

- route `[4,3,2,1]`, outcomes `4=commit, 3=commit, 2=pending, 1=pending` → books only tally `[3]`.
- route `[0,1,2,3,4]`, outcomes `0,1,2,3=commit, 4=pending` → books only tallies `[0,1,2]`.

So the path is **executed** (a crash or a bounds/disagreement assertion fire would fail that test), and the unit
test `bookCommit — the both-committed gate` (`ledger.test.ts:108`) asserts the gate books the correct prefix for
a **hand-driven** `committed` predicate.

What is **not** asserted: that the *end-to-end* path (`bookCommittedLift` re-querying real per-node outcomes and
feeding `bookCommit`) books the correct prefix **into the ledgers**. The completion-cliff test asserts only
completion/recovery *metrics*, never ledger balances. A regression that mis-gated a hop (e.g. keyed the gate on
the payer alone instead of both endpoints) would still keep the two mirrored entries in agreement and stay in
bounds, so it would book the **wrong** prefix silently — uncaught by any current test.

## What to build

A focused test that drives a genuine partial commit through the real sweep and **asserts the ledger outcome**:
each committed-prefix tally moved by the lift amount with its two mirrored entries in agreement, and each
stranded tally left at its pre-lift balance. This needs a small **testability affordance** — the per-node
ledgers and `bookCommittedLift` are currently private to `runConsensusQueries`. Options (pick during planning):

- Have the sweep expose, per run, the final per-node ledger balances (or the set of booked tally indices per
  committed lift) on a test-only hook or the run record, and assert on it; **or**
- Export `bookCommittedLift` (and a way to build the sim + ledgers for one run) so a test can drive one partial
  lift and read the ledgers directly, using the reproducing scenario above.

Prefer whichever keeps production surface minimal. Keep it deterministic and self-documenting in the style of
`consensus-runner.test.ts` (re-derive the stranded node from the same compiler the runner uses).

## Out of scope

The projection→discovery integration (a committed lift's depletion reaching the next query) is already covered
by `runConsensusSweep — committed lifts deplete capacity for the next query` (`consensus-runner.test.ts`), added
in the review of `tallysim-persistent-nodes-tests-and-docs`.
