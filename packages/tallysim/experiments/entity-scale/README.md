# Experiment: entity-scale timing

**Question.** The fast entity (`sim/fast-entity.ts`) exists "for large networks" that the real
`taleus-core`-backed entity would be too slow for (`packages/tallysim/docs/spec.md` § *What is real*). How
large a network does a **discovery-only** run actually sustain, and how long does one payment-discovery
query take, at that size?

This is **not** a sweep like its siblings ([`route-existence/`](../route-existence/),
[`found-vs-oracle/`](../found-vs-oracle/)) — it doesn't vary a parameter and aggregate protocol metrics. It
measures real **wall-clock** cost (the oracle/protocol metrics elsewhere are simulated-clock time, not CPU
time), through the same discovery path those tiers run: `materializeNetwork` → `buildSimNetwork` →
`drawPaymentQueries` → `runQuery` (`src/sim/harness.ts`). `scale-timing.mjs` drives that path directly against
the package's own built output, rather than a bespoke re-implementation, so the numbers reflect what the
simulator actually runs.

## What it measures

One `scale-free` (Barabási–Albert) network per size, `edgesPerNode = 3` (mean degree ≈ 6), **unlimited**
capacity (isolates discovery cost from capacity gating), depth bound `D = 6`, payment amount 10, at
`entityCount ∈ {10,000, 50,000}` (the spec's own example sizes) — fixed network seed `1000`, workload seed
`2000`. For each size it builds the network and discovery wiring once, then runs a batch of payment-discovery
queries **sequentially** (each driven to clock-idle before the next is issued, as a real sequential discovery
load would be), timing each query's real wall-clock cost and sampling `process.memoryUsage().rss` after each.

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs both sizes, writes out/run.log
```

The 50,000-entity size needs a **raised V8 heap** — Node's default old-space limit (~4.3 GB on a typical
machine) OOMs partway through its batch (see "Finding" below); `regenerate.sh` sets
`NODE_OPTIONS=--max-old-space-size=12288`. The run is fully deterministic (fixed network/workload seeds):
rerunning reproduces the same query outcomes and the same shape of result every time — the wall-clock
millisecond figures themselves vary run to run (real CPU time, not simulated time), as do the exact bytes of
`out/run.log`, which is why (unlike the sibling experiments' `.jsonl`/`.csv` files) that log is not treated as
a byte-pinned artifact.

Runs in a few minutes total — comfortably under the 10-minute agent-run ceiling, but not "seconds, not
minutes" the way the oracle's bounded BFS is (see `docs/design.md` § Oracle → *Cost guidance for the
runner*): discovery's distributed search costs far more per query at this scale, which is the whole point
of this measurement.

## Keep it to two sizes

Unlike the sweep experiments, growing this one is expensive by design — doubling `entityCount` does not
double the cost (see "Finding"). If you need a third point, prefer a size **off** the `degree^D ≈ N`
threshold (e.g. a shallower depth or lower `edgesPerNode`) to avoid repeating the 50k ceiling, or budget
several minutes and a raised heap if you want another point *at* the threshold.

## Finding

Recorded in [`../../docs/design.md`](../../docs/design.md) § The entity interface → *Scale*. In short:
10,000 entities completes comfortably on Node's default heap (every query answers in a few seconds, worst
case ~11s over the 20-query batch). 50,000 entities hits a real ceiling: the default heap OOMs, and even with
a raised heap the per-query cost is heavily tailed — most queries answer in well under a second to a few
seconds, but a couple of pathological `(from, to)` pairs cost 40 seconds and 4.5 minutes, driving peak RSS
from ~2 GB to ~6.3 GB. This isn't a cross-query memory leak; it's that mean degree 6 at depth 6 puts
`degree^D ≈ 46,656` almost exactly at `entityCount = 50,000` — the same connectivity threshold the
`route-existence` experiment identifies as where a random target becomes reachable within the depth bound —
so many searches must fan out across most of the hub-heavy graph before terminating, and the real
decentralised protocol (no global "visited" dedup, unlike the oracle's linear BFS) pays for that in both time
and memory. The ceiling is a property of this specific `(degree, depth, entityCount)` point sitting at the
threshold, not of entity count alone.
