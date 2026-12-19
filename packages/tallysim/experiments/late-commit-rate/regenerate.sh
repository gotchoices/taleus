#!/usr/bin/env bash
#
# Regenerate the checked-in late-commit-rate experiment data from the committed sweep specs.
#
# It (re)builds tallysim, runs each late-commit sweep spec through the Node `late-commit` CLI (writing per-spec
# JSON-lines + CSV into out/), then concatenates the per-spec JSON-lines files, in manifest order, into one
# self-describing artifact, late-commit-rate.jsonl. Every record carries its generator, capacity kind, swept
# coordinates (keyed by their vary path) and late-commit metrics PLUS the raw per-lift `timings`, so the combined
# file is readable on its own - each sweep is told apart by which `params` key its records carry
# (conditions.latency.value, conditions.dropFraction, conditions.sleepingFraction, consensus.nonRelayerFraction).
#
# What it measures (delivery timing only, RULE-INDEPENDENT). For every payment route that commits, the runner
# reads when the self-voting decider cast its commit and when each route seat first received the commit, then
# classifies - over a grid of per-position deadline schedules - how often a seat's commit lands at/after its
# release deadline (LATE) or never (DARK). None of this depends on the engine's settlement rule; it is a property
# of message delivery, so the rates are usable by the formal settlement studies whatever rule they assume.
#
# The five specs isolate one axis each: `latency` (the clean anchor - delivery timing with no faults), `drop`
# (dropped links -> dark seats), `sleeping` (offline nodes -> route loss / voids, NOT late commits, a sample
# shrink), `dark-party` (interior non-relayers -> dark seats; REAL entity, since nonRelayerFraction is a
# bad-actors knob the fast entity refuses) and `dark-party-contact` (the same with contact points, converting
# dark -> late). See README.md and findings.md.
#
# The sweep is fully deterministic (seeded network / workload / conditions / consensus / identity streams, and
# the trace tier's byte-identical guarantee): the same specs reproduce byte-identical output. Runs in ~3 minutes
# total - the late-commit phase drives the real sign-and-settle lift for every found route and mints a fresh
# ed25519 identity per node per query build, so it is costlier than discovery alone; booking is SKIPPED (timing
# is read from the trace before any booking), so it is cheaper than the commit-vs-found consensus sweep. The grid
# is kept deliberately small (N=100, 50 queries, two seeds). The per-spec commands write to files; progress is
# echoed between them so the output stream never goes silent (wrap this script in `| tee` if you want a log).
#
# The spec list lives in manifest.json (the single source of truth, read below), so it cannot drift from this
# script. `yarn test` (src/experiments-manifest.test.ts) enforces that specs/, out/ and late-commit-rate.jsonl
# stay consistent at commit time.
#
# Usage: experiments/late-commit-rate/regenerate.sh
#
# verify.sh integration (the Layer 2 out-of-band drift guard, experiments/verify.sh): when TALLYSIM_OUT_DIR /
# TALLYSIM_COMBINED_DIR are set, the per-spec out/ files and the combined artifact are written there instead of
# the committed locations, so verify.sh can regenerate into a throwaway temp dir and byte-diff WITHOUT mutating
# the working tree. Unset - the normal human invocation - they default to the committed paths, so behaviour is
# unchanged. TALLYSIM_SKIP_BUILD=1 skips the `yarn build` below (verify.sh builds the whole workspace once up
# front, so rebuilding once per experiment would be wasted).

set -euo pipefail

EXP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$EXP_DIR/../.." && pwd)"

# The spec list (and its fixed order) lives in manifest.json - the single source of truth shared with the
# experiments-manifest.test.ts guard, so the two can never diverge. Read it with a portable node one-liner
# (node -p runs as CommonJS regardless of the package's "type":"module", so plain require('fs') is safe) into
# a bash array via a `while read` loop - not readarray/mapfile, which the macOS default bash 3.2 lacks.
# A malformed manifest makes this read fail loudly under `set -euo pipefail`; that is the correct behaviour.
SPECS=()
while IFS= read -r _s; do SPECS+=("$_s"); done < <(
	node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).specs.join('\n')" "$EXP_DIR/manifest.json"
)

# The combined-artifact filename also lives in manifest.json (manifest.combined), so this script and the Layer
# 1 guard (experiments-manifest.test.ts) read the one source for it and cannot name different files.
COMBINED="$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).combined" "$EXP_DIR/manifest.json")"

# Output redirect - see the verify.sh-integration note in the header. Default to the committed locations.
OUT_DIR="${TALLYSIM_OUT_DIR:-$EXP_DIR/out}"
COMBINED_DIR="${TALLYSIM_COMBINED_DIR:-$EXP_DIR}"

cd "$PKG_DIR"
if [[ -z "${TALLYSIM_SKIP_BUILD:-}" ]]; then
	echo "[regenerate] building tallysim (CLI needs dist/) ..."
	yarn build
else
	echo "[regenerate] TALLYSIM_SKIP_BUILD set - skipping build (assuming a fresh dist/)"
fi

mkdir -p "$OUT_DIR"
for name in "${SPECS[@]}"; do
	echo "[regenerate] late-commit sweep: $name"
	node dist/cli/late-commit.js "$EXP_DIR/specs/$name.json" \
		--jsonl "$OUT_DIR/$name.jsonl" \
		--csv "$OUT_DIR/$name.csv"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done - $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
