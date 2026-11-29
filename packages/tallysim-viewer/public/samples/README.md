# Viewer samples

Four small, bundled payment traces the TallySim viewer offers on its empty-state start card and under
**Open ▸ Samples**. Each is a single readable payment, recorded by the `tallysim` `trace` CLI from a
checked-in scenario in [`scenarios/`](scenarios/). They ship in the viewer's static `public/` dir, so the
build copies them to the `dist/` root and the viewer fetches them at runtime — no server.

| Sample | File | Payment | Entities | What it shows |
|---|---|---|---|---|
| **Commit** | `commit.trace.ndjson` | 29 → 6, 3 hops | 30 | A payment finds a clean multi-hop path and **commits**: the route turns teal (promised) then green (committed). This is the headline "Watch a sample payment". |
| **Void** | `void.trace.ndjson` | 19 → 18, 3 hops | 30 | A refuser sits **on the taken route** (entity 4, mid-path) and signs no-promise, so the lift **voids** with reason `refused-promise` — the path flashes crimson and clears. No voter ever votes; the void happens in the promise phase. |
| **No path** | `no-path.trace.ndjson` | 17 → 2, none found | 30 | The search finds **no route**: it is **depth-limited**. A 4-hop path exists (and carries the amount — see below), but the search depth is 3, so the spread stops at the depth bound. |
| **Large** | `large.trace.ndjson` | 477 → 923, 4 hops | 2,000 | The same mechanics on a 2,000-entity network — the readability stress case. One payment finds a 4-hop path and **commits**; **Fit to payment** frames the coloured part out of the crowd. |

All four are **scale-free** networks (`edgesPerNode: 2`, mean degree ≈ 4) with a **lognormal** capacity
distribution, so finite credit capacities span a range the edge thickness/colour ramp exercises. Amounts are a
constant 10.

## No path: a path exists, deeper than the search

The no-path sample is **depth-limited, not disconnected**. For the payment 17 → 2:

- the search depth is **3** (`workload.depth: 3` in `scenarios/no-path.json`);
- the true shortest path through the whole network is **4 hops** (confirmed by breadth-first search over the
  network, ignoring capacity), and that 4-hop path *does* carry the amount — the identical scenario at depth 6
  finds and commits it.

So the viewer's step-2 whole-network comparison can truthfully say *"a path exists (4 hops) but the search
depth was 3."* It is **not** a capacity dead end and **not** a genuinely unreachable pair.

## Regenerating

Run [`regenerate.sh`](regenerate.sh) (it lives here and writes the four `*.trace.ndjson` beside itself):

```sh
packages/tallysim-viewer/public/samples/regenerate.sh
```

It builds `tallysim` first (the CLI needs its `dist/`), then records each sample with its pinned `--query`
index. The runs are **fully deterministic** — same seeds **and same package versions** ⇒ **byte-identical**
traces — so a second run leaves `git diff` clean. (The trace header embeds the `tallysim` and `tallynet`
package versions, so bumping either version and regenerating changes only those header fields; that is
expected, not a determinism failure.) `large` (2,000 entities) takes under ~10 s; the rest are near-instant.

**After a tallynet/tallysim _behaviour_ change (not just a version-string bump), re-verify the outcomes.** A
protocol change can shuffle which drawn query hits which outcome, so a pinned `--query` index may silently
drift (e.g. the void sample's chosen query could start committing). No automated test guards this — after
regenerating, re-inspect each trace against its intended outcome: `commit`/`large` settle `commit` with a
`voter-vote`; `void` settles `void` with a `promise-signed` `NP` from an on-route signer and **no** `voter-vote`;
`no-path` has only discovery events (no `plan-found`, no `settled`). Re-pick indices as below if any drifted.

### Scenario shape (if you edit `scenarios/*.json`)

Each file is a **bare `SimScenario`** (not a sweep spec): one object with `network`, `workload`, a `conditions`
block, a `consensus` block (its *presence* is what drives the sign-and-settle lift the viewer replays),
`conditionsSeed` and `consensusSeed`. The `--query <i>` index pinned in `regenerate.sh` selects the one drawn
query recorded; re-pick it by generating with no `--query` and reading the header's `queries[]`/`lifts[]` plus
the consensus events (`settled`, `promise-signed`, `voter-vote`). See `../../../tallysim/src/cli/trace.ts`.

The `conditions` block carries a **constant 200 ms per-link latency** (`{ "latency": { "kind": "constant",
"value": 200 } }`), so every delivery advances the simulator's virtual clock and each recorded event gets a real,
non-zero time — that is what makes the payment **visibly unfold** when the viewer plays it (without latency every
event lands at `time: 0` and the replay is a still image). The latency is **constant**, so it draws no randomness
and is **kept well under the smallest per-round discovery budget** (round 0 is 2000 ms), which means it changes
only the timestamps — never which route is found or whether a lift commits/voids. The `conditionsSeed` is a no-op
for a constant latency (nothing random is drawn) and is present only for convention. **If you change the latency**,
keep it well under the round budget and re-verify every outcome above — a latency that overruns a round budget can
silently shift which route is chosen, and one that overruns the ~600 000 ms code lifetime can turn a commit into an
`expired` void.
