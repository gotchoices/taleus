# Demo: farm a sweep across your LAN

A one-command trial of the job farm's **LAN transport** — running a batch of independent simulator jobs on
several machines on your local network at once, over `ssh`, instead of one at a time on your laptop. It sweeps
a small closed trading economy across four seeds and merges the results into one file.

This is a **standalone example**, not a checked-in experiment: it has no `specs/` folder, no `manifest.json`
and no committed `out/`, so the experiment drift guards leave it alone. Nothing here is byte-pinned — it is a
thing you run, not a result we assert.

## What it runs

- [`scenario.json`](scenario.json) — a small closed supply-chain economy (24 entities, 18 periods — a scaled-down
  copy of the [trading-year pilot](../trading-year/README.md)). One run takes **~45 s**.
- [`farm.json`](farm.json) — the farm spec: run the `trade` CLI over `scenario.json` once per seed
  (`seeds: [1, 2, 3, 4]`), writing a `jsonl` + `csv` per seed into `out/`, and concatenating the four `jsonl`
  parts **in seed order** into `out/demo.jsonl`.

Each seed is an **independent, deterministic run**: its output bytes depend only on its arguments (the scenario
+ the seed), never on which machine happened to run it. So `out/demo.jsonl` is the **same file whichever worker
ran which seed** — that is the whole point of the farm's job-order determinism.

## The one-command trial (click-level manual check)

1. **Put your machines in a host file.** Copy the template and edit in your real hosts:

   ```
   cd packages/tallysim/experiments/farm-demo
   cp hosts.example.json hosts.json       # hosts.json is gitignored — your hostnames never get committed
   $EDITOR hosts.json
   ```

   Each `workers` entry is `{ "host": "<hostname>", "user": "<ssh user>", "slots": <n> }`:
   - `user` defaults to your local `$USER` if omitted.
   - `slots` (how many jobs that machine runs at once) defaults to the machine's **core count**, probed over
     ssh; `--slots <n>` on the command line is the fallback if the count can't be probed.
   - A `"host": "localhost"` entry runs jobs **locally** (no ssh), so you can mix your own machine into the pool.
   - `remoteRoot` (optional, default `~/.tallysim-farm`) is the base scratch dir created on each worker.

2. **Run it.**

   ```
   ./run.sh
   ```

   `run.sh` builds the workspace, then farms the sweep across your hosts. (Pass a path to use a different host
   file: `./run.sh /path/to/other-hosts.json`.)

3. **Watch, then look at the result.** Per-host progress lines stream as the jobs run, each prefixed with the
   host and slot that is running it:

   ```
   farm: [box-a.local] preflight — checking node and probing cores
   farm: [box-a.local] node 20, 8 slot(s); creating scratch ~/.tallysim-farm/run-1a2b3c/
   farm: [box-a.local] syncing built tree (first sync copies the repo; later runs are incremental)
   [box-a.local#1] seed-1: started
   [box-a.local#1] period 5/18: committed 31/40, cleared 6, called-due 0, stranded 0
   [box-b.local#1] seed-2: started
   ...
   farm: 4 job(s) ok across 12 slot(s) on 2 worker(s) in 51200ms — summary at experiments/farm-demo/out/farm-summary.json
   ```

   When it finishes, the merged series is at `experiments/farm-demo/out/demo.jsonl` (one trading-run header line
   + one line per period, per seed, in seed order), with the per-seed parts beside it as `seed-*.{jsonl,csv}` and
   a provenance `farm-summary.json` (which host ran which seed, and how long each took).

## How the LAN transport works (and what to expect)

- **Build distribution is rsync, not install.** The farm builds locally, then `rsync -a`s the whole repo tree
  (symlinks preserved) to a per-run scratch dir on each worker, and runs
  `node <scratch>/packages/tallysim/dist/cli/trade.js` there. No `git`, no `yarn install`, no build on the
  worker — only `node` + `ssh` + `rsync`. The **first** sync to a given machine copies the repo (minutes); every
  later run is a cheap incremental delta.
- **Per-host assumptions.** Each worker must be reachable by `ssh` with **key auth already set up** (the farm
  never prompts for a password — it would hang, so a password-only host is dropped), and have `node` (>= 18) and
  `rsync` installed. Linux and macOS workers both work; Windows is out of scope.
- **A flaky or missing host doesn't sink the run.** A host that fails preflight (unreachable, old node, broken
  sync) is **dropped with a warning** and the farm runs on the rest; if a host is lost mid-job, that job is
  retried once (on the next free slot). The run fails only if *no* worker survives preflight, or a single job is lost
  twice / fails deterministically (a bad spec).
- **Cleanup.** On full success the per-run scratch dir is removed from each worker; on failure it is left in
  place (the run log says where) so you can inspect it.
