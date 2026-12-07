# tallysim

Platform-neutral simulator for Taleus tally networks. It answers Taleus's central research question in two
independent halves: **how connected must a tally network be before a payment can usually find a route
through it** (measured by a whole-graph *oracle*), and **does the real `tallynet` routing protocol find the
routes the oracle proves exist** (measured by replaying the protocol on the same graphs).

**Status:** network-model tier, oracle, **and the experiment runner + CLI** built. The package builds, tests
and lints, and ships:

- the plain, JSON-serialisable **network data model** (`src/model.ts`) — entities (nodes) joined by tallies
  (edges), with an `Infinity` ↔ `null` serialisation sentinel for unlimited credit limits;
- the **directed-capacity model** (`src/capacity.ts`) — how much value a tally can carry each way before a
  credit bound, deliberately omitting trading-variable fees;
- the **capacity/balance distributions** (`src/distributions.ts`) — `unlimited`, `constant`, `uniform`,
  `lognormal`;
- four seeded **network generators** (`src/generators/`) — `uniform` (Erdős–Rényi), `scale-free`
  (Barabási–Albert), `clustered` (communities + bridges), `small-world` (Watts–Strogatz);
- pure **structural utilities** (`src/structure.ts`) — degree histogram / mean degree, and connected
  components / largest-component fraction via union-find;
- the **compiled directed-capacity graph view** (`src/graph-view.ts`) — a `Network` compiled into CSR typed
  arrays for fast search;
- the whole-graph **oracle** (`src/oracle.ts`) — route existence + shortest length (bounded BFS),
  self-payment / circular-clearing cycles, max-flow (Edmonds–Karp), and capped clearing-cycle availability,
  anchored by an independent brute-force / min-cut verification harness;
- the **experiment harness** — the scenario/sweep model (`src/scenario.ts`), the streaming sweep runner
  (`src/runner.ts`), pure metric aggregation (`src/metrics.ts`), JSON-lines + CSV serialisers generic over the
  metrics shape (`src/serialize-records.ts` for the oracle sweep, `src/serialize-sim-records.ts` for the
  discovery sweep), and the Node-only CLIs (`src/cli/sweep.ts`, `src/cli/simulate.ts`, `src/cli/trace.ts`);
- a first checked-in experiment (`experiments/route-existence/`) measuring P(route exists) vs. connectivity.

The protocol-replay tiers come in later tess tickets.

Run a sweep (reads a `SweepSpec` JSON file, streams JSON-lines, optionally writes a CSV summary). `sweep` runs
the whole-graph oracle; `simulate` runs the real `tallynet` discovery protocol over a simulated network, and can
additionally dump a replayable trace of the sweep's base scenario:

```
yarn workspace tallysim sweep <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
yarn workspace tallysim simulate <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--concurrent] \
    [--trace <trace.ndjson> [--query <i> ...] [--seed <n>]]
```

**Farming independent jobs.** These runs are independent, so a batch of them wastes most of a machine run one
at a time. The `farm` CLI *farms out* a list of jobs — each job is one invocation of an existing CLI
(`sweep`/`simulate`/`trade`/`consensus`) against a spec file — across a fixed number of parallel **slots** on
this machine, then optionally concatenates the per-job outputs into one combined artifact in **job order**, so
the result is byte-identical to running them sequentially regardless of slot count:

```
yarn workspace tallysim farm <spec.json> [--slots <n>] [--summary <path>] [--hosts <file>]
```

`--slots` defaults to the CPU count. With **`--hosts <file>`** the farm spreads the run across several machines
on your LAN over `ssh`: it builds locally, `rsync`s the built tree out to a scratch dir on each worker (no
per-host `git`/`yarn install`/build — only `node` >= 18 + `ssh` key auth + `rsync`), runs the jobs there, and
copies each result back. A `localhost` entry in the host file stays local, so you can mix your own machine into
the pool. The host file (`{ workers: [{ host, user?, slots? }], remoteRoot? }`) carries real hostnames, so keep
it out of git — copy the tracked [`experiments/farm-demo/hosts.example.json`](experiments/farm-demo/) template
to a gitignored `hosts.json`. The one-command LAN trial is [`experiments/farm-demo/`](experiments/farm-demo/)
(`./run.sh`). See [docs/design.md](docs/design.md) § *Farming independent jobs across slots*.

- [docs/design.md](docs/design.md): the canonical simulator design — tiers, model, capacity model,
  generators, PRNG, oracle, the runner/experiments tier, and the first experiment's finding.
- [experiments/route-existence/](experiments/route-existence/): the first checked-in experiment —
  committed specs, data, and a deterministic `regenerate.sh`.

TallySim reuses `tallynet`'s seeded PRNG (`SeededRandom`, via the `tallynet/testing` subpath export) so a
single seed replays graph generation and, in later tiers, the protocol's own randomness. The core is
browser-safe (no Node globals, no `Math.random`, no result depending on unordered-key iteration); the only
Node-specific file is the CLI (`src/cli/`).

## Driving the simulator from an agent

Beyond the batch CLIs above, tallysim ships a **control tier** (`src/world/`): one running simulation driven
through a single command vocabulary, one command at a time — generate a network, start a payment, watch it
search, pick a route, settle it, inject a fault, read the outcome. **Three clients share that one command set:**
an AI agent over MCP (the `tallysim-server` package), the `world` CLI (scripted single-world runs), and the
browser viewer's future live worker. (The batch CLIs — `sweep`/`simulate`/`consensus`/`trace` — are the *other*
way to drive the simulator: they run whole batches, not one stepped world.)

### Over MCP (`tallysim-server`)

Build, then point an MCP client at the built host — the repo's `.mcp.json` already wires it as `tallysim-server`:

```
yarn build
node packages/tallysim-server/dist/bin.js [--root <sandbox>] [--out <dir>]
```

`--root` confines every tool disk path (a `load { path }`, the startup `--setup` file) to one directory, and
`--out` is where `save` writes — pass them to sandbox an agent's file access. Twelve tools map one-to-one to the
command set (snake_case tool → camelCase command); every tool tags the issuer `agent`:

| tool | what it does |
|------|--------------|
| `generate` | generate a network from a seeded generator (`generator`, `params`, `capacity`, `seed`) and install it |
| `load` | install a pre-built network — inline `network`, or a `path` to a serialised-network file (within the root) |
| `start_payment` | start one attempt (`from`, `to`, `amount`, `depth`, optional `shape: linear\|circular`) |
| `discover` | run route discovery on the current attempt; returns `{ found, planCount }` |
| `list_plans` | the found plans (capacity / hops / voters), in discovery order |
| `proceed` | settle a plan (omit `planIndex` ⇒ the shortest-plan default; or pass one from `list_plans`) |
| `step` | advance the recorded-trace playback cursor by `event` or `phase` |
| `run` | advance the cursor to the end of the recorded trace |
| `query` | read end-of-run state: `entity`/`tally` (needs `id`), `payment`, `metrics` |
| `save` | write the trace and/or metrics to the out dir (large trace → a path only; small → inline too) |
| `inject_fault` | inject a timed fault (`target`, `kind`, `fromTime`) and re-run the attempt; returns a `faultId` |
| `remove_fault` | remove a fault by `faultId` and re-run the attempt without it |

A reachable command failure (proceed-before-discover, a route that does not exist, a path escape) comes back as
a normal JSON result with `ok: false` and a plain-language `error` — not a protocol error — so an agent reads
`ok`/`error` and recovers. A **worked sequence** (generate/load a small network → pay → inject a fault → read
the outcome):

```
load { network: <diamond> }                          → ok, setup: { entityCount: 4, tallyCount: 4 }
start_payment { from: 0, to: 3, amount: 10, depth: 4 } → ok
discover                                              → discovered: { found: true, planCount: 2 }
list_plans                                            → plans: [ { index:0, hops:2, capacity:100, voters:[0] }, … ]
inject_fault { target:{entity:2}, kind:'refuse', fromTime:0 } → faultId: "f0"
proceed { planIndex: 1 }                             → settled: { planIndex:1, outcome:'void' }
query { what:'payment' }                             → answer: { outcome:'void', reason:'refused-promise' }
save { what:'both' }                                 → saved: { trace:{ path, bytes, content }, metrics:{ … } }
```

The `<diamond>` is a 4-entity serialised network — `A(0)→D(3)` routes two disjoint ways `A→B→D` / `A→C→D` — the
same net the server's `src/e2e-spawn.test.ts` builds. See [`packages/tallysim-server/README.md`](../tallysim-server/README.md)
for the full tool/schema reference, the 64 KiB save-inline rule, and the `--ws-port` websocket transport.

### Scripted, headless (`world` CLI)

`world` drives **one** `World` through a command **script** — the same command set as MCP, fed from a file
instead of a live transport — so a run is reproducible and diffable:

```
yarn workspace tallysim world <script.(nd)json> [--out <dir>]
```

The script is a JSON **array** of command objects (or **NDJSON**, one per line). Each element is a `Command`,
plus one CLI-only convenience `{ "cmd": "load", "path": "<file>" }` (the CLI reads that serialised-network file;
the core `load` takes an inline network). Every command is tagged `issuer: 'cli'`; the CLI prints each
`CommandResult` as a JSON line and, for a `save`, writes `trace-seq<n>.ndjson` / `metrics-seq<n>.json` to the
out dir (default: cwd) and prints the written path(s). It **fails fast** — the first `ok: false` stops the run
and exits non-zero. An example script (ending in a trace save):

```json
[
  { "cmd": "load", "path": "diamond.json" },
  { "cmd": "startPayment", "from": 0, "to": 3, "amount": 10, "depth": 4 },
  { "cmd": "discover" },
  { "cmd": "proceed" },
  { "cmd": "save", "what": "trace" }
]
```

`world` is the single-world scriptable client; `trace` (above) is the multi-query **batch** recorder — it records
many queries over one shared sim with full scenario provenance, so it sits with the batch CLIs, not the command
set. See [docs/design.md](docs/design.md) § Control for the command set and the one-world/many-worlds split.
