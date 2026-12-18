#!/usr/bin/env bash
#
# Regenerate the four bundled viewer sample traces from the checked-in scenario files in scenarios/.
#
# Each sample is ONE readable payment, recorded by the tallysim `trace` CLI from a bare SimScenario (the
# scenario carries a `consensus` block, so the trace drives the sign-and-settle lift the viewer's One-payment
# steps 4-5 replay). A single query index is pinned per sample with `--query <i>`, so the file records just
# that one payment and the header lists only it. The samples and their pinned query indices are:
#
#   commit   29 -> 6   query 0   a clean 3-hop payment that commits
#   void     19 -> 18  query 6   a 3-hop payment a refuser on the route voids (refused-promise)
#   no-path  17 -> 2   query 1   depth-limited: a 4-hop path exists but the search depth is 3, so none is found
#   large    477 -> 923 query 2  a 2000-entity network; a 4-hop payment that commits
#
# The run is fully deterministic (seeded network / workload / consensus-identity streams and the two-pass
# trace recorder): the same scenarios reproduce BYTE-IDENTICAL traces at a fixed tallysim/tallynet version
# (the header embeds both versions, so a version bump changes only those header fields). `large` (2000
# entities) takes under ~10s
# here; the other three are near-instant. Progress is echoed between runs so the output stream never goes
# silent (wrap this script in `| tee` if you want a log; do not redirect it to a file silently).
#
# How each query index was chosen: generate a sample with NO --query (records all drawn queries), read the
# header's queries[]/lifts[] and the consensus events to find the index with the intended outcome, then pin it.
# See ../../../tallysim/src/cli/trace.ts for the CLI and README.md for what each sample demonstrates.
#
# Usage: packages/tallysim-viewer/public/samples/regenerate.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TALLYSIM_DIR="$(cd "$SCRIPT_DIR/../../../tallysim" && pwd)"
TRACE_CLI="$TALLYSIM_DIR/dist/cli/trace.js"

# name:query-index, in a fixed order so the run is stable sample to sample.
SAMPLES=(commit:0 void:6 no-path:1 large:2)

echo "[regenerate] building tallysim (the trace CLI needs dist/) ..."
( cd "$TALLYSIM_DIR" && yarn build )

for entry in "${SAMPLES[@]}"; do
	name="${entry%%:*}"
	query="${entry##*:}"
	echo "[regenerate] tracing sample '$name' (--query $query) ..."
	node "$TRACE_CLI" "$SCRIPT_DIR/scenarios/$name.json" \
		--query "$query" \
		--out "$SCRIPT_DIR/$name.trace.ndjson"
done

echo "[regenerate] done — wrote:"
ls -1 "$SCRIPT_DIR"/*.trace.ndjson
