description: A checked-in table of simulated-payment results is out of date — it still shows payments getting stuck that the code now closes out — so it needs to be regenerated from the current code.
prereq:
files: packages/tallysim/experiments/commit-vs-found/regenerate.sh, packages/tallysim/experiments/commit-vs-found/out/drop-sweep.csv, packages/tallysim/experiments/commit-vs-found/out/drop-sweep.jsonl, packages/tallysim/experiments/commit-vs-found/commit-vs-found.jsonl
difficulty: easy
----

## Background

`tallysim` ships a small experiment, **commit-vs-found**, whose committed output files (`out/*.{csv,jsonl}`
and the combined `commit-vs-found.jsonl`) are supposed to be byte-for-byte reproducible by running
`packages/tallysim/experiments/commit-vs-found/regenerate.sh` (a deterministic, seeded sweep, ~2 min).

The **drop-sweep** half of that output is stale. It was last regenerated at commit `4a2ff03`
(`tallysim-regenerate-experiment-csv`), which is an ancestor of the `tallynet-void-incomplete-promises`
work (review commit `efa2e8e`). That later ticket changed lift behaviour: when a party dies before
promising, a reachable voter now votes no-commit (`NC`) at the deadline and the lift **voids**, instead of
every promiser's credit staying stuck (`pending`) forever. The drop-sweep scenario (which drops commit-phase
messages and so produces incomplete promise sets) is exactly the case that behaviour change affects — but its
experiment fixtures were never regenerated, so the committed numbers still describe the old pre-void world.

Concretely, re-running `regenerate.sh` today rewrites the drop-sweep rows: `pendingCount` → 0,
`permanentlyPendingCount` → 0, `voidCount` and `voidReasons.voted-no-commit` become non-zero,
`recoveredTotal` rises, and `timeToSettleMs`/`creditHeldMsPerLift` pick up deadline-length settle times
(~605000 ms). The **refuser-sweep** half is already byte-identical (its lifts voided under the old code too),
so only the drop-sweep and the combined file move.

This is purely a data-regeneration task. No source code is wrong; the committed fixtures simply lag the
protocol. It was surfaced while validating `tallynet-per-node-consensus-limits-tests`, whose own change is a
no-op on these fixtures (per-node limits all default to today's constants) — that ticket deliberately did
**not** commit the regenerated data, to keep its diff free of unrelated behaviour drift.

## TODO

- Run `bash packages/tallysim/experiments/commit-vs-found/regenerate.sh 2>&1 | tee /tmp/regen.log` (it runs
  `yarn build` first; `dist/` is gitignored). Streams progress; ~2 min.
- Confirm the regeneration is the expected void-incomplete shift and nothing else:
  - `out/refuser-sweep.{csv,jsonl}` must stay **byte-identical** (unchanged in `git status`). If refuser-sweep
    also moved, a determinism regression crept in elsewhere — stop and investigate, do not commit.
  - `out/drop-sweep.{csv,jsonl}` and `commit-vs-found.jsonl` change in the void-incomplete dimension described
    above (pending → voided). Sanity-check a couple of rows match that story.
- Leave the regenerated files in place for the runner to commit (they now reflect current HEAD behaviour).
- No test or lint changes are needed; `yarn workspace tallysim test` already passes (it does not assert these
  fixtures, which is why the staleness went unnoticed).
