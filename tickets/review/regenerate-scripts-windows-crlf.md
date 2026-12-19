description: Finished the Windows fix for the tallysim experiment byte-stability check — a repo config file now forces consistent line endings on these experiment files so Windows git stops reporting false "changed" results, and the check has been confirmed to pass cleanly on Windows.
files: packages/tallysim/experiments/.gitattributes (new), packages/tallysim/experiments/*/out/*.jsonl, packages/tallysim/experiments/*/out/*.csv, packages/tallysim/experiments/*/*.jsonl (combined files), packages/tallysim/experiments/*/regenerate.sh, packages/tallysim/experiments/verify.sh
----

## What this closes out

Prior ticket (`regenerate-scripts-windows-paths`, already landed) fixed a crash in each experiment's
`regenerate.sh` on Windows Git Bash (a mangled path from interpolating a POSIX path into a Node
one-liner). After that fix, `experiments/verify.sh` ran end-to-end on Windows but falsely reported
every byte-stable experiment except `voter-set-policy` as `DRIFT` — not a real data mismatch, but a
line-ending mismatch: this machine's `core.autocrlf=true` plus the repo having no `.gitattributes`
meant git checked out the committed `.jsonl`/`.csv`/`.sh` files as CRLF, while the simulator (plain
Node `fs` writes) always produces LF. `cmp -s` then reported every line as different even though the
content was identical once line endings were normalized out (confirmed directly for `route-existence`
before making any change).

## What changed

Added `packages/tallysim/experiments/.gitattributes`:
```
*.jsonl text eol=lf
*.csv text eol=lf
*.sh text eol=lf
```

This forces LF checkout for these three file types under `experiments/`, regardless of the cloning
machine's `core.autocrlf`. Scoped to this directory only — a repo-wide line-ending audit was
explicitly out of scope (a spot check showed ~2300 of this repo's ~2500 tracked text files sit on disk
as CRLF on this Windows machine purely from local git config; that's a separate, much bigger concern,
noted here for visibility but not acted on).

Then refreshed the already-checked-out working-tree copies under `experiments/` so they pick up LF
*now* (adding `.gitattributes` alone only changes behavior for future clones/checkouts, not files
already sitting in the tree). A plain `git checkout -- packages/tallysim/experiments` turned out to be
a no-op here — git's checkout has a fast path that skips rewriting a file it considers already
unmodified, so the CRLF bytes were untouched. What worked: delete the tracked files from the working
tree (`git ls-files -z packages/tallysim/experiments | xargs -0 rm -f`), then
`git checkout -- packages/tallysim/experiments` to force a full fresh write under the new attributes.
`git check-attr -a` confirmed `eol: lf` was being applied throughout; a full scan after the forced
checkout found zero `\r` bytes remaining in any `.jsonl`/`.csv`/`.sh` under `experiments/`.
`git status --porcelain` stayed clean the whole time (nothing here was ever uncommitted work; only the
new `.gitattributes` is untracked) — confirming the index content never changed, only the working-tree
line-ending representation.

## Verification performed

Ran `packages/tallysim/experiments/verify.sh` to completion (streamed, not silently redirected, per
its own header comment). Actual wall-clock on this machine was noticeably longer than the ticket's
estimate of ~5-7 min — closer to ~20 minutes total (the `voter-set-acceptance` and `voter-set-policy`
experiments, each sweeping uniform/scalefree networks at 100/1000/10000/profiled scale, dominate; a
first attempt was killed by the harness's background-task time limit partway through the last
experiment and had to be re-run with a longer budget — not a sign of anything wrong, just a slow box).

Final result:
```
[verify] PASS — all 7 byte-stable experiments reproduce byte-identically:
           - commit-vs-found
           - found-vs-oracle
           - late-commit-rate
           - route-existence
           - trading-year
           - voter-set-acceptance
           - voter-set-policy
```
Zero `DRIFT` entries, exit code 0. `git status --porcelain` confirmed clean afterward except for the
one new `.gitattributes` file.

## Suggested review checks

- Confirm `packages/tallysim/experiments/.gitattributes` is the only change (`git status`/`git diff`
  against the base commit) — this ticket should not have altered any committed file content, only
  working-tree line-ending representation on this machine.
- Spot-check that `.gitattributes` itself is LF (it is — verified with `od -c`).
- If reviewing on a non-Windows machine, `core.autocrlf` is likely unset/false there already, so this
  bug may not reproduce locally; the fix is still correct and necessary for Windows contributors/CI.
- The repo-wide CRLF situation (the ~2300 other files affected by local `core.autocrlf` with no
  repo-wide `.gitattributes`) is a known, intentionally out-of-scope gap — not something this ticket
  should be asked to also fix. Worth a `## Review findings` note pointing at a future `debt-` backlog
  ticket if the reviewer agrees it's worth tracking, but it isn't new information this round.
