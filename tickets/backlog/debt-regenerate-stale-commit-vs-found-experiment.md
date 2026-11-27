description: The checked-in results for one payment-simulation experiment no longer match what the current code produces, because a past change altered behaviour without rerunning the experiment — and nothing automatically catches that kind of drift.
prereq:
files: packages/tallysim/experiments/commit-vs-found/commit-vs-found.jsonl, packages/tallysim/experiments/commit-vs-found/out/refuser-sweep.jsonl, packages/tallysim/experiments/commit-vs-found/out/refuser-sweep.csv, packages/tallysim/experiments/commit-vs-found/out/drop-sweep.jsonl, packages/tallysim/experiments/commit-vs-found/out/drop-sweep.csv, packages/tallysim/experiments/commit-vs-found/regenerate.sh, packages/tallysim/experiments/README.md
difficulty: easy
----

## What's wrong

`packages/tallysim/experiments/commit-vs-found/` ships checked-in result data (`commit-vs-found.jsonl` plus
the per-sweep `out/*.jsonl` and `out/*.csv`) that is meant to be the deterministic output of
`regenerate.sh`. It no longer is: re-running `regenerate.sh` against current source produces materially
different numbers (commit/void counts and per-lift message counts shift across the refuser and drop sweeps).

The checked-in data is therefore **stale** — it describes an older version of the consensus/lift behaviour, not
the code in the tree today.

## Root cause (verified)

The data was last regenerated at commit `4a2ff03` (`tallysim-regenerate-experiment-csv`). The later ticket
`tallysim-originator-driven-proceed` (`2a29b04`) changed the lift-drive behaviour in
`packages/tallysim/src/sim/consensus-harness.ts` (the originator now mints and signs its own record instead of
a god-view `buildLift`) **without** rerunning `regenerate.sh`, so the pinned data went stale and stayed that way.

This was confirmed during review of `tallysim-voters-from-nominations-harness` by building both the base of that
ticket (`c308936`) and its tip in isolation and regenerating: the committed data already differed from
base-source output, and the two source versions produced **byte-identical** experiment output — i.e. the
voters-from-nominations change preserves outcomes exactly, and **all** the drift predates it. So this is not that
ticket's regression; it is leftover debt from `originator-driven-proceed`.

## What to do

- Run `packages/tallysim/experiments/commit-vs-found/regenerate.sh` (≈2 min; it does its own `yarn build` first,
  which is topological so it rebuilds `tallynet` too — important, see the stale-dist note below) and commit the
  refreshed `commit-vs-found.jsonl` + `out/*`. Confirm the refreshed data is a sensible consequence of the
  originator-driven-proceed behaviour (a reviewed, intended change), not a regression, before committing.
- Audit the sibling experiments for the same staleness: `found-vs-oracle/` and `route-existence/` are
  **discovery-only** (no consensus drive) so should be unaffected by the consensus-harness change, but confirm by
  regenerating and diffing rather than assuming.
- **The real systemic gap:** nothing automatically catches this drift. The jest suite passes green while the
  pinned data rots, because no test regenerates-and-diffs (the full sweep is ~2 min — too slow for a unit test,
  hence it is a manual/CI step today). Decide and implement a guard: either a CI job that runs each
  `regenerate.sh` and fails on a non-empty `git diff`, or a lighter-weight pinned-hash check over a tiny fixed
  sub-sweep that a jest test *can* afford. Without a guard, every future behavioural change silently restales the
  pinned data.

## Note: the tallynet stale-dist footgun applies here too

`regenerate.sh` runs `yarn build`, which rebuilds `tallynet`'s gitignored `dist/` that `tallysim` consumes via
package `exports`. If you regenerate by hand without that build, you will pin data generated against a stale
`tallynet` dist. See the `NOTE:` in `packages/tallysim/jest.config.ts` for the same hazard in the test path.
