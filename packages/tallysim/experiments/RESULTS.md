# Experiment results log

One dated entry per notable run, newest first, so past results stay findable after an experiment is
regenerated. Each entry: date, commit, experiment and spec, scale, headline numbers, and where the output is.

- **In-band** experiments pin their output in `<experiment>/out/`; regenerating overwrites it, so the entry's
  commit is how to recover that run's files (`git show <commit>:<path>`).
- **Out-of-band** runs (e.g. `trading-year` showcase) write dated files (`out/<YYYY-MM-DD>-<spec>.*`); commit
  the ones worth keeping and link them here.
- Ad-hoc runs (viewer, MCP) earn an entry only when their result matters; say how to reproduce (seed, params).

The detailed reading of each experiment stays in its README § Finding and tallysim `docs/design.md`.

## 2026-12-06 — trading-run memory release (ticket `debt-tallysim-trading-memory-release`)

- What: the trading driver now RELEASES each lift's history at its booking-complete point (the sequential-lift
  invariant makes that point clean): the session's discovery contexts on every node
  (`ParticipantStore.dropSession` + `InMemoryNetwork.dropSession`, which also clears that session's consensus
  nonce-map entries), the settled strand pledges and `seenDecisions` idempotency entries
  (`TallyStore.releaseLift` → `RealStrand.pruneSettled`), and the strand's inspection ledger rows (replaced by
  a monotonic count for the chit refs; rows retained only behind a test-only `retainLedger` opt-in). Eviction
  is strictly opt-in/driver-called — the consensus + discovery sweeps and the viewer call none of it.
- **Byte-identity held:** `experiments/verify.sh` PASS — all 4 byte-stable experiments, including the pinned
  `trading-year/out/pilot.{jsonl,csv}`, reproduce byte-for-byte with eviction live. Pilot wall-clock unchanged
  (~2:03); pilot peak RSS 215 → 171 MB.
- **Memory curve, before → after** (same method/scales as the profile entry below: end `heapUsed` minus
  period-1 `heapUsed`, seed 0, pilot economy, real entity; representative, not byte-pinned):

  | scale (ent × per) | peak RSS | end heapUsed | growth | growth ÷ (ent×per) |
  |---|---|---|---|---|
  | 25 × 36 | 190 → 170 MB | 96 → 68 MB | 39 → 10.5 MB | 0.043 → 0.012 MB |
  | 50 × 18 | 201 → 171 MB | 101 → 60 MB | 42 → 1.5 MB | 0.047 → 0.002 MB |
  | 50 × 36 | 246 → 178 MB | 137 → 70 MB | 87 → 19.7 MB | 0.048 → 0.011 MB |
  | 50 × 72 | 361 → 215 MB | 231 → 92 MB | 181 → 41.9 MB | 0.050 → 0.012 MB |

  Residual slope ≈ **0.012 MB heapUsed per entity-period** (4× below the pre-release 0.048; the 50 × 18 point
  reads lower because GC timing dominates once growth is this small) ⇒ ≈ 4.4 MB heapUsed / ≈ 6.5 MB RSS per
  entity-year. Extrapolated (NOT run) 500 × 365 showcase: ≈ **2.4 GB heapUsed / ≈ 3.5 GB RSS** (was ≈ 8.8 /
  ≈ 13 GB) — `regenerate-showcase.sh` now defaults `--max-old-space-size=4096` (was 12288). A 32 GB machine
  now carries ≈ 5,000 entities for a full year (was 1,300–1,400) — the binding ceiling stays WALL-CLOCK (the
  superlinear discovery cost `real-entity-scale` documents), not memory.
- **What still grows:** mostly the consensus `MemoryTrxStore` (one settled record per route node per lift,
  never evicted — the profile's distant-second holder) plus string/V8 overhead. Tripwire noted in
  `sim/trading-run.ts` § Memory release: if runs push well past 500 × 365, evict a transaction's consensus
  records at the same booking-complete point.

## 2026-12-06 — trading-run memory profile (ticket `debt-tallysim-trading-memory-profile`)

- What: added opt-in `--mem` / `--heapsnapshot` switches to the `trade` CLI (stderr/side-channel only —
  JSONL/CSV stay byte-identical), then measured how a trading run's heap grows with entity count and period
  count, and named the biggest retainers. Representative sample (not byte-pinned): seed 0, pilot economy, real
  entity, on a loaded dev machine. Reproduce: copy `specs/pilot.json`, set `network.population.size` /
  `trading.periods`, run `node dist/cli/trade.js <spec> --seed 0 --mem [--heapsnapshot <path>]`.
- **Memory curve.** End-of-run `heapUsed` minus period-1 `heapUsed` (the trading-accumulated heap, baseline
  removed), four points:

  | scale (ent × per) | peak RSS | end heapUsed | growth | growth ÷ (ent×per) |
  |---|---|---|---|---|
  | 25 × 36 | 190 MB | 96 MB | 39 MB | 0.043 MB |
  | 50 × 18 | 201 MB | 101 MB | 42 MB | 0.047 MB |
  | 50 × 36 | 246 MB | 137 MB | 87 MB | 0.048 MB |
  | 50 × 72 | 361 MB | 231 MB | 181 MB | 0.050 MB |

  Growth is linear in **entities × periods**: ≈ **0.048 MB heapUsed per entity-period** (≈ 48 KB), i.e. ≈ 17.5
  MB heapUsed per entity over a 365-period year; RSS ≈ 1.5–1.6× heapUsed ⇒ ≈ **27 MB RSS per entity-year**
  (matches the showcase script's "~24 MB/entity" note). Extrapolated (NOT run) 500 × 365 showcase: ≈ 8.8 GB
  heapUsed / ≈ 13 GB RSS — consistent with the showcase's `--max-old-space-size=12288`. 32 GB machine, ~24 GB
  practical heap, full year ⇒ ≈ 1,300–1,400 entities (matches the ticket's 1,000–2,000 estimate).
- **Caveat — the ceiling that actually bites is WALL-CLOCK, not memory.** The curve was measured at ≤ 50
  entities because that is the CPU-affordable regime: a 100 × 36 run could not complete (a single period ran
  many minutes once capacity stranded — the superlinear depth-6 discovery cost this experiment's sibling
  `real-entity-scale` documents), while its memory was trivial (166 MB RSS at period 1). So the extrapolation
  assumes per-entity-period heap cost stays constant; it slightly UNDER-estimates at high entity counts,
  because a discovery search over a larger graph touches more nodes and saves more contexts per one-off.
- **Top retainers** (50 × 72 snapshot: 3.14 M nodes, 221 MB shallow; attributed by dominator-tree retained
  size, since `StoredContext`/`StoredPledge`/`PledgeRow` are TS interfaces ⇒ anonymous `object:Object`):
  - **tallynet `MemoryParticipantStore.contexts` (discovery `StoredContext` map) — 123.5 MB over 50 nodes:
    DOMINANT** (~56 % of the whole snapshot once the Objects/arrays/strings it uniquely holds are charged in).
  - consensus `MemoryTrxStore` (records) — 9.4 MB over 50 nodes: secondary (not among the ticket's original 3).
  - **`RealStrand` (`pledges` map + `finalizedLedger` array — the ticket's holders 2 & 3) — 2.3 MB over 70
    tallies: negligible** (~2 %).
  - Mix for interpretability: 2,589 one-off (49.7 %) / 2,625 repeat payments — so even at ~half one-off,
    discovery-context retention beats RealStrand ≈ 56×.
  - The plan's fourth candidate holder, `seenDecisions` (one entry per booked `(lift, tally)` in
    `buildRealStore`), did **not** surface among the top retainers — it folds into the un-attributed remainder
    (~86 MB: the wired graph itself, strings, V8 overhead), so it is small and not a release target.
- **Refines the ticket's hypothesis:** MemoryParticipantStore is confirmed dominant; RealStrand is far smaller
  than feared. The release ticket (`debt-tallysim-trading-memory-release`) should target holder (1) first —
  drop expired-session `StoredContext`s (`saveContext`'s own doc says they "may be dropped once the session
  expires"; `MemoryParticipantStore` never drops any) — and treat `finalizedLedger` (never read in production
  beyond `.length`) as a small secondary. The period metrics read only each tally's settled `BalanceState`, so
  releasing this history can stay byte-identical, as the ticket anticipated.

## 2026-12-05 — trading-year pilot (experiment since retired with the legacy real entity)

- Commit: `b5486f1` (output `trading-year/out/pilot.{jsonl,csv}`).
- Scale: closed economy, 36 periods, 2,073 payments, 2 injected refusers, real entity, seed 0.
- Commit rate 63.0 %; success given a route 69.0 %; settled outside the network 26.0 %.
- Clearing: 213 of 576 attempts committed (288 found no loop, 75 refused); 880 units of capacity recovered.
- Called due: 28 debts, 1,194 units. Bad-actor failures by distance from a refuser: d0 61, d1 93, d2+ 74
  (d2+ are one-shot route give-ups, not value losses).
