description: Produce and check in a reproducible result set showing how well the real protocol finds debt-clearing loops, as a companion to the existing payment-routing result set.
prereq: tallysim-clearing-discovery
files: packages/tallysim/experiments/found-vs-oracle/, packages/tallysim/src/cli/simulate.ts, packages/tallysim/docs/design.md
----

## Background

The simulator can now run the real route-discovery protocol in two modes: **payment** (can a payer reach a
distinct payee) and **clearing** (can a node find a circular loop of credit back to itself). The payment mode
already has a checked-in experiment under `packages/tallysim/experiments/found-vs-oracle/` — a fixed set of
sweeps, the committed CSV/JSON results, and a `regenerate.sh` that reproduces them byte-for-byte — which is how
the "how close does the decentralised protocol get to the all-seeing oracle" claim is pinned against
regressions.

The clearing mode (landed in `tallysim-clearing-discovery`) has the **capability** and unit/sweep tests but no
checked-in experiment. This ticket adds the clearing counterpart: a sweep set + committed results + a
`regenerate.sh`, so the clearing availability and found-loop-length numbers are pinned the same way payment's
are.

## What to build

- A sweep (or small set of sweeps) with `workload.kind: 'clearing'` over one or more topologies, varying the
  interesting axis — mean degree is the obvious one for loop availability, since a tree has no loops and a dense
  graph has them nearly everywhere. Seeds `[1, 2]` as the payment experiment uses.
- The committed result files (JSON-lines + CSV) and a `regenerate.sh` matching the payment experiment's shape,
  so the clearing numbers regenerate deterministically.
- A short paragraph in `docs/design.md` § Discovery simulation (alongside the payment "Found vs. oracle"
  write-up) describing what the clearing experiment measures: availability = `pFoundGivenExists`, and the
  `clearingCycleLength` distribution (the protocol's found loop length) against the oracle's shortest.

## Notes

`cli/simulate.ts` already drives any `SimSweepSpec` generically and picks up the clearing CSV columns
automatically (the runner branches on `workload.kind`), so this is an experiment-authoring + results pass, not
a code change. Keep the sweep small enough to regenerate in seconds per the oracle experiment's discipline
(route discovery is ~O(network) per query — don't sweep large N).
