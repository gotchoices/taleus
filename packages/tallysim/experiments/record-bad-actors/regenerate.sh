#!/usr/bin/env bash
#
# Regenerate the checked-in record-bad-actors experiment data from the committed sweep specs.
#
# It (re)builds tallysim, runs each consensus sweep spec — one per bad-actor behaviour on the record medium — through
# the Node `consensus` CLI (writing per-spec JSON-lines + CSV into out/), then concatenates them into
# record-bad-actors.jsonl, in manifest order. Fully deterministic: the same specs reproduce byte-identical output.
#
# verify.sh integration: TALLYSIM_OUT_DIR / TALLYSIM_COMBINED_DIR redirect the per-spec out/ files and the combined
# artifact (default: the committed locations); TALLYSIM_SKIP_BUILD=1 skips the `yarn build` below.
#
# Usage: experiments/record-bad-actors/regenerate.sh

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

# A `while read` loop, not readarray/mapfile, which the macOS default bash 3.2 lacks. node -p runs as CommonJS, so
# require('fs') is safe under the package's "type":"module".
SPECS=()
while IFS= read -r _s; do SPECS+=("$_s"); done < <(
	node -p "JSON.parse(require('fs').readFileSync('$EXP_DIR/manifest.json','utf8')).specs.join('\n')"
)
COMBINED="$(node -p "JSON.parse(require('fs').readFileSync('$EXP_DIR/manifest.json','utf8')).combined")"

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
	echo "[regenerate] consensus sweep: $name"
	node dist/cli/consensus.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done — $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
