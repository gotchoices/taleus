description: Even after fixing the Windows crash in the experiment-regeneration scripts, the byte-stability check still falsely reports every experiment as "changed" on Windows because Windows git checks out the committed data files with different line endings than the simulator writes, so the fix needs one more small step to actually pass on Windows.
prereq:
files: packages/tallysim/experiments/.gitattributes (new), packages/tallysim/experiments/*/out/*.jsonl, packages/tallysim/experiments/*/out/*.csv, packages/tallysim/experiments/*/*.jsonl (combined files), packages/tallysim/experiments/*/regenerate.sh, packages/tallysim/experiments/verify.sh
difficulty: easy
----

## Background

`tickets/fix/regenerate-scripts-windows-paths.md` diagnosed and fixed the crash where each
experiment's `regenerate.sh` interpolated a POSIX path into a node one-liner, producing a mangled
`C:\c\projects\...` path on Windows Git Bash. That fix (passing the manifest path as `argv` instead
of interpolating it into the JS source string) is already committed — every `regenerate.sh` under
`packages/tallysim/experiments/` now reads its manifest via `process.argv[1]`, matching the pattern
`verify.sh`'s own `manifest_val` helper already used.

With that crash fixed, `experiments/verify.sh` was run end-to-end on this Windows machine. It no
longer crashes, but it still reports **every** byte-stable experiment except `voter-set-policy` as
`DRIFT` — dozens of files, every single line "different."

## Root cause (diagnosed and confirmed)

This Windows machine has `core.autocrlf=true` in its git config (a common default for Git for
Windows installs). With no `.gitattributes` anywhere in this repo, that setting makes git convert
every tracked text file to CRLF line endings when it is checked out into the working tree — including
the committed experiment output files (`out/*.jsonl`, `out/*.csv`, and each experiment's combined
`<name>.jsonl`), even though the data stored in git itself is plain LF.

`regenerate.sh` writes fresh output via plain Node `fs` calls, which always use `\n` (LF) — Node does
not know or care about `core.autocrlf`. So on this machine, the **freshly regenerated file is LF**
while the **checked-out committed file is CRLF**, and `verify.sh`'s `cmp -s` byte comparison reports
every line as different even though the actual content is identical.

This was confirmed directly: regenerating `route-existence` (the fastest experiment) and diffing its
combined file and all four per-spec `out/*.jsonl`/`out/*.csv` files against the committed versions
with carriage returns stripped from both sides showed **zero** real differences. The raw (non-stripped)
comparison differs at the very first line.

`voter-set-policy`'s committed files are the one exception that currently read/compare correctly — not
because of a different mechanism, but because they were written directly by `regenerate.sh` on this
same Windows machine during that ticket's implement stage and `git add`ed without an intervening
`git checkout`, so they never went through the CRLF-smudge step. Every other experiment's files were
checked out normally (e.g. on initial clone) and did get smudged to CRLF.

The six `regenerate.sh` scripts themselves also currently have CRLF line endings on disk for the same
reason (confirmed: `commit-vs-found`, `found-vs-oracle`, `late-commit-rate`, `route-existence`,
`trading-year` all show CRLF; `voter-set-acceptance` and `voter-set-policy` — recently authored on this
machine — are LF-only). This has not caused an execution failure so far (Git Bash's `bash` tolerates
CRLF scripts invoked via `bash script.sh` in the simple constructs these use), but it is the same
underlying gap and worth closing with the same mechanism so it cannot bite later (e.g. if a future
edit adds a heredoc).

## Fix

Add a `.gitattributes` file scoped to the experiments directory so these specific files are **always**
checked out with LF, regardless of the cloning machine's `core.autocrlf` setting — this is the
standard, minimal-footprint fix and avoids touching the rest of the repo (a repo-wide line-ending audit
is out of scope here; a spot check showed ~2300 of this repo's ~2500 tracked text files currently sit
on disk as CRLF on this machine purely due to local git config, which is a much bigger, separate
concern not to fold into this ticket).

`packages/tallysim/experiments/.gitattributes`:
```
*.jsonl text eol=lf
*.csv text eol=lf
*.sh text eol=lf
```

After adding it, the *working tree* copies of already-tracked files under this directory need to be
re-smudged so they actually become LF on disk right now (adding `.gitattributes` alone only changes
behavior for *future* checkouts/clones, not files already sitting in the working tree). Since
`git status` is clean for all of these paths beforehand (nothing here is uncommitted work), refreshing
them from the index is safe, e.g.:

```
git checkout -- packages/tallysim/experiments
```

(or equivalent — any approach that re-populates the working tree from the index under the new
attributes). Confirm afterward that none of the `regenerate.sh` scripts or `out/`/combined data files
under `packages/tallysim/experiments/` contain `\r\n` any more, and that `git status` is still clean
(the index content doesn't change — only the working-tree line-ending representation does).

## Verification

Run `packages/tallysim/experiments/verify.sh` end to end (it streams output; expect ~5-7 minutes wall
clock for the `yarn build` plus all byte-stable experiments — do not redirect its output to a file,
tee it if a durable copy is wanted, per the "stream, don't silently redirect" rule in `verify.sh`'s own
header comment). Expect the final line to be:

```
[verify] PASS — all N byte-stable experiments reproduce byte-identically:
```

with no `DRIFT` entries. If any experiment still shows a real (non-line-ending) difference after this
fix, that is a genuine, separate regression — split it into its own `tickets/fix/` ticket rather than
folding it into this one.

## TODO

- Add `packages/tallysim/experiments/.gitattributes` with the `eol=lf` rules above.
- Refresh the working tree so already-checked-out files under `packages/tallysim/experiments/` pick up
  LF line endings now (not just on the next clone).
- Run `packages/tallysim/experiments/verify.sh` to completion and confirm a clean PASS with zero DRIFT
  entries; fix forward or split out a new ticket if anything genuine surfaces.
