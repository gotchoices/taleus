#!/usr/bin/env bash
#
# Regenerate the checked-in trading-run PILOT from its committed scenario spec.
#
# It (re)builds tallysim, then runs the period-stepped trading driver (cli/trade.js) over specs/pilot.json —
# a small, closed, real-entity economy with a couple of injected bad actors — writing the byte-identical
# out/pilot.jsonl (one trading-run header line + one period line each) and out/pilot.csv (one row per period).
# The run is fully deterministic (seeded): the same spec reproduces byte-identical output run to run, which is
# the whole point of a checked-in experiment — out/pilot.* is the CI guard that pins the trend numbers.
#
# cli/trade.js streams one progress line per period to stderr, so the output never goes silent (the
# idle-timeout discipline for agent-driven runs); wrap this script in `| tee` if you want a log. The pilot
# finishes in ~2 minutes on a typical dev machine (measured ~2:02, peak RSS ~215 MB — see README.md).
#
# The year-long, 500-entity SHOWCASE is a separate, out-of-band (human/CI) run — see regenerate-showcase.sh.
#
# Usage: experiments/trading-year/regenerate.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

cd "$PKG_DIR"
echo "[regenerate] building tallysim (CLI needs dist/) ..."
yarn build

mkdir -p "$EXP_DIR/out"
echo "[regenerate] trading pilot: specs/pilot.json (real entity, ~2 min) ..."
node dist/cli/trade.js "$EXP_DIR/specs/pilot.json" \
	--jsonl "$EXP_DIR/out/pilot.jsonl" \
	--csv "$EXP_DIR/out/pilot.csv" \
	--seed 0

echo "[regenerate] done — $(wc -l <"$EXP_DIR/out/pilot.jsonl") lines in out/pilot.jsonl (1 header + one per period)"
