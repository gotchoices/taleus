#!/usr/bin/env bash
#
# Regenerate the checked-in entity-scale/timing measurement (ticket 9.31-tallysim-fast-entity-scale).
#
# Rebuilds tallysim, then runs the discovery-only timing harness (scale-timing.mjs) at its two committed
# sizes (10,000 and 50,000 entities, scale-free, edgesPerNode=3, unlimited capacity, depth 6) through the
# SAME discovery path an experiment or the viewer uses (materializeNetwork -> buildSimNetwork ->
# drawPaymentQueries -> runQuery), writing the full progress + summary table to out/run.log.
#
# The 50,000-entity size needs a raised V8 heap: the default limit OOMs partway through its batch (see
# README.md and docs/design.md). The query OUTCOMES are deterministic (fixed network/workload seeds):
# rerunning reproduces the same found/not-found results and the same shape of result — but out/run.log is
# NOT byte-stable, because the harness records real wall-clock cost (millisecond timings and RSS) that
# varies run to run. Unlike the sibling sweep experiments' .jsonl/.csv, out/run.log is a representative
# sample, not a byte-pinned artifact (see README.md). Takes several minutes (the 50k batch's worst-case
# queries run into the minutes range — see README.md "Finding") but stays comfortably under the 10-minute
# agent-runnable ceiling. Progress is streamed (one line per query) so the run never goes silent.
#
# Usage: experiments/entity-scale/regenerate.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

cd "$PKG_DIR"
echo "[regenerate] building tallysim (harness needs dist/) ..."
yarn build

mkdir -p "$EXP_DIR/out"
echo "[regenerate] running entity-scale timing harness (10k, then 50k with a raised heap) ..."
NODE_OPTIONS=--max-old-space-size=12288 node "$EXP_DIR/scale-timing.mjs" | tee "$EXP_DIR/out/run.log"

echo "[regenerate] done — see $EXP_DIR/out/run.log"
