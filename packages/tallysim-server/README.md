# tallysim-server

The Node **host** around the platform-neutral `tallysim` `World`. It holds **one** running simulation and
exposes the `World` command set as **MCP tools over stdio**, so an AI agent can generate a tally network, drive
a payment, inject faults, and read the result — one tool call at a time. With `--ws-port`, it **also** serves a
**websocket** transport over the same world, so a browser viewer — or any number of clients — can watch and
drive that one running simulation live, every command labelled by who issued it.

This package owns the two things the `tallysim` core deliberately does not: **transport** (an MCP server) and
**disk** (reading `load`/`--setup` files, writing `save` output). All simulation logic lives in `tallysim`; the
host is a thin shell (see `src/world-host.ts`) that forwards each command into the `World` through a single
serialising dispatch queue.

## Run it

From the repo root, `yarn sim:server` builds whatever this package needs and starts it ws-only (no MCP/stdio
client expected in a bare terminal) on the viewer's documented default port — equivalent to
`tallysim-server --ws-port 8787 --no-stdio`. `yarn sim` also starts the `tallysim-viewer` dev server alongside it,
labelling each process's output, and Ctrl-C stops both.

To drive it directly (e.g. as an MCP client's command, or with different flags):

```
tallysim-server [--root <dir>] [--out <dir>] [--setup <path>] [--ws-port <n>] [--no-stdio] [--help]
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
- `--ws-port <n>` — **also** open a websocket transport on TCP port `n` (alongside MCP/stdio, in the same
  process) so a browser viewer — or any number of clients — can watch and drive the **one** running world live
  (see "The websocket transport" below). Omitting it is MCP-only (headless). A taken port fails fast at boot;
  `0` binds an ephemeral port (used by the tests). The two transports share one world and one dispatch queue, so
  an agent command and a viewer command can never interleave.
- `--no-stdio` — never attach the MCP/stdio transport; ws-only. Requires `--ws-port` (otherwise nothing would
  keep the process listening). For a bare terminal run (`yarn sim:server`) where stdin is not an MCP client, so
  it must not be read as one.

The process speaks the MCP protocol on stdout; it exits cleanly on stdin EOF (a client's clean close) or on
SIGTERM/SIGINT (which closes both transports). Point an MCP client (e.g. Claude) at the command and the twelve
tools below appear. With `--no-stdio`, stdin is never touched and SIGTERM/SIGINT closes the websocket listener.

## The tool surface — one tool per command

snake_case tool names map to the camelCase `World` command discriminants. All tools tag the issuer `agent`.

| tool | what it does |
|------|--------------|
| `generate` | generate a network from a seeded generator (`generator`, `params`, `capacity`, `seed`) and install it. Optional: `medium` (`message`, the default, or `record` — every search and lift step a record on the tallies), `search` (record only: `ends`, `spread`), `entity` (`fast`, the default, on both media; `real` on the record medium only), and network `conditions` (latency / `dropFraction` / `sleepingFraction` / `lateFraction`) with `conditionsSeed` + discovery `budget` — omit all three for an instant, reliable network. The tool description lists each generator's required `params` keys (e.g. `scale-free` needs `entityCount`, `edgesPerNode`), read straight from the generators so it can't drift |
| `load` | install a pre-built network — inline `network`, or a `path` to a serialised-network file (within the root); `medium`, `search` and `entity` as for `generate` |
| `start_payment` | start one attempt (`from`, `to`, `amount`, `depth`, optional `shape: linear\|circular`). Fails (`ok:false`) with no network installed, or with `from`/`to` outside the installed network's entity ids |
| `discover` | run route discovery on the current attempt; returns `{ found, planCount }`. Also plays the recorded trace to the end (`play: false` to hold the cursor) |
| `list_plans` | the found plans (path / terms / capacity / hops / voters), in discovery order |
| `proceed` | settle a plan (omit `planIndex` ⇒ the shortest-plan default; or pass one from `list_plans`). Also plays the newly-recorded settle events to the end (`play: false` to hold the cursor) |
| `step` | advance the recorded-trace playback cursor by `event` or `phase` |
| `run` | advance the cursor to the end of the recorded trace |
| `query` | read end-of-run state: `entity`/`tally` (needs `id`), `payment`, `metrics`, `network` (the installed serialised network, absent before any generate/load) |
| `save` | write the trace and/or metrics to the out dir; see the 64 KiB rule below |
| `inject_fault` | inject a timed fault (`target`, `kind`, `fromTime`) and re-run the attempt; returns a `faultId`. Also plays the re-run's trace to the end (`play: false` to hold the cursor). Node and link faults (`offline`, `cut-link`, `slow`, `slow-link`) run on both media. On the record medium `refuse`, `non-relay`, `silent` and `deadbeat` are the party's behaviour for the whole attempt (`fromTime: 0`); on the message medium they are refused (no entity there declares them), and `vote-void` runs on neither |
| `remove_fault` | remove a fault by `faultId` and re-run the attempt without it. Also plays the re-run's trace to the end (`play: false` to hold the cursor) |

**A command failure is a normal result, not a protocol error.** A reachable failure (proceed-before-discover, a
route that does not exist, a path escape) comes back as a JSON payload with `ok: false` and a plain-language
`error` — the tool does **not** set `isError`. The agent reads `ok`/`error` and recovers. Only *schema-invalid*
input is auto-rejected by the SDK at the boundary (surfaced as an `isError` result), before any command runs.

### A worked agent sequence

```
load { network: <diamond> }                         → ok, setup: { entityCount: 4, tallyCount: 4 }
start_payment { from: 0, to: 3, amount: 10, depth: 4 } → ok
discover                                             → discovered: { found: true, planCount: 2 }
list_plans                                           → plans: [ { index:0, hops:2, path:["…","…"], terms:[{…},{…}], capacity:100, voters:[0] }, … ]
inject_fault { target:{tally:1}, kind:'cut-link', fromTime:0 } → faultId: "f0"
proceed { planIndex: 0 }                             → settled: { planIndex:0, outcome:… }
query { what:'payment' }                             → answer: { outcome:…, reason:… }
save { what:'both' }                                 → saved: { trace:{ path, bytes, content }, metrics:{ … } }
```

### The 64 KiB save-inline threshold

`save` always writes each file to the out dir and returns a **path reference** (`path`, `bytes`). It *also*
returns the file's bytes inline (`content`) only when the file is at most **64 KiB** (`SAVE_INLINE_MAX_BYTES`).
A large trace can grow to many megabytes, so above the threshold it is a path reference **only** — one tool
result can never flood the transport. Metrics and a tiny trace (the usual agent-driven case) come back inline.

## The websocket transport (`--ws-port`)

With `--ws-port <n>`, the same host also serves a websocket. A client attaches, immediately receives a **snapshot**
to render the current state, and then a **live, ordered stream** of every applied command — whoever drove it
(agent over MCP, or another viewer). The client drives the world by sending `command` frames. Each connection is
tagged with a **distinct** per-connection issuer label: the first browser keeps the bare `'viewer'`, later ones
get `viewer 2`, `viewer 3`, … (a monotonic per-process counter, never reused). That label rides the connection's
own snapshot as `you`, so a browser renders its own actions as "you" and every other viewer's verbatim. Multiple
clients may attach and drive at once; v1 relies on the issuer tags to show who did what (there is no explicit
"who is in control" mode yet).

Every frame is a JSON object with a `type` discriminant:

| direction | frame | meaning |
|-----------|-------|---------|
| client → server | `{ type: 'command', command: <Command> }` | a raw camelCase `World` command (e.g. `{ cmd: 'startPayment', from, to, amount, depth }`), validated and dispatched under this connection's own viewer label. The ws `load` is **inline `network` only** — a browser can never ask the server to read its disk. |
| server → client | `{ type: 'snapshot', snapshot, you }` | sent once on attach, to that client only: the serialised network, active faults, the current `query payment` answer, the command log, and `you` — this connection's own assigned issuer label (a command whose issuer equals `you` is the client's own). |
| server → client | `{ type: 'applied', result }` | broadcast to **all** clients, one per dispatched command, in strict `seq` order. A client's own command returns here too (no separate reply). A `save` result's bytes are reduced to presence booleans — the bytes are never broadcast. |
| server → client | `{ type: 'error', error }` | to the offending client only: a malformed/invalid frame. The world and other clients are untouched. |

A schema-valid but doomed command (proceed-before-discover) is still dispatched and comes back as an `applied`
frame with `ok: false` — only *malformed* frames get an `error` reply. A client that falls too far behind (a
bounded send buffer) is dropped rather than allowed to stall the shared world; a reconnecting client gets a
**fresh** snapshot, not a replay of what it missed.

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
