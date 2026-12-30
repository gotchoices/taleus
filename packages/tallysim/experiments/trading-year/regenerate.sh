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
# The in-band spec list lives in manifest.json (the single source of truth, read below): pilot is in-band,
# showcase is declared out-of-band there, so this script regenerates only the committed pilot. `yarn test`
# (src/experiments-manifest.test.ts) enforces that specs/ and out/pilot.* stay consistent at commit time.
#
# Usage: experiments/trading-year/regenerate.sh
#
# verify.sh integration (the Layer 2 out-of-band drift guard, experiments/verify.sh): when TALLYSIM_OUT_DIR is
# set, the pilot's out/ files are written there instead of the committed out/, so verify.sh can regenerate into
# a throwaway temp dir and byte-diff WITHOUT mutating the working tree. (There is no combined artifact here, so
# TALLYSIM_COMBINED_DIR is unused.) Unset — the normal human invocation — it defaults to the committed out/, so
# behaviour is unchanged. TALLYSIM_SKIP_BUILD=1 skips the `yarn build` below (verify.sh builds the whole
# workspace once up front, so rebuilding once per experiment would be wasted).

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

# The in-band spec list lives in manifest.json — the single source of truth shared with the
# experiments-manifest.test.ts guard, so the two can never diverge. The year-long `showcase` spec is declared
# in manifest.outOfBand (run by regenerate-showcase.sh), not here, so it is not in manifest.specs — this
# script regenerates only the committed pilot. Read it with a portable node one-liner (node -p runs as
# CommonJS regardless of the package's "type":"module", so plain require('fs') is safe) into a bash array via
# a `while read` loop — not readarray/mapfile, which the macOS default bash 3.2 lacks. A malformed manifest
# makes this read fail loudly under `set -euo pipefail`; that is the correct behaviour.
SPECS=()
while IFS= read -r _s; do [[ -n "$_s" ]] && SPECS+=("$_s"); done < <(
	node -p "JSON.parse(require('fs').readFileSync('$EXP_DIR/manifest.json','utf8')).specs.join('\n')"
)

# The pilot runs on the real entity with injected bad actors over the message medium. The real entity runs on the
# record medium only, and no message-medium entity declares bad actors, so the pilot is out of band until the
# record medium models them (its committed out/ is the last run). With no in-band spec there is nothing to do.
if [[ ${#SPECS[@]} -eq 0 ]]; then
	echo "[regenerate] trading-year has no in-band spec (pilot needs the record medium's bad actors) — nothing to regenerate"
	exit 0
fi

# Output redirect — see the verify.sh-integration note in the header. Defaults to the committed out/. (No
# combined artifact here, so there is no COMBINED_DIR; manifest.combined is null for this experiment.)
OUT_DIR="${TALLYSIM_OUT_DIR:-$EXP_DIR/out}"

cd "$PKG_DIR"
if [[ -z "${TALLYSIM_SKIP_BUILD:-}" ]]; then
	echo "[regenerate] building tallysim (CLI needs dist/) ..."
	yarn build
else
	echo "[regenerate] TALLYSIM_SKIP_BUILD set — skipping build (assuming a fresh dist/)"
fi

mkdir -p "$OUT_DIR"
for name in "${SPECS[@]}"; do
	echo "[regenerate] trading $name: specs/$name.json (real entity, ~2 min) ..."
	node dist/cli/trade.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv" \
		--seed 0
done

echo "[regenerate] done — $(wc -l <"$OUT_DIR/$name.jsonl") lines in out/$name.jsonl (1 header + one per period)"
