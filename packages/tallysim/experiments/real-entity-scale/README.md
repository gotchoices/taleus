# Experiment: real-entity-scale timing

**Question.** The real (`taleus-core`-backed) entity (`sim/real-entity.ts`) is "for small networks", where the
fast stand-in is "for large" ones (`packages/tallysim/docs/spec.md` § *What is real*). How big a network can the
**real accounting engine** actually sustain, how long does one **whole committed payment** take on it, and — the
reason the fast entity exists — what does the real engine cost *over* the fast one?

This is the **real-entity counterpart** to the sibling [`entity-scale/`](../entity-scale/) experiment. That one
times the fast entity's **discovery-only** cost (`materializeNetwork` → `buildSimNetwork` → `drawPaymentQueries`
→ `runQuery`). This one times the **whole payment** on the real entity, because the real entity's extra cost
over the fast entity is not in discovery — it is the per-committed-tally **finalize** (`RealStrand` +
`taleus-core`'s `applyResolution`) in booking. So the harness drives the full path `real-entity.test.ts`'s
`runEntity` drives: discover → drive the sign-and-settle lift (`runLiftForOutcome`) → **finalize** the committed
record onto the shared strands (`bookCommittedLift`), against the package's own built output rather than a
bespoke re-implementation.

Like its sibling, this is **not** a sweep — it does not vary a parameter and aggregate protocol metrics. It
measures real **wall-clock** cost (the oracle/protocol metrics elsewhere are simulated-clock time, not CPU
time).

## What it measures

One `scale-free` (Barabási–Albert) network per size, `edgesPerNode = 3` (mean degree ≈ 6), **unlimited**
capacity (isolates engine cost from capacity gating; every payment therefore routes and commits — the store
balances just grow, which is harmless here), depth bound `D = 6`, payment amount 10, at
`entityCount ∈ {100, 1,000, 10,000}` — fixed network seed `1000`, workload seed `2000`. For each size it
instantiates the real entity and builds the consensus network **once**, then runs a batch of full payments
**sequentially** against that one persistent sim (so the shared strands deplete across payments, as a real
sequential load would, rather than resetting each payment), timing each payment's real wall-clock cost
(discover + lift + finalize) and sampling `process.memoryUsage().rss` after each. It also sums each **phase**
(discover / lift / finalize) per size and prints the totals — so `out/run.log` itself shows *where* a payment's
time goes (the point of the experiment: discovery is shared with the fast entity; the finalize is the real
engine's distinctive per-committed-tally cost).

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs all three sizes, writes out/run.log
```

All three committed sizes fit Node's **default** V8 heap (peak RSS stays ≈ 1.5 GB at 10,000) and the whole run
finishes in ~1–2 minutes — comfortably under the 10-minute agent-run ceiling. The run is deterministic in its
**outcomes** (fixed network/workload seeds): rerunning reproduces the same found/commit results and the same
shape of result every time — but the wall-clock millisecond figures and RSS vary run to run (real CPU time, not
simulated time), as do the exact bytes of `out/run.log`. So (unlike the sibling **sweep** experiments'
`.jsonl`/`.csv` files, which are byte-pinned artifacts) `out/run.log` here is a **representative sample, not a
byte-pinned artifact** — the same convention the `entity-scale` sibling's log follows.

## Keep it to a few small sizes

The real entity is for small networks, and this experiment's cost is dominated by the same distributed
**discovery** search its sibling measures — which does not scale linearly (doubling `entityCount` does not double
the cost; see "Finding"). `real-scale-timing.mjs`'s sizes/queries/degree/depth/seeds are all CLI flags (its
header documents them) if you want another point, but prefer a handful of small sizes. A 50,000-entity point is
deliberately **not** committed: see "Ceiling".

## Finding

Recorded in [`../../docs/design.md`](../../docs/design.md) § The entity interface → *Scale*. In short, the
measured numbers (one representative run; Node v22, 8-core / 15 GB machine, default heap):

| entityCount | tallies | payments | mean/payment | p50 | p90 | max | peak RSS |
|---|---|---|---|---|---|---|---|
| 100 | 291 | 20 | ≈ 0.11 s | ≈ 0.11 s | ≈ 0.14 s | ≈ 0.21 s | ≈ 0.16 GB |
| 1,000 | 2,991 | 20 | ≈ 0.26 s | ≈ 0.14 s | ≈ 0.51 s | ≈ 1.1 s | ≈ 0.23 GB |
| 10,000 | 29,991 | 20 | ≈ 2.8 s | ≈ 1.6 s | ≈ 5.0 s | ≈ 11.5 s | ≈ 1.5 GB |

**Where the time goes (reproducible from `out/run.log` — the per-size phase batch totals the harness prints):**

| size | discover (batch) | lift (batch) | **finalize (batch)** | finalize / committed payment |
|---|---|---|---|---|
| 100 | ≈ 0.30 s | ≈ 1.6 s | ≈ **0.26 s** | ≈ **13 ms** |
| 1,000 | ≈ 2.5 s | ≈ 2.3 s | ≈ **0.31 s** | ≈ **16 ms** |
| 10,000 | ≈ 48 s | ≈ 7.6 s | ≈ **0.41 s** | ≈ **21 ms** |

This **refines** the "real is heavy" intuition rather than confirming it:

1. **Discovery dominates at scale, exactly as it does for the fast entity** — ≈ 86 % of the 10,000 batch is the
   `runQuery` fan-out, which is the *same* distributed search the sibling `entity-scale` experiment times on the
   fast entity. So the real entity's end-to-end *cooperative* payment is only marginally slower than a fast full
   payment and sustains the same sizes. The one-time setup (`buildSimNetwork` wiring the consensus network,
   ≈ 5 s at 10,000 — the `buildMs` column) is paid by **both** entities; building one `RealStrand` per tally
   adds negligibly on top. (The *sibling's* discovery-only setup is ≈ 30× cheaper — ≈ 0.16 s at 10,000 —
   precisely because it wires **no** consensus ports. That is the fast entity's real large-network win: the
   discovery-only sweeps, the simulator's bulk work, need none of this machinery.)
2. **The real engine's distinctive cost is the finalize** (`bookCommittedLift` → `applyResolution` onto the
   shared strand): ≈ 13–21 ms per committed payment, growing slowly with network size as hub nodes carry more
   tallies for `issuedWirePledges` to scan. The fast store's `book` is a plain balance decrement (≈ 0, under a
   millisecond per payment — a side run that times the *same* path on the fast entity measures its whole
   finalize batch at ≈ 1 ms vs the real entity's ≈ 170 ms at 10,000). *Per committed tally* that is the ~100×
   "far heavier than a decrement" the real strand is built to be — but a cooperative payment commits only a
   short route, so in absolute terms it adds milliseconds, not seconds, to a payment otherwise dominated by
   discovery. It is where tallies-per-payment or payments-per-run grow (long routes, or a full real-entity
   sweep) that this term, and the per-tally strand memory, decide the ceiling.

So the honest "when to pick each": the **fast** entity for large **discovery** work (the sweeps) — no consensus
machinery, ≈ 30× cheaper to build at scale; the **real** entity for real **accounting behaviour** (the finalize
gates, carried pledges, deadbeat recovery, voter nomination — its exclusive capabilities) on **small** networks,
where the per-tally finalize and the per-tally shared strand are affordable and the shared discovery ceiling
isn't hit.

## Memory curve (trading run)

This experiment times *discovery-only* RSS. The **trading run** (`cli/trade.js`, `sim/trading-run.ts`) keeps one
wired network alive for the whole run and accumulates per-node / per-tally history across every payment, so its
memory *grows with the run*. The `trade` CLI's opt-in `--mem` switch samples `process.memoryUsage()` once per
period onto the stderr progress line, and `--heapsnapshot <path>` writes one V8 heap snapshot near run end;
neither touches the JSONL/CSV bytes. Measured on the pilot economy (seed 0, real entity) — a representative
sample, like this experiment's wall-clock figures, not a byte-pinned artifact:

- **Per-lift release keeps the curve nearly flat.** The trading driver evicts each lift's history the moment
  the lift is fully booked — the session's discovery contexts on every node (`InMemoryNetwork.dropSession`,
  the dominant pre-release holder at ~56 %), the settled strand pledges and idempotency entries
  (`TallyStore.releaseLift`), and the strand's inspection ledger rows (kept only behind a test-only opt-in;
  production reads just the row COUNT for chit refs). See `sim/trading-run.ts` § Memory release. None of this
  moves an output byte — `../verify.sh` still pins the pilot exactly.
- **Residual growth is ≈ 0.012 MB `heapUsed` per entity-period** (≈ 12 KB — 4× below the pre-release
  0.048), i.e. ≈ 4.4 MB `heapUsed` / ≈ 6.5 MB RSS per entity over a 365-period year. Three of the four
  measured points (25–50 entities × 36–72 periods) sit on that slope; the 50 × 18 point reads lower because GC
  timing dominates once growth is this small. Extrapolated 500 × 365 showcase: ≈ 2.4 GB heapUsed / ≈ 3.5 GB
  RSS (hence the showcase's `--max-old-space-size=4096`, down from 12288); a 32 GB machine now carries roughly
  5,000 entities for a full year, wall-clock permitting. Full numbers, before/after: `../RESULTS.md`
  (2026-12-06, both entries).
- **What still grows** is mostly the consensus `MemoryTrxStore` (one settled record per node per lift, never
  evicted — the pre-release snapshot's distant-second holder at ~4 %) plus string/V8 overhead. Fine at the
  showcase scale above; if runs ever push well past 500 × 365, evict a transaction's consensus records at the
  same booking-complete point the other holders use.
- **The agent-runnable ceiling here is wall-clock, not memory.** A 100 × 36 trading run cannot finish in the
  agent idle budget (a single period runs many minutes once capacity strands — the same superlinear depth-6
  discovery cost described under *Finding*), though its memory is trivial (≈ 166 MB RSS). So the curve above is
  measured at ≤ 50 entities and extrapolated; the extrapolation slightly under-estimates at high entity counts,
  where a larger graph means a bigger wired-network baseline and more consensus records per lift (the dropped
  discovery contexts no longer scale the END-of-run heap, only its transient per-lift peak).

## Ceiling

10,000 entities is the comfortable agent-runnable real-entity ceiling (≈ 1–2 min for the whole batch, peak RSS
≈ 1.5 GB on the default heap). A **50,000**-entity point is deliberately not committed here: it inherits the
*same* discovery ceiling the fast entity hits at 50,000 — the default heap OOMs partway through, and a minority
of `(from, to)` pairs cost **minutes** each (the `degree^D = 6^6 ≈ 46,656 ≈ entityCount` connectivity threshold;
see the sibling's README and `docs/design.md` § Scale) — **plus** the real store's per-tally strand memory on
top. That needs a raised heap (`NODE_OPTIONS=--max-old-space-size=12288`) and more wall-clock than the agent-run
idle budget allows, so it is **not agent-runnable** — run it out-of-band (human/CI):

```
NODE_OPTIONS=--max-old-space-size=12288 node real-scale-timing.mjs --sizes 50000 --queries 12
```

The ceiling is a property of the distributed **discovery** search at this `(degree, depth, entityCount)` point
sitting at the connectivity threshold — not of the real accounting engine per se, which (per the decomposition
above) adds only milliseconds per payment on top.
