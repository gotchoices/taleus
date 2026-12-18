#!/usr/bin/env bash
#
# Regenerate the checked-in settlement-smoke experiment data from the committed sweep specs, and fail unless the
# settlement path actually settled payments.
#
# It (re)builds tallysim, runs each consensus sweep spec — one per shortlisted settlement rule set, each on the
# settlement path (consensus.path "settlement") — through the Node `consensus` CLI (writing per-spec JSON-lines +
# CSV into out/), checks each spec's JSON-lines (below), then concatenates them into settlement-smoke.jsonl. The
# settlement nodes' log lines stream to stderr; a dropped-link cell writes a few.
#
# The check is the point of this experiment: it proves the settlement path end to end before rule sets are
# compared. It lives here rather than in a jest test because an in-suite run would add seconds to every
# `yarn test`, while experiments-manifest.test.ts (Layer 1) and ../verify.sh (Layer 2) already pin the bytes this
# script writes. Balanced holds need no check here: the runner throws on an unbalanced hold at the end of a run.
#
# The sweep is fully deterministic (seeded network / workload / conditions / identity streams): the same specs
# reproduce byte-identical output. Runs in well under a minute; almost all of it is the one stuck lift per
# dropped-link cell, which polls until the recovery give-up.
#
# The spec list and the combined filename live in manifest.json (the single source of truth, read below), shared
# with the experiments-manifest.test.ts guard.
#
# Usage: experiments/settlement-smoke/regenerate.sh
#
# verify.sh integration: TALLYSIM_OUT_DIR / TALLYSIM_COMBINED_DIR redirect the per-spec out/ files and the
# combined artifact (default: the committed locations); TALLYSIM_SKIP_BUILD=1 skips the `yarn build` below. See
# ../commit-vs-found/regenerate.sh for the full note.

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

# Exit non-zero unless the spec's records show the settlement path working: some cell committed a lift, no cell
# split a tally (one end moved value while the other did not), and — for the escalation ladder, whose abandonNeed
# is fixed before the route is known — some cell both committed and refused a query whose found routes the value
# did not fit. $1 = the spec's JSON-lines, $2 = the spec (its rule set name selects the ladder arm).
# NOTE: the ladder arm reads base.consensus.ruleSet.name only; if a spec ever varies consensus.ruleSet.name, key
# the arm on each record's params instead, or a varied-in ladder cell goes unchecked.
check_settled() {
	node -e '
		const fs = require("fs")
		const [jsonlPath, specPath] = process.argv.slice(1)
		const records = fs.readFileSync(jsonlPath, "utf8").trim().split("\n").map((line) => JSON.parse(line))
		const ruleSet = JSON.parse(fs.readFileSync(specPath, "utf8")).base.consensus.ruleSet.name
		const problems = []
		if (!records.some((r) => r.metrics.commitCount > 0)) problems.push("no cell committed a lift")
		const splitting = records.filter((r) => r.metrics.settlement?.splitTotal !== 0)
		if (splitting.length > 0) problems.push(`${splitting.length} cell(s) split a tally or carry no settlement metrics`)
		if (ruleSet === "escalation-ladder"
			&& !records.some((r) => r.metrics.commitCount > 0 && r.metrics.settlement?.valuesIllegalForRouteCount > 0)) {
			problems.push("no cell both committed and counted a values-illegal-for-route query")
		}
		if (problems.length > 0) {
			console.error(`[regenerate] CHECK FAILED for ${jsonlPath}: ${problems.join("; ")}`)
			process.exit(1)
		}
	' "$1" "$2"
}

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
	check_settled "$OUT_DIR/$name.jsonl" "$EXP_DIR/specs/$name.json"
	echo "[regenerate] check passed: $name"
done

echo "[regenerate] combining into $COMBINED"
: >"$COMBINED_DIR/$COMBINED"
for name in "${SPECS[@]}"; do
	cat "$OUT_DIR/$name.jsonl" >>"$COMBINED_DIR/$COMBINED"
done

echo "[regenerate] done — $(wc -l <"$COMBINED_DIR/$COMBINED") records in $COMBINED"
