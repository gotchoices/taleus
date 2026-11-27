description: The checked-in results of the payment-simulation experiments can silently go out of date when the code changes, because nothing reruns them automatically. Add a cheap check that fails when they drift.
prereq:
files: packages/tallysim/experiments/README.md, packages/tallysim/experiments/*/regenerate.sh, packages/tallysim/jest.config.ts
difficulty: easy
----

## What's wrong

Each experiment under `packages/tallysim/experiments/` ships output that must equal what its `regenerate.sh` produces. Twice now a behaviour change (`tallysim-originator-driven-proceed`, `tallynet-void-incomplete-promises`) left the commit-vs-found data stale until a later ticket regenerated it (`tallysim-regenerate-independent-experiments` restored byte-identical output). The jest suite stays green while pinned data rots, because no test regenerates and diffs; a full sweep takes ~2 min.

## What to build

Pick one during planning:

- a pinned-hash test over a tiny fixed sub-sweep per experiment (a few queries, one seed) that jest can afford, updated deliberately when behaviour changes; or
- a root script (`yarn workspace tallysim check-experiments`) that runs every `regenerate.sh` and fails on a non-empty `git diff`, run by reviewers whenever a ticket touches `tallynet` or `tallysim/src/sim`.

Note the stale-`dist` hazard: `regenerate.sh` builds first because `tallysim` consumes `tallynet`'s gitignored `dist/` (see the `NOTE:` in `packages/tallysim/jest.config.ts`); any guard must build too.
