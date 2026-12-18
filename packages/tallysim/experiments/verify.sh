#!/usr/bin/env bash
#
# Layer 2 of the experiment drift guard: a non-destructive, full regenerate-and-byte-diff.
#
# WHAT IT CATCHES. `experiments/` checks in the *results* of several simulator experiments next to the *specs*
# that produce them, and the experiment READMEs + docs/design.md quote numbers from those committed results.
# The most important staleness mode is: a code change alters the simulator's output, but the committed out/
# files are NOT regenerated — so the prose now describes numbers that no longer match the data on disk. The
# only thing that catches that is actually re-running each experiment and comparing bytes. This script does
# exactly that: it rebuilds the workspace, re-runs every byte-stable experiment into a throwaway temp dir, and
# byte-diffs the fresh output against the committed files.
#
# This is the STRONG half of a two-layer guard. The FAST half is Layer 1: the in-suite jest test
# `src/experiments-manifest.test.ts` (part of `yarn test`), which cheaply checks spec↔out↔combined *structural*
# consistency without running the engine. Layer 1 cannot catch engine-output drift; this script can. Both read
# the same per-experiment `manifest.json`, so they agree on which files each experiment owns.
#
# OUT-OF-BAND, NOT part of `yarn test`. It rebuilds and drives the real consensus/trading engine for several
# minutes total (~5-7 min wall-clock: route-existence seconds, found-vs-oracle <1 min, commit-vs-found ~2 min,
# trading-year pilot ~2 min, plus one workspace build). That is far too slow for per-commit `yarn test`. There
# is NO CI in this repo yet (no `.github/workflows/`), so there is no CI step to attach it to today either — it
# is a script a human (or an agent, or future CI once CI lands) runs deliberately. Output streams continuously
# (regenerate.sh echoes per-step / per-period lines; this script does not silently redirect to a log), so it
# never goes silent for the ~10-min idle window and is agent-runnable — but it is primarily a human/CI tool.
#
# NON-DESTRUCTIVE. Each covered regenerate.sh honours TALLYSIM_OUT_DIR / TALLYSIM_COMBINED_DIR output-redirect
# env vars (defaulting to the committed locations when unset). This script sets them to a fresh `mktemp -d`, so
# the working tree is never mutated — no `git restore`/`checkout`/`clean`/`stash` (forbidden) is needed. After
# a full run, `git status --porcelain packages/tallysim/experiments` must be clean; if it is dirty, the redirect
# is wired wrong. Temp dirs are trap-removed on every exit path (success, drift, engine error, early exit).
#
# SCOPE. Experiments are enumerated the same self-maintaining way as Layer 1: glob `experiments/*/manifest.json`
# and cover those with `"byteStable": true`. That is:
#   - COVERED: every experiment with a `"byteStable": true` manifest — today route-existence, found-vs-oracle,
#     commit-vs-found, late-commit-rate, voter-set-acceptance, and trading-year (pilot only — its showcase spec is
#     declared `outOfBand` in the manifest and is a multi-hour run, never touched here). The list is illustrative;
#     the glob above, not this comment, is authoritative.
#   - NOT covered, by design (no manifest): entity-scale, real-entity-scale — their out/run.log is wall-clock
#     TIMING, not byte-stable, so byte-diffing it would always fail. entity-cross-check — already a self-guarding
#     regenerate (its own regenerate.sh exits non-zero on disagreement), so running *that* is already the guard;
#     it is left out here to keep scope tight (it writes out/summary.json directly and has no OUT_DIR override).
#
# BUILD ONCE. A single topological `yarn build` runs up front (from the repo root) so tallynet / taleus-core /
# tallysim dist/ are all fresh — jest.config.ts notes that tallynet resolves via its gitignored built dist/, so
# a stale build would make this "verify" against old code and miss the very drift it exists to catch. Each
# regenerate.sh is then run with TALLYSIM_SKIP_BUILD=1 so it does not rebuild once per experiment.
#
# EXIT. 0 and a clear "all N experiments reproduce byte-identically" line when everything matches; non-zero with
# a summary naming every drifted/failed file otherwise. A diff in one experiment does NOT abort the rest — all
# drift is collected and reported so a maintainer can fix everything in one pass.
#
# Usage: experiments/verify.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# experiments/ -> packages/tallysim -> packages -> repo root.
REPO_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"

FAILURES=()
TMP_DIRS=()

# Remove every temp dir we created, on ANY exit path, so repeated runs do not accumulate throwaway output.
cleanup() {
	local d
	for d in "${TMP_DIRS[@]:-}"; do
		[[ -n "$d" && -d "$d" ]] && rm -rf "$d"
	done
}
trap cleanup EXIT

# Read one field from a manifest. $1 = manifest path (passed as argv, never interpolated into the JS string);
# $2 = a JS expression over the parsed object `m`. node -p runs as CommonJS regardless of "type":"module", so
# plain require('fs') is safe. A malformed manifest makes this fail loudly under `set -e` — the correct
# behaviour (and Layer 1 already guards manifests at commit time).
manifest_val() {
	node -p "const m = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')); $2" "$1"
}

# Byte-compare one freshly-regenerated file against its committed counterpart; record (don't throw) on mismatch
# so one run reports ALL drift. $1 = experiment name, $2 = committed path, $3 = fresh (temp) path.
diff_against_committed() {
	local exp="$1" committed="$2" fresh="$3"
	# Strip the experiments-dir prefix for a short, readable label (e.g. route-existence/out/foo.jsonl). Pattern
	# left unquoted deliberately — nested quotes in ${x#"$y"} mis-parse on the macOS bash 3.2 the sibling
	# scripts target, and a repo path carries no glob metacharacters.
	local label="${committed#$SCRIPT_DIR/}"
	if [[ ! -f "$fresh" ]]; then
		FAILURES+=("$exp: regenerate produced no $fresh (expected to match committed $label)")
		return
	fi
	if [[ ! -f "$committed" ]]; then
		FAILURES+=("$exp: no committed file at $label to compare against the freshly generated output")
		return
	fi
	if cmp -s "$committed" "$fresh"; then
		echo "[verify]   ok: $label reproduces byte-identically"
		return
	fi
	local excerpt
	excerpt="$(diff "$committed" "$fresh" 2>&1 | head -n 12 || true)"
	FAILURES+=("$exp: DRIFT in $label — committed data differs from a fresh regenerate:
$excerpt")
}

# --- Enumerate byte-stable experiments (self-maintaining; same glob + filter as Layer 1). -------------------
EXPERIMENTS=()
for mf in "$SCRIPT_DIR"/*/manifest.json; do
	[[ -e "$mf" ]] || continue
	exp="$(basename "$(dirname "$mf")")"
	if [[ "$(manifest_val "$mf" "m.byteStable !== false")" != "true" ]]; then
		echo "[verify] skipping $exp (byteStable:false — not byte-stable; wall-clock timing, not pinned data)"
		continue
	fi
	EXPERIMENTS+=("$exp")
done

# Guard the guard: if the enumeration ever empties (a refactor moved the manifests), fail loudly rather than
# "pass" vacuously having verified nothing.
if [[ ${#EXPERIMENTS[@]} -eq 0 ]]; then
	echo "[verify] FATAL: no byte-stable experiments found under $SCRIPT_DIR — nothing to verify." >&2
	exit 1
fi

echo "[verify] covering ${#EXPERIMENTS[@]} byte-stable experiment(s): ${EXPERIMENTS[*]}"
echo "[verify] (entity-cross-check is separately self-guarding; entity-scale / real-entity-scale are timing, not byte-stable)"

# --- Build once, topologically, so every dist/ the engine resolves at runtime is fresh. --------------------
echo "[verify] building the whole workspace (topological) so tallynet/taleus-core/tallysim dist/ are fresh ..."
if ! ( cd "$REPO_DIR" && yarn build ); then
	echo "[verify] FATAL: yarn build failed — cannot verify against a broken build." >&2
	exit 1
fi

# --- Regenerate each experiment into a temp dir and byte-diff against the committed files. ------------------
for exp in "${EXPERIMENTS[@]}"; do
	exp_dir="$SCRIPT_DIR/$exp"
	mf="$exp_dir/manifest.json"
	regen="$exp_dir/regenerate.sh"

	echo ""
	echo "=================================================================================="
	echo "[verify] $exp — regenerate into temp dir, then byte-diff against committed data"
	echo "=================================================================================="

	if [[ ! -x "$regen" ]]; then
		FAILURES+=("$exp: no executable regenerate.sh at $regen")
		continue
	fi

	# File-list fields only. verify.sh drives regenerate.sh and does NOT reconstruct the invocation, so it
	# never needs manifest.cli / manifest.extraArgs — regenerate.sh owns those. This keeps the two layers
	# agreeing on exactly one thing: which files an experiment produces.
	SPECS=()
	while IFS= read -r _s; do [[ -n "$_s" ]] && SPECS+=("$_s"); done < <(manifest_val "$mf" "(m.specs || []).join('\n')")
	combined="$(manifest_val "$mf" "m.combined == null ? '' : m.combined")"

	tmp="$(mktemp -d)"
	TMP_DIRS+=("$tmp")

	# Stream regenerate.sh's progress straight through (no silent redirect) and capture its exit via `if` so a
	# failing run is recorded, not fatal — one engine error must not abort verification of the rest.
	if TALLYSIM_OUT_DIR="$tmp/out" TALLYSIM_COMBINED_DIR="$tmp" TALLYSIM_SKIP_BUILD=1 bash "$regen"; then
		# NOTE: assumes every byteStable experiment emits BOTH out/<spec>.jsonl and .csv (a spec that produced
		# only one would spuriously drift here as a "regenerate produced no …" failure). True for all four
		# today; mirrors the same assumption in Layer 1 (src/experiments-manifest.test.ts). If a future
		# experiment emits only one, add a manifest `outputs` field and read extensions from it in both layers.
		for spec in "${SPECS[@]}"; do
			diff_against_committed "$exp" "$exp_dir/out/$spec.jsonl" "$tmp/out/$spec.jsonl"
			diff_against_committed "$exp" "$exp_dir/out/$spec.csv" "$tmp/out/$spec.csv"
		done
		if [[ -n "$combined" ]]; then
			diff_against_committed "$exp" "$exp_dir/$combined" "$tmp/$combined"
		fi
	else
		FAILURES+=("$exp: regenerate.sh FAILED (non-zero exit / engine error) — see streamed output above")
	fi
done

# --- Report. ------------------------------------------------------------------------------------------------
echo ""
if [[ ${#FAILURES[@]} -eq 0 ]]; then
	echo "=================================================================================="
	echo "[verify] PASS — all ${#EXPERIMENTS[@]} byte-stable experiments reproduce byte-identically:"
	printf '           - %s\n' "${EXPERIMENTS[@]}"
	echo "=================================================================================="
	exit 0
fi

echo "=================================================================================="
echo "[verify] FAIL — ${#FAILURES[@]} drift/failure(s) across the byte-stable experiments:"
echo "=================================================================================="
for f in "${FAILURES[@]}"; do
	echo ""
	echo "  ✗ $f"
done
echo ""
echo "[verify] Fix: run the named experiment's regenerate.sh and commit the refreshed out/ + combined files."
exit 1
