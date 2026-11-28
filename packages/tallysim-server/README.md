# tallysim-server

The Node **host** around the platform-neutral `tallysim` `World`. It holds **one** running simulation and
exposes the `World` command set as **MCP tools over stdio**, so an AI agent can generate a tally network, drive
a payment, inject faults, and read the result — one tool call at a time.

This package owns the two things the `tallysim` core deliberately does not: **transport** (an MCP server) and
**disk** (reading `load`/`--setup` files, writing `save` output). All simulation logic lives in `tallysim`; the
host is a thin shell (see `src/world-host.ts`) that forwards each command into the `World` through a single
serialising dispatch queue.

## Run it

```
tallysim-server [--root <dir>] [--out <dir>] [--setup <path>] [--help]
# or, from this package:
yarn workspace tallysim-server build && node packages/tallysim-server/dist/bin.js --root ./sandbox
```

- `--root <dir>` — the disk root **every** tool path is confined to (default: the process cwd). A `load { path }`
  or a `--setup` file that resolves outside the root is refused — a tool call can never read or write arbitrary
  disk.
- `--out <dir>` — where `save` writes its files (default: the root; resolved within the root).
- `--setup <path>` — a startup world installed before any client attaches: a serialised network, a scenario
  whose `network` is a generator recipe, or a bare generator recipe. A `{ materialized }` scenario is **rejected**
  (JSON cannot carry the `Infinity` credit limits a live network may hold — save it as a serialised network
  instead). A bad setup file fails fast at boot.

The process speaks the MCP protocol on stdout; it exits cleanly on stdin EOF (a client's clean close) or on
SIGTERM/SIGINT. Point an MCP client (e.g. Claude) at the command and the twelve tools below appear.

## The tool surface — one tool per command

snake_case tool names map to the camelCase `World` command discriminants. All tools tag the issuer `agent`.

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
| `save` | write the trace and/or metrics to the out dir; see the 64 KiB rule below |
| `inject_fault` | inject a timed fault (`target`, `kind`, `fromTime`) and re-run the attempt; returns a `faultId` |
| `remove_fault` | remove a fault by `faultId` and re-run the attempt without it |

**A command failure is a normal result, not a protocol error.** A reachable failure (proceed-before-discover, a
route that does not exist, a path escape) comes back as a JSON payload with `ok: false` and a plain-language
`error` — the tool does **not** set `isError`. The agent reads `ok`/`error` and recovers. Only *schema-invalid*
input is auto-rejected by the SDK at the boundary (surfaced as an `isError` result), before any command runs.

### A worked agent sequence

```
load { network: <diamond> }                         → ok, setup: { entityCount: 4, tallyCount: 4 }
start_payment { from: 0, to: 3, amount: 10, depth: 4 } → ok
discover                                             → discovered: { found: true, planCount: 2 }
list_plans                                           → plans: [ { index:0, hops:2, capacity:100, voters:[0] }, … ]
inject_fault { target:{entity:2}, kind:'refuse', fromTime:0 } → faultId: "f0"
proceed { planIndex: 1 }                             → settled: { planIndex:1, outcome:'void' }
query { what:'payment' }                             → answer: { outcome:'void', reason:'refused-promise' }
save { what:'both' }                                 → saved: { trace:{ path, bytes, content }, metrics:{ … } }
```

### The 64 KiB save-inline threshold

`save` always writes each file to the out dir and returns a **path reference** (`path`, `bytes`). It *also*
returns the file's bytes inline (`content`) only when the file is at most **64 KiB** (`SAVE_INLINE_MAX_BYTES`).
A large trace can grow to many megabytes, so above the threshold it is a path reference **only** — one tool
result can never flood the transport. Metrics and a tiny trace (the usual agent-driven case) come back inline.

## Tests, and the stale-`dist` caveat

Two suites:

- **`src/mcp-server.test.ts`** — an in-memory client/server pair. Imports the host from **source**, so it is the
  **authoritative** logic check regardless of build freshness. Fast; no child process.
- **`src/e2e-spawn.test.ts`** — a real child process running the built `dist/bin.js`, driven over stdio. The
  fidelity check (actual executable, actual transport, actual process shutdown). Its `beforeAll` rebuilds **this**
  package so `dist/bin.js` is fresh.

**Caveat:** the spawn suite's child resolves `tallysim`/`tallynet` via their built `dist/` (package `exports`),
and the in-memory suite's `tallysim` import does the same — jest does **not** map `tallysim` to source. So after
any change to `tallysim` source, run `yarn build` (topological) before `yarn test`, or the suites exercise a
**stale engine**. The repo's `yarn build && yarn test` does this in the right order.
