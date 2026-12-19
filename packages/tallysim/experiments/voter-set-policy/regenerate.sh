#!/usr/bin/env bash
#
# Regenerate the checked-in voter-set-POLICY experiment data from the committed sweep specs.
#
# Sibling of experiments/voter-set-acceptance/regenerate.sh. It (re)builds tallysim, runs each sweep spec
# through the voter-set-POLICY Node CLI (dist/cli/voter-set-policy.js, writing per-spec JSON-lines + CSV into
# out/), then concatenates the per-spec JSON-lines files, in manifest.json order, into one self-describing
# artifact, voter-set-policy.jsonl. Every record carries its generator, capacity kind, varied coordinates, the
# SEVEN matrix coordinates (rule, test, trust, wellKnownFraction, policy, capK, panelMode) and the
# spread/collusion metrics, so the combined file is readable on its own. The sweep is fully deterministic: the
# same specs reproduce byte-identical output.
#
# This experiment does NOT touch experiments/voter-set-acceptance/ — it is a separate directory with its own
# manifest, specs, out/ and combined file, picked up automatically by the self-maintaining Layer 1
# (src/experiments-manifest.test.ts) and Layer 2 (experiments/verify.sh) drift guards (both glob
# experiments/*/manifest.json).
#
# Runtime. Each per-spec command writes to files; progress is echoed between them so the output stream never
# goes silent for the runner's ~10-min idle window (wrap this script in `| tee` if you want a log). The policy
# sweep is heavier per cell than the baseline acceptance sweep — `share-cap` re-runs the existence search once
# per `k` per route with changing eligibility — so N is pinned to {100, 1000} here (no N=10000, see README
# § Cost / what is NOT swept). No single per-spec node invocation runs long enough to trip the idle timer; if a
# future change ever pushes one past it, split that spec by degree value (one meanDegree / edgesPerNode per
# spec) — the matrix is identical across specs, so splitting is mechanical.
#
# The spec list and combined filename live in manifest.json (the single source of truth, read below), so they
# cannot drift from this script. `yarn test` (src/experiments-manifest.test.ts) enforces that specs/, out/ and
# the combined artifact stay consistent at commit time.
#
# Usage: experiments/voter-set-policy/regenerate.sh
#
# verify.sh integration (the Layer 2 out-of-band drift guard): when TALLYSIM_OUT_DIR / TALLYSIM_COMBINED_DIR are
# set, the per-spec out/ files and the combined artifact are written there instead of the committed locations,
# so verify.sh can regenerate into a throwaway temp dir and byte-diff WITHOUT mutating the working tree. Unset —
# the normal human invocation — they default to the committed paths, so behaviour is unchanged. TALLYSIM_SKIP_BUILD=1
# skips the `yarn build` below (verify.sh builds the whole workspace once up front).

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

# The spec list (and its fixed order) lives in manifest.json — the single source of truth shared with the
# experiments-manifest.test.ts guard, so the two can never diverge. Read it with a portable node one-liner
# (node -p runs as CommonJS regardless of the package's "type":"module", so plain require('fs') is safe) into
# a bash array via a `while read` loop — not readarray/mapfile, which the macOS default bash 3.2 lacks.
#
# The manifest path is passed as ARGV and read from process.argv[1] — NOT interpolated into the JS string.
# Interpolating a Git-Bash POSIX path (`/c/projects/...`) into the string leaves it unconverted, and node on
# Windows then resolves it as `C:\c\projects\...` (the pre-existing `fix/regenerate-scripts-windows-paths` bug
# in the six older regenerate scripts). As argv, MSYS converts the path, so this works on Windows and POSIX
# alike. verify.sh's `manifest_val` helper uses the same argv pattern for the same reason.
SPECS=()
while IFS= read -r _s; do SPECS+=("$_s"); done < <(
	node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).specs.join('\n')" "$EXP_DIR/manifest.json"
)

# The combined-artifact filename also lives in manifest.json (manifest.combined) — same argv-safe read.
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
	echo "[regenerate] voter-set-policy: $name"
	node dist/cli/voter-set-policy.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done — $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
