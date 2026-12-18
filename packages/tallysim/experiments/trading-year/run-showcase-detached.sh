#!/usr/bin/env bash
#
# Launch the year-long SHOWCASE trading run detached, in its own git worktree, so it can run for hours or days
# without being disturbed by work in the main tree (tess rebuilding dist/, committing with `git add -A`).
#
# What it does:
#   1. `git worktree add --detach <dir> <commit>` — a second checkout pinned to one commit, outside this tree.
#   2. `yarn install` + build tallysim and its workspace dependencies there.
#   3. Starts regenerate-showcase.sh there under `setsid nohup`, so it survives this shell and terminal closing.
#   4. Everything the run writes stays in the worktree's experiments/trading-year/out/:
#        <date>-showcase.{jsonl,csv}   the results
#        run.log                       build + per-period progress (stdout and stderr)
#        run.pid                       the detached process id
#        run.exit                      written on exit: exit code and end time
#
# Afterwards: copy the results worth keeping into the main repo, log the run in ../RESULTS.md, then
# `git worktree remove <dir>`.
#
# Usage: run-showcase-detached.sh [--dry-run] [--commit <rev>] [--dir <path>] [--heap-mb <n>]
#   --commit   revision to run (default: HEAD)
#   --dir      worktree location (default: <repo>/../taleus-runs/showcase-<YYYY-MM-DD>)
#   --heap-mb  V8 heap ceiling (default: 4096; measured estimate ~2.4 GB used, extrapolated — keep well under free RAM)
#   --dry-run  print what would happen; change nothing

set -euo pipefail

DRY_RUN=0
COMMIT=HEAD
HEAP_MB=4096
DIR=""

usage() {
	sed -n '/^# Usage:/,/^# *--dry-run/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

parse_args() {
	while [[ $# -gt 0 ]]; do
		case "$1" in
			--dry-run) DRY_RUN=1 ;;
			--commit) COMMIT="$2"; shift ;;
			--dir) DIR="$2"; shift ;;
			--heap-mb) HEAP_MB="$2"; shift ;;
			-h|--help) usage; exit 0 ;;
			*) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
		esac
		shift
	done
}

# Print a command; run it unless --dry-run.
run() {
	echo "+ $*"
	if [[ $DRY_RUN -eq 0 ]]; then
		"$@"
	fi
}

parse_args "$@"

REPO="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
REV="$(git -C "$REPO" rev-parse --short "$COMMIT")"
STAMP="$(date +%F)"
: "${DIR:=$(dirname "$REPO")/taleus-runs/showcase-$STAMP}"
EXP_REL="packages/tallysim/experiments/trading-year"
OUT="$DIR/$EXP_REL/out"

echo "[showcase-detached] repo:     $REPO"
echo "[showcase-detached] commit:   $REV ($COMMIT)"
echo "[showcase-detached] worktree: $DIR"
echo "[showcase-detached] heap:     ${HEAP_MB} MB"
[[ $DRY_RUN -eq 1 ]] && echo "[showcase-detached] DRY RUN — nothing will be changed"

if [[ -e "$DIR" ]]; then
	echo "[showcase-detached] $DIR already exists; pick another --dir or remove it (git worktree remove)" >&2
	exit 1
fi

run mkdir -p "$(dirname "$DIR")"
run git -C "$REPO" worktree add --detach "$DIR" "$REV"
run mkdir -p "$OUT"

# The detached job: build, run, record the exit. Single-quoted so it expands inside the job, not here.
JOB='
	cd "$DIR"
	echo "[job] started $(date -Is) on $(hostname), commit $REV"
	yarn install --immutable
	yarn workspaces foreach --recursive --topological --from tallysim run build
	NODE_OPTIONS="--max-old-space-size=$HEAP_MB" "$EXP_REL/regenerate-showcase.sh"
'
FINISH='code=$?; echo "exit=$code end=$(date -Is)" > "$OUT/run.exit"; echo "[job] finished $(date -Is), exit $code"'

echo "+ setsid nohup bash -c '<build + regenerate-showcase.sh; record exit>' > $OUT/run.log 2>&1 &"
if [[ $DRY_RUN -eq 0 ]]; then
	DIR="$DIR" REV="$REV" HEAP_MB="$HEAP_MB" EXP_REL="$EXP_REL" OUT="$OUT" \
		setsid nohup bash -c "trap '$FINISH' EXIT; set -e; $JOB" > "$OUT/run.log" 2>&1 < /dev/null &
	echo $! > "$OUT/run.pid"
	echo "[showcase-detached] launched, pid $(cat "$OUT/run.pid")"
fi

cat <<EOF

Progress:   tail -f $OUT/run.log
Running?    kill -0 \$(cat $OUT/run.pid) && echo running
Finished:   cat $OUT/run.exit        (appears when the job ends)
Stop it:    kill -- -\$(cat $OUT/run.pid)
Clean up:   git -C $REPO worktree remove $DIR   (after copying results out)
EOF
