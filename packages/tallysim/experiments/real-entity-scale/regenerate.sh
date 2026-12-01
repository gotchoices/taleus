#!/usr/bin/env bash
#
# Regenerate the checked-in real-entity-scale/timing measurement (ticket 9.441-tallysim-real-entity-scale).
#
# Rebuilds tallysim, then runs the FULL-PAYMENT timing harness (real-scale-timing.mjs) at its three committed
# sizes (100, 1,000 and 10,000 entities, scale-free, edgesPerNode=3, unlimited capacity, depth 6) through the
# SAME whole-payment path real-entity.test.ts drives (materializeNetwork -> instantiate the REAL entity ->
# buildSimNetwork -> drawPaymentQueries -> runQuery -> runLiftForOutcome -> bookCommittedLift), writing the full
# progress + summary table to out/run.log.
#
# Unlike the SIBLING ../entity-scale/regenerate.sh (which times the fast entity's DISCOVERY-ONLY cost), this one
# times the real (`taleus-core`-backed) entity's cost for a WHOLE committed payment — discover, drive the lift,
# and FINALIZE the record onto the shared strands — so the number reflects the real accounting engine, not just
# route discovery.
#
# The three committed sizes all fit Node's DEFAULT V8 heap (peak RSS stays well under ~1.5 GB) and finish
# comfortably under the 10-minute agent-run ceiling. A 50,000-entity point is NOT run here: it inherits the same
# discovery ceiling the fast entity hits at 50k (OOM on the default heap + minutes-long worst-case queries — see
# ../entity-scale and docs/design.md § Scale), plus the real store's per-tally strand memory, so it needs a
# raised heap and human/CI time. See README.md "Ceiling" for how to run a larger point out-of-band.
#
# The query OUTCOMES are deterministic (fixed network/workload seeds): rerunning reproduces the same
# found/commit results and the same shape of result — but out/run.log is NOT byte-stable, because the harness
# records real wall-clock cost (millisecond timings and RSS) that varies run to run. Unlike the sibling SWEEP
# experiments' .jsonl/.csv, out/run.log is a representative sample, not a byte-pinned artifact (see README.md).
# Progress is streamed (one line per payment) so the run never goes silent.
#
# Usage: experiments/real-entity-scale/regenerate.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

cd "$PKG_DIR"
echo "[regenerate] building tallysim (harness needs dist/) ..."
yarn build

mkdir -p "$EXP_DIR/out"
echo "[regenerate] running real-entity-scale full-payment timing harness (100, 1k, 10k entities) ..."
node "$EXP_DIR/real-scale-timing.mjs" | tee "$EXP_DIR/out/run.log"

echo "[regenerate] done — see $EXP_DIR/out/run.log"
