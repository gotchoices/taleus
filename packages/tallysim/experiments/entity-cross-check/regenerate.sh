#!/usr/bin/env bash
#
# Regenerate the standing fast↔real entity cross-check experiment
# (ticket 9.51-tallysim-entity-cross-check-experiment).
#
# Rebuilds tallysim, then runs entity-cross-check.mjs, which drives the fast stand-in entity and the real
# taleus-core-backed entity over generated line / ring / scale-free networks across several seeds and
# small-to-medium sizes, comparing EVERY declared-scope metric of EVERY cooperative payment through the SAME
# shared comparison core the jest test uses (src/sim/entity-cross-check.ts) — not a bespoke re-implementation.
#
# It is a STANDING GUARD: on ANY disagreement the script prints the first-differing payment and exits non-zero
# (so this regenerate fails loudly); on full agreement it writes the byte-stable out/summary.json (deterministic
# pass/fail + per-shape/seed counts of payments checked / found / committed / voided — no wall-clock), which a
# re-run reproduces byte-identically. If a re-run changes out/summary.json, non-determinism has leaked in — fix
# it, do not commit a drifting artifact (see README.md and debt-tallysim-experiment-drift-guard).
#
# The whole committed run finishes in ~1–2 minutes under Node's default heap (the real entity is for small
# networks — see README.md). Progress is streamed one line per scenario, so the run never goes silent; there is
# no `>` redirection to hide output. Pipe this script through `tee` yourself if you want a saved log:
#   experiments/entity-cross-check/regenerate.sh 2>&1 | tee /tmp/xcheck.log
#
# Usage: experiments/entity-cross-check/regenerate.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

cd "$PKG_DIR"
echo "[regenerate] building tallysim (the cross-check needs dist/) ..."
yarn build

echo "[regenerate] running the fast↔real entity cross-check (line/ring/scale-free × seeds) ..."
node "$EXP_DIR/entity-cross-check.mjs"

echo "[regenerate] done — see $EXP_DIR/out/summary.json"
