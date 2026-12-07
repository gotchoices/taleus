#!/usr/bin/env bash
#
# The one-command LAN trial for the job farm. It builds the workspace (so the farm syncs fresh dist/ out to
# each worker), then farms experiments/farm-demo/farm.json — a 4-seed sweep of a small closed trading economy
# (~45 s/seed) — across the machines in your host file over ssh/rsync, merging the per-seed jsonl parts into
# experiments/farm-demo/out/demo.jsonl in job order.
#
# This is a STANDALONE example, NOT a byte-pinned experiment: it has no specs/ folder, no manifest.json and no
# committed out/, so the experiment drift guards (experiments-manifest.test.ts, verify.sh) ignore it. Real
# hostnames live only in the gitignored hosts.json you create below — never in a committed file.
#
# Usage:
#   cp hosts.example.json hosts.json      # then edit in your real machines
#   ./run.sh                              # uses ./hosts.json
#   ./run.sh /path/to/other-hosts.json    # or point it at another host file
#
# Prerequisites on each worker (see README.md): reachable by ssh with key auth already set up, plus `node`
# (>= 18) and `rsync`. A host that fails preflight is dropped with a warning and the farm runs on the rest.

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# experiments/farm-demo -> tallysim -> packages -> repo root (the rsync source: the whole workspace tree).
ROOT_DIR="$(cd "$EXP_DIR/../../../.." && pwd)"
OUT_DIR="$EXP_DIR/out"
HOSTS="${1:-$EXP_DIR/hosts.json}"

if [[ ! -f "$HOSTS" ]]; then
	echo "[farm-demo] no host file at $HOSTS" >&2
	echo "[farm-demo] copy hosts.example.json to hosts.json, put your machines in it, then re-run ./run.sh" >&2
	exit 1
fi

mkdir -p "$OUT_DIR"

echo "[farm-demo] building the workspace (the farm syncs the built dist/ to each worker) ..."
( cd "$ROOT_DIR" && yarn build ) 2>&1 | tee "$OUT_DIR/build.log"

echo "[farm-demo] farming experiments/farm-demo/farm.json across hosts in $HOSTS ..."
# `yarn workspace tallysim farm` runs with cwd = the tallysim package dir, so the farm.json paths
# (experiments/farm-demo/...) resolve there. Streamed through tee so the run never goes silent.
yarn workspace tallysim farm experiments/farm-demo/farm.json --hosts "$HOSTS" 2>&1 | tee "$OUT_DIR/run.log"

echo "[farm-demo] done — merged jsonl at experiments/farm-demo/out/demo.jsonl (per-seed parts beside it as seed-*.{jsonl,csv})"
