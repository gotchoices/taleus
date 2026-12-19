description: The experiment regenerate scripts crash on Windows before doing any work, so the byte-stability check that guards the committed experiment data cannot run on a Windows machine.
prereq:
files: packages/tallysim/experiments/commit-vs-found/regenerate.sh, packages/tallysim/experiments/found-vs-oracle/regenerate.sh, packages/tallysim/experiments/late-commit-rate/regenerate.sh, packages/tallysim/experiments/route-existence/regenerate.sh, packages/tallysim/experiments/trading-year/regenerate.sh, packages/tallysim/experiments/voter-set-acceptance/regenerate.sh, packages/tallysim/experiments/verify.sh
difficulty: easy
----

# Experiment regenerate scripts fail on Windows (Git Bash) — POSIX path interpolated into a node one-liner

## Symptom

`packages/tallysim/experiments/verify.sh` (the Layer 2 byte-stability guard that every experiment-touching
ticket is told to run) reports **all six** byte-stable experiments as `regenerate.sh FAILED` on this Windows
machine. Each `regenerate.sh` dies immediately with:

```
Error: ENOENT: no such file or directory, open 'C:\c\projects\taleus\packages\tallysim\experiments\<exp>\manifest.json'
```

Note the mangled `C:\c\projects\…` — the file exists at `C:\projects\…`.

## Root cause (fully diagnosed)

Each `regenerate.sh` reads its `manifest.json` with a node one-liner that **interpolates the shell's POSIX
path into the JavaScript string**:

```bash
node -p "JSON.parse(require('fs').readFileSync('$EXP_DIR/manifest.json','utf8')).specs.join('\n')"
```

Under Git Bash (MSYS), `$EXP_DIR` is a POSIX-style path like `/c/projects/taleus/...`. MSYS automatically
converts POSIX paths to Windows paths **only when they appear as their own command-line argument** — a path
embedded inside a larger string is passed through untouched. Node then resolves `/c/projects/...` as
root-relative on the current drive, i.e. `C:\c\projects\...`, which does not exist. The same pattern repeats
for the `COMBINED=` read a few lines later.

`verify.sh` itself already does this correctly — its `manifest_val` helper passes the path **as argv** and
reads `process.argv[1]`, with a comment saying exactly why ("passed as argv, never interpolated into the JS
string"). The six `regenerate.sh` scripts just never adopted that pattern. Grep anchor: every hit of
`readFileSync('\$` under `packages/tallysim/experiments/` is an instance (11 lines across the 6 scripts).

## Expected behavior

`experiments/verify.sh` runs to completion on Windows Git Bash as well as macOS/Linux, regenerating each
byte-stable experiment and byte-diffing it against the committed data. (The rest of each script looks
portable: the CLI invocations pass paths as standalone arguments, which MSYS does convert — verified by
regenerating `voter-set-acceptance` manually on this machine with the same CLI calls, which reproduced all
committed files byte-identically.)

## Fix sketch

Mirror `manifest_val` in each regenerate script: pass the manifest path as an argument and read it from
`process.argv`, e.g.

```bash
node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).specs.join('\n')" "$EXP_DIR/manifest.json"
```

(both the `SPECS` read and the `COMBINED` read). Then run the full `experiments/verify.sh` once on Windows to
confirm all six experiments regenerate and PASS byte-identically, and once on a POSIX machine if available
(the change is behaviour-preserving there — same node expression, path just arrives via argv).

## Why it matters now

The in-flight voter-set policy tickets (the runner and experiment follow-ups to the policy engine) are
instructed to re-run `verify.sh` as their byte-stability gate; on this machine that gate currently fails for
environmental reasons, forcing manual per-experiment workarounds.
