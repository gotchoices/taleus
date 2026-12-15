description: Add unit tests for a few settlement-node behaviours that are written and believed correct but currently exercised by no test — the time-deadline evaluator's less-common shapes and a node that sits on more than one leg of the same payment.
prereq: implement-settlement-e2e-proof
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/src/settlement/node.test.ts, packages/tallynet/src/ruleset/catalog.ts
difficulty: medium
----

## Why

The settlement node (`packages/tallynet/src/settlement/node.ts`) was reviewed at the `review/` stage
of `implement-settlement-driver-advance`. The behaviour is correct by inspection and the existing unit
suite passes, but a handful of branches are covered by **no** test. They are grouped here as one
hardening ticket rather than left as a silent gap. None is a known defect — this is test debt, not a
bug.

"Settlement node" = one party's machine in a lift (a chain of credit promises that must all commit or
all void together). When a lift stalls, the node runs a rule-set-specific **driver** that tells it what
to sign next; a small on-node evaluator decides, among other things, whether a time deadline has passed
before the node will sign a deadline-gated fact.

## What is uncovered

- **The on-node deadline evaluator's less-common shapes.** The node walks the rule's deadline
  expression itself (it is the only party that holds a clock). Today only the single shape the
  `local-lift-l0` rule set uses — "now is at or after `expiry + grace`" — is tested. Untested:
  - the "now is *before* a time" comparison (no catalog rule set uses it yet, so it needs a small
    synthetic rule set to exercise);
  - the `and` / `or` / `not` combinations of time clauses (the `local-lift-l0-seek-first` rule set has
    an `and(after(…), or(…))` deadline — a good vehicle, but note that in a 2-party lift the payee has
    no outgoing leg, so the `or` clause reads false there; a 3-party fixture is needed to make the
    `or` branch actually decide something);
  - the deadline arithmetic's subtraction fold and its "parameter not supplied, fall back to the rule
    set's declared default" path (the default path is used incidentally by the existing grace test, but
    never asserted on its own).
- **A node on more than one leg of one lift.** The release path iterates every leg the node sits on
  and releases each independently, but every existing test puts the node on a single 2-party leg. A
  circular 3-party lift where one member sits on two legs would exercise the multi-leg loop (needs a
  committed circular-lift fixture with real signatures — the `liftContext` builder suite already builds
  the circular topology, so the fixture is half-built there).
- **The deadline evaluator's binding surface.** When the node hands a non-time sub-clause back to the
  shared evaluator, it passes only the tally and signer bindings, not the `arc` / slot bindings that
  the licence validator would pass. No catalog rule set's deadline clause references `arc`/slot, so
  this is currently moot; a test (or an explicit decision that deadline clauses may never reference
  them) would nail it down.

## Out of scope

The recovery loop's backoff schedule, give-up/abandon path, and post-expiry storm guard are **not** part
of this ticket — they are exercised end-to-end by `implement-settlement-e2e-proof` (hence the `prereq`,
so this lands after that proof and does not duplicate it). This ticket is unit-level only.
