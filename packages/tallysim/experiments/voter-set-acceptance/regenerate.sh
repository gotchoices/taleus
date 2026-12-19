#!/usr/bin/env bash
#
# Regenerate the checked-in voter-set-acceptance experiment data from the committed sweep specs.
#
# It (re)builds tallysim, runs each sweep spec through the voter-set Node CLI (writing per-spec JSON-lines + CSV
# into out/), then concatenates the per-spec JSON-lines files into one self-describing artifact,
# voter-set-acceptance.jsonl. Every record carries its generator, capacity kind, varied coordinates, the four
# matrix coordinates (rule, test, trust, wellKnownFraction) and the acceptance metrics, so the combined file is
# readable on its own. The sweep is fully deterministic: the same specs reproduce byte-identical output.
#
# Runs in a few minutes total (the N=10000 specs are each ~2.5-3 min; the rest are seconds). Each per-spec
# command writes to files; progress is echoed between them so the output stream never goes silent for the
# runner's ~10-min idle window (wrap this script in `| tee` if you want a log). No single per-spec node
# invocation runs long enough to trip the idle timer — that is why the sweep is split by generator AND size
# (one spec per generator per N) rather than one giant spec.
#
# The spec list lives in manifest.json (the single source of truth, read below), so it cannot drift from this
# script. `yarn test` (src/experiments-manifest.test.ts) enforces that specs/, out/ and the combined artifact
# stay consistent at commit time.
#
# Usage: experiments/voter-set-acceptance/regenerate.sh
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
	echo "[regenerate] voter-set: $name"
	node dist/cli/voter-set.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done — $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
