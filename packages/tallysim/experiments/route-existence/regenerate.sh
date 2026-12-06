#!/usr/bin/env bash
#
# Regenerate the checked-in route-existence experiment data from the committed sweep specs.
#
# It (re)builds tallysim, runs each sweep spec through the Node CLI (writing per-spec JSON-lines + CSV into
# out/), then concatenates the four JSON-lines files into one self-describing artifact, route-existence.jsonl.
# Every record carries its generator, capacity kind, varied coordinates and metrics, so the combined file is
# readable on its own. The sweep is fully deterministic: the same specs reproduce byte-identical output.
#
# Runs in a few seconds total. The per-spec commands write to files; progress is echoed between them so the
# output stream never goes silent (wrap this script in `| tee` if you want a log).
#
# The spec list lives in manifest.json (the single source of truth, read below), so it cannot drift from this
# script. `yarn test` (src/experiments-manifest.test.ts) enforces that specs/, out/ and route-existence.jsonl
# stay consistent at commit time.
#
# Usage: experiments/route-existence/regenerate.sh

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
	node -p "JSON.parse(require('fs').readFileSync('$EXP_DIR/manifest.json','utf8')).specs.join('\n')"
)

cd "$PKG_DIR"
echo "[regenerate] building tallysim (CLI needs dist/) ..."
yarn build

mkdir -p "$EXP_DIR/out"
for name in "${SPECS[@]}"; do
	echo "[regenerate] sweep: $name"
	node dist/cli/sweep.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$EXP_DIR/out/$name.jsonl" \
		--csv "$EXP_DIR/out/$name.csv"
done

echo "[regenerate] combining into route-existence.jsonl"
: >"$EXP_DIR/route-existence.jsonl"
for name in "${SPECS[@]}"; do
	cat "$EXP_DIR/out/$name.jsonl" >>"$EXP_DIR/route-existence.jsonl"
done

echo "[regenerate] done — $(wc -l <"$EXP_DIR/route-existence.jsonl") records in route-existence.jsonl"
