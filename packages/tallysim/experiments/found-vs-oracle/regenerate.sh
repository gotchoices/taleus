#!/usr/bin/env bash
#
# Regenerate the checked-in found-vs-oracle experiment data from the committed sweep specs.
#
# It (re)builds tallysim, runs each discovery sweep spec through the Node `simulate` CLI (writing per-spec
# JSON-lines + CSV into out/), then concatenates the three JSON-lines files into one self-describing
# artifact, found-vs-oracle.jsonl. Every record carries its generator, capacity kind, swept coordinates
# (keyed by their vary path) and protocol metrics, so the combined file is readable on its own — the three
# sweeps are told apart by which `params` keys a record carries (workload.depth + network.params.entityCount,
# conditions.sleepingFraction, or conditions.latency.value).
#
# The sweep is fully deterministic (seeded streams + the trace tier's byte-identical guarantee): the same
# specs reproduce byte-identical output. Runs in well under a minute total — the discovery protocol is
# seconds-scale, far costlier than the oracle's BFS, so the grid is kept deliberately small (see ../README.md
# § Keep the grid modest). The per-spec commands write to files; progress is echoed between them so the
# output stream never goes silent (wrap this script in `| tee` if you want a log).
#
# The spec list lives in manifest.json (the single source of truth, read below), so it cannot drift from this
# script. `yarn test` (src/experiments-manifest.test.ts) enforces that specs/, out/ and found-vs-oracle.jsonl
# stay consistent at commit time.
#
# Usage: experiments/found-vs-oracle/regenerate.sh
#
# verify.sh integration (the Layer 2 out-of-band drift guard, experiments/verify.sh): when TALLYSIM_OUT_DIR /
# TALLYSIM_COMBINED_DIR are set, the per-spec out/ files and the combined artifact are written there instead of
# the committed locations, so verify.sh can regenerate into a throwaway temp dir and byte-diff WITHOUT mutating
# the working tree. Unset — the normal human invocation — they default to the committed paths, so behaviour is
# unchanged. TALLYSIM_SKIP_BUILD=1 skips the `yarn build` below (verify.sh builds the whole workspace once up
# front, so rebuilding once per experiment would be wasted).

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

# The spec list (and its fixed order) lives in manifest.json — the single source of truth shared with the
# experiments-manifest.test.ts guard, so the two can never diverge. Read it with a portable node one-liner
# (node -p runs as CommonJS regardless of the package's "type":"module", so plain require('fs') is safe) into
# a bash array via a `while read` loop — not readarray/mapfile, which the macOS default bash 3.2 lacks.
# A malformed manifest makes this read fail loudly under `set -euo pipefail`; that is the correct behaviour.
SPECS=()
while IFS= read -r _s; do SPECS+=("$_s"); done < <(
	node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).specs.join('\n')" "$EXP_DIR/manifest.json"
)

# The combined-artifact filename also lives in manifest.json (manifest.combined), so this script and the Layer
# 1 guard (experiments-manifest.test.ts) read the one source for it and cannot name different files.
COMBINED="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).combined" "$EXP_DIR/manifest.json")"

# Output redirect — see the verify.sh-integration note in the header. Default to the committed locations.
OUT_DIR="${TALLYSIM_OUT_DIR:-$EXP_DIR/out}"
COMBINED_DIR="${TALLYSIM_COMBINED_DIR:-$EXP_DIR}"

cd "$PKG_DIR"
if [[ -z "${TALLYSIM_SKIP_BUILD:-}" ]]; then
	echo "[regenerate] building tallysim (CLI needs dist/) ..."
	yarn build
else
	echo "[regenerate] TALLYSIM_SKIP_BUILD set — skipping build (assuming a fresh dist/)"
fi

mkdir -p "$OUT_DIR"
for name in "${SPECS[@]}"; do
	echo "[regenerate] sim sweep: $name"
	node dist/cli/simulate.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done — $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
