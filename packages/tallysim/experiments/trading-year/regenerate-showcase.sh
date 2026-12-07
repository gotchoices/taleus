#!/usr/bin/env bash
#
# Regenerate the SHOWCASE trading run — the year-long, 500-entity statement — from specs/showcase.json.
#
# This is NOT agent-runnable. It is the same closed, real-entity economy as the pilot scaled to the
# developer's full defaults (500 entities, ~365 periods ≈ one simulated year, relay margin 0.1%, call-due at
# 80% for 30 periods), so a whole real-entity trading year runs on the order of HOURS of wall-clock — firmly
# past the 10-minute agent idle ceiling (see README.md "The two configs"). Run it out-of-band (human/CI); the
# per-period progress stream on stderr keeps the idle timer alive but the total wall-clock is measured in hours.
#
# Memory: the trading driver releases each lift's history once it books (discovery contexts, settled strand
# pledges — see sim/trading-run.ts § Memory release), so the measured residual growth is ≈ 0.012 MB heapUsed
# per entity-period (experiments/RESULTS.md 2026-12-06, release entry). Extrapolated 500 × 365: ≈ 2.4 GB
# heapUsed / ≈ 3.5 GB RSS, so a 4 GB old-space ceiling carries the full year with margin (down from the
# pre-release 12288). The run is deterministic in its OUTCOMES (seeded). Output is dated
# (out/<YYYY-MM-DD>-showcase.*) so successive runs accumulate rather than overwrite; commit the files you want
# kept and log the run in ../RESULTS.md.
#
# Usage: NODE_OPTIONS=--max-old-space-size=4096 experiments/trading-year/regenerate-showcase.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

: "${NODE_OPTIONS:=--max-old-space-size=4096}"
export NODE_OPTIONS

cd "$PKG_DIR"
echo "[showcase] building tallysim (CLI needs dist/) ..."
yarn build

STAMP="$(date +%F)"
OUT="$EXP_DIR/out/$STAMP-showcase"
mkdir -p "$EXP_DIR/out"
echo "[showcase] trading year: specs/showcase.json (500 entities x ~365 periods, HOURS — out-of-band) ..."
echo "[showcase] NODE_OPTIONS=$NODE_OPTIONS"
# Streamed (per-period progress on stderr tee'd to a log) so the idle timer never expires on a multi-hour run.
node dist/cli/trade.js "$EXP_DIR/specs/showcase.json" \
	--jsonl "$OUT.jsonl" \
	--csv "$OUT.csv" \
	--seed 0 2>&1 | tee "$OUT.run.log"

echo "[showcase] done — $(wc -l <"$OUT.jsonl") lines in $OUT.jsonl (1 header + one per period)"
