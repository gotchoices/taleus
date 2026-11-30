description: Nothing automatically checks that the simulator's checked-in experiment results still match the specs they were generated from, so committed data can silently drift out of date.
files: packages/tallysim/experiments/commit-vs-found/, packages/tallysim/experiments/found-vs-oracle/, packages/tallysim/experiments/route-existence/, packages/tallysim/experiments/*/regenerate.sh
difficulty: medium
----

# Guard: every committed experiment spec regenerates byte-identically

The `tallysim` package checks in the *results* of several experiments alongside the specs that produce them.
Each experiment folder under `packages/tallysim/experiments/` has a `regenerate.sh` that re-runs its committed
spec(s) through the relevant CLI and (re)writes the committed `out/*.{jsonl,csv}` plus a combined artifact. The
whole pipeline is deterministic (seeded network / workload / conditions / identity streams), so a regenerate is
expected to reproduce the committed bytes exactly.

Today that invariant is enforced only by a human running `regenerate.sh` and eyeballing `git diff`. Nothing in
the test suite or CI asserts it. Two ways the committed data can silently go stale:

- A code change alters simulator output but the committed `out/` files are not regenerated — the prose analysis
  in the experiment READMEs and `docs/design.md` then describes numbers that no longer match the data on disk.
- A spec is edited (or deleted) and its result files are not regenerated to match.

The second case just happened in the `tallysim-fast-entity` work: the hostile **refuser sweep** spec and its
`out/` files were deleted because the fast entity no longer declares the `bad-actors` capability, and the sweep's
*finding* now lives only as prose in `experiments/commit-vs-found/README.md` and `docs/design.md`, flagged as
"moved to `feat-tallysim-taleus-tier`". There is no machine-checkable link that makes 9.4 actually re-add it; if
9.4 does not, the refuser analysis is quietly lost.

## What this ticket is

A guard that keeps committed experiment data honest. Candidate shape (the planner picks one):

- A test (or CI step) that runs each experiment's `regenerate.sh` into a temp dir and fails if the output differs
  from the committed files. This is the strongest guard but adds a few minutes of wall-clock — it may belong in
  CI rather than the per-commit `yarn test` (the regenerate runs are ~1–2 minutes each and drive the real
  consensus engine), so decide where it runs.
- Or a lighter check that every `specs/*.json` has a corresponding up-to-date `out/` entry and is listed in its
  `regenerate.sh` `SPECS=(…)`, catching the "spec added/removed without regenerating" case without a full re-run.

## Use case

A maintainer changes simulator behaviour, or edits/adds/removes an experiment spec, and finds out immediately —
from a failing check, not from a reader months later noticing the README's numbers do not match the `.jsonl` on
disk. Scope is the `tallysim` experiment folders only; it does not touch the simulator engine itself.
