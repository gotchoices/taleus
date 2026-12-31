description: Completed the Windows fix for the tallysim experiment byte-stability check — a scoped repo config file now forces consistent (LF) line endings on the experiment files that get byte-compared, so Windows git stops reporting false "changed" results; verified to pass cleanly.
files: packages/tallysim/experiments/.gitattributes, packages/tallysim/experiments/verify.sh, packages/tallysim/experiments/*/regenerate.sh, packages/tallysim/experiments/*/out/*.{jsonl,csv}
----

## What this closed out

On Windows with `core.autocrlf=true` and no `.gitattributes`, git checked out the committed experiment
result files (`.jsonl`/`.csv`) and scripts (`.sh`) as CRLF, while the simulator (plain Node `fs` writes)
always emits LF. The experiment drift guard `packages/tallysim/experiments/verify.sh` compares committed
results against a fresh regenerate with `cmp` (raw bytes — unlike `git status`, which normalizes), so every
byte-stable experiment except one falsely reported `DRIFT`. The content was identical once line endings were
normalized out.

## What changed

Added `packages/tallysim/experiments/.gitattributes` pinning the three byte-compared / executed file types to
LF checkout regardless of the cloning machine's `core.autocrlf`:

```
# (comment explaining the Windows CRLF rationale — added during review)
*.jsonl text eol=lf
*.csv text eol=lf
*.sh text eol=lf
```

Scope is deliberately limited to `experiments/`. The committed blobs were already LF; only the working-tree
representation on Windows was being rewritten, so no committed file content changed — the `.gitattributes`
file is the only content addition. The implementer also forced a fresh LF checkout of the already-present
working-tree copies (delete tracked files, then `git checkout --`) so they picked up LF immediately rather
than only on future clones.

## Review findings

Reviewed the implement diff with fresh eyes (only `.gitattributes` added), then the handoff. Ran lint + tests
and independently re-verified the fix end-to-end.

**Verified (checked, correct):**
- **Scope correctness.** `verify.sh` is the *only* raw-byte comparator in the experiments tree (grepped all
  `*.sh`/`*.mjs`), and it compares exactly `.jsonl` and `.csv` (including the top-level combined `*.jsonl`).
  Git attribute patterns without a slash match at any depth, so both `out/*.jsonl` and the combined
  `<experiment>.jsonl` are covered. `.sh` is covered because Git Bash executes those scripts and CRLF would
  break them. The three patterns are exactly the right set.
- **Uncovered file types are not a gap.** `.json` manifests are read via `JSON.parse` (CRLF-tolerant) and
  never raw-compared; `entity-cross-check`'s `out/summary.json` byte-stability is enforced via `git status`
  (which normalizes line endings), not raw `cmp`, so it is CRLF-agnostic; `.mjs` are run by Node; `.log` are
  timing (not byte-stable). None need pinning.
- **Layer 1 test (`src/experiments-manifest.test.ts`) unaffected.** Its combined-vs-concat check reads raw
  buffers of files that share one checkout policy, so it is CRLF-agnostic either way; it passes (28 tests).
- **Byte state.** Zero `\r` bytes remain in any `.jsonl`/`.csv`/`.sh` under `experiments/`; `.gitattributes`
  itself is LF; `git check-attr eol` confirms `lf` is applied throughout; working tree clean.
- **Independent end-to-end check.** Regenerated `route-existence` into a temp dir (`TALLYSIM_SKIP_BUILD=1`)
  and `cmp`'d all 8 fresh `.jsonl`/`.csv` against the committed files — all byte-identical. This exercises the
  exact path `verify.sh` uses and confirms the false-DRIFT is resolved without re-running the full ~20-min
  out-of-band script.
- **Lint + tests.** `yarn lint` (tallysim) clean; full tallysim jest suite passed (75 suites, 1184 tests).

**Minor — fixed inline this pass:**
- Added a 3-line explanatory comment to `packages/tallysim/experiments/.gitattributes` documenting *why* it
  exists (the Windows CRLF / `cmp`-drift rationale), so a future contributor who finds the file understands
  its purpose rather than treating three bare globs as unexplained. Verified the file stays LF and that the
  comment does not disturb attribute parsing (`git check-attr eol` still reports `lf`).

**Major → new ticket:**
- The repo has no repo-root `.gitattributes`, so ~2300 of ~2500 tracked text files sit on disk as CRLF on
  Windows (invisible in normal use because `git status` normalizes, and no subsystem outside this one does
  raw-byte comparison today). A repo-wide line-ending policy is a bounded hardening/DX decision for a human to
  make deliberately — filed as `tickets/backlog/debt-repo-wide-line-ending-policy.md`. Not a defect and
  explicitly out of scope for this ticket.

**Tripwires:** none recorded separately — the one cross-cutting concern (repo-wide EOL) is captured as the
backlog ticket above rather than a code comment, since it has no single code site and needs a human decision.

**Pre-existing failures:** none encountered.
