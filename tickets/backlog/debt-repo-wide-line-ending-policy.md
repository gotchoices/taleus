description: The project has no repo-wide rule for text-file line endings, so on Windows most checked-out files silently become CRLF; decide whether to standardize on LF across the whole repo.
files: .gitattributes (would be new at repo root), packages/tallysim/experiments/.gitattributes (existing, scoped example)
difficulty: easy
----

## Background

Git can convert line endings when it checks files in and out. On Windows, the common `core.autocrlf=true`
setting makes git rewrite "text" files to Windows-style CRLF (`\r\n`) in the working tree, even though the
committed content is Unix-style LF (`\n`). A repo can override this per-path with a `.gitattributes` file so
every contributor — Windows, macOS, Linux — ends up with the same bytes on disk regardless of their local git
config.

This repo currently has **no repo-root `.gitattributes`**. A spot check on one Windows developer's machine
found roughly 2300 of about 2500 tracked text files sitting on disk as CRLF purely because of local git
config — not because anyone committed CRLF. In normal use this is invisible: `git status` applies the same
conversion before comparing, so these files do **not** show up as modified, and most tools (editors, Node,
compilers) read CRLF and LF equally well.

It only becomes a real problem when something compares **raw bytes** of a committed text file against freshly
generated LF content. That already bit one subsystem: the `tallysim` experiment "drift guard"
(`packages/tallysim/experiments/verify.sh`) uses `cmp` to byte-compare committed result files against a fresh
regenerate, and on Windows every file falsely reported as drifted. That was fixed by adding a **scoped**
`packages/tallysim/experiments/.gitattributes` pinning `*.jsonl`, `*.csv`, and `*.sh` to LF (ticket
`regenerate-scripts-windows-crlf`). That fix is correct and complete for that subsystem.

## What to decide

Whether to add a **repo-root** `.gitattributes` so line endings are consistent across the entire repository,
not just under `packages/tallysim/experiments/`. The usual shape is a single top line:

```
* text=auto eol=lf
```

(plus explicit `binary` entries for any genuinely binary file types, so they are never touched).

This is partly a judgment call, which is why it sits in the backlog rather than being done automatically:

- **For:** one consistent representation for all contributors; removes a whole class of "works on my machine"
  byte-comparison surprises before any new guard is written that would hit it; matches the existing scoped fix.
- **Against / to weigh:** a one-time renormalization will rewrite the working-tree line endings of the ~2300
  affected files on Windows checkouts (a large but benign first-checkout diff; committed content is already LF,
  so it does not change history); and any tooling that genuinely depends on CRLF (none known in this repo)
  would need an explicit exception.

## Why it is not urgent

Nothing is broken today: `git status` normalization hides the inconsistency in day-to-day work, and the only
subsystem that does raw-byte comparison (`tallysim` experiments) is already covered by its own scoped
`.gitattributes`. This ticket exists so the gap is tracked and a human can decide the repo-wide policy
deliberately, and so the next contributor who adds a byte-exact comparison elsewhere isn't surprised by it.
