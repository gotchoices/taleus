description: Add a test proving the trading simulator can make a payment that hops through two or more intermediaries, not just between direct neighbours — today only short, single-hop payments are exercised.
prereq: feat-tallysim-trading-driver
files: packages/tallysim/src/sim/trading-run.ts, packages/tallysim/src/sim/trading-run.test.ts, packages/tallysim/src/sim/route.ts
difficulty: medium
----

## What this is

The trading driver (`sim/trading-run.ts`) makes two kinds of payment:

- **repeat** — pay an existing direct tally partner, no route search; and
- **one-off** — pick a target at random and run real route **discovery** to find a path, which may cross
  several intermediaries (a multi-hop route).

The one-off path reuses the already-tested discovery + consensus machinery (`runQuery` +
`runLiftForOutcome`), so it is very likely correct. But **no test drives a one-off payment whose target is
two or more hops away through the trading driver's own code path** (`driveOneOff`). Every existing trading-run
test runs on a 2-entity network, where the only possible target is the payer's immediate neighbour — so the
route never fans out past one hop.

This matters because the long-run economic behaviour the whole trading-run chain is built to study
(credit capacity filling up and getting stranded *across* a network, recovered later by clearing) depends on
payments actually traversing multi-hop routes. The underlying discovery/consensus code is tested multi-hop
elsewhere (the consensus sweep runner's tests), but not *via* the trading driver.

## Why it's deferred, not urgent

The driver's one-off path is route-length-agnostic: `driveOneOff` draws a target, resets the trace, runs
discovery at `workload.depth`, and drives whatever plan comes back — it does nothing different for a 1-hop vs
a 3-hop route. So this is a **regression-coverage gap**, not a known defect. It is filed as `debt-` rather
than fixed inline because building a *reliable* multi-hop fixture is real work: the one-off target is drawn
from the driver's PRNG, so a test must either shape a network where every reachable target is multi-hop, or
assert on an aggregate ("some period emitted a `query-sent` event", i.e. a hop was queried) over a seed known
to produce fan-out. A rushed, seed-fragile assertion would be worse than none.

## What would close it

A trading-run test on a deliberately multi-hop topology (e.g. a line or ring of 6+ entities, `repeatShare: 0`
so every payment is a one-off) that asserts a genuine multi-hop route was driven through `driveOneOff` — for
example, at least one `query-sent` trace event fires (it only fires on a hop fan-out, never on the round-0
peer match a 2-entity network produces), and the resulting payment commits. Pin the seed and document why the
chosen network guarantees fan-out, matching the determinism discipline the existing trading-run tests use.
