# Experiment results log

One dated entry per notable run, newest first, so past results stay findable after an experiment is
regenerated. Each entry: date, commit, experiment and spec, scale, headline numbers, and where the output is.

- **In-band** experiments pin their output in `<experiment>/out/`; regenerating overwrites it, so the entry's
  commit is how to recover that run's files (`git show <commit>:<path>`).
- **Out-of-band** runs (e.g. `trading-year` showcase) write dated files (`out/<YYYY-MM-DD>-<spec>.*`); commit
  the ones worth keeping and link them here.
- Ad-hoc runs (viewer, MCP) earn an entry only when their result matters; say how to reproduce (seed, params).

The detailed reading of each experiment stays in its README § Finding and tallysim `docs/design.md`.

## 2026-12-19 — voter-set acceptance re-run, `nomination-backed` reading added (ticket `13.991.3-tallynet-nominator-liability-acceptance`)

- Commit: `d395a0e2` (in-band; regenerated output pinned in `voter-set-acceptance/out/*.{jsonl,csv}` + the
  combined `voter-set-acceptance/voter-set-acceptance.jsonl`, superseding the 2026-12-18 run below). Recover the
  earlier four-reading run's files with `git show 3e500c80:<path>`.
- What: adds a fifth trust reading, **`nomination-backed`** (the nominator-liability reading, parent question
  5), to the acceptance engine and all seven committed specs, then regenerates the sweep. Under it a party
  accepts any voter the route's **proposer** bonds for (the proposer's own tally partners), so acceptance turns
  on the proposer's degree, not on every party's neighbourhood — no hubs, no route-length cliff. The four
  earlier readings' records are byte-identical to the 2026-12-18 run (stripping the new lines reproduces the old
  22,032-record artifact exactly).
- Scale: **23,256 records** across the same 102 `(cell × seed)` runs (228 per cell × seed = the original 216 +
  12 for `nomination-backed`, which has no fraction ladder); same 6,445 of 10,200 drawn payments routed (63 %).
- Headline (routed-weighted mean `shareAcceptable`, whole sweep): `nomination-backed` `3-of-4`/split **0.74**
  overall and still **0.67** at six parties, where `partners-of-partners` has already fallen to 0; it is the one
  hub-free reading with no length cliff and the **lowest voter concentration of any reading** (top-voter share
  0.09–0.17 vs the hub tier's 1.00). Payee-vs-payer proposer differ by ≤ 0.004 in aggregate.
- Full tables (Table 5 onward, the L=4–6 comparison, concentration, endpoint mirror) and the plain-language
  finding: `voter-set-acceptance/README.md` § *Finding*; indexed for the formal model in tallynet
  `formal/findings/runs.md`. What it suggests for lift-model C7 is a reading for the developer, carried in the
  ticket's review handoff.

## 2026-12-19 — voter-set policy trade-off (ticket `13.97.3-voter-set-policy-experiment`)

- Commit: `058908c7` (in-band; output pinned in `voter-set-policy/out/*.{jsonl,csv}` + the
  combined `voter-set-policy/voter-set-policy.jsonl`). Recover a past run's files with `git show <commit>:<path>`.
- What: whether **choosing** a lift's voter set (not just checking one exists) can spread the load across many
  hubs — the follow-on to voter-set acceptance. Adds a selection-**policy** axis (`minimal`, `share-cap` over
  `k ∈ {0.05,0.1,0.2,0.3,0.5}`, `rotating-panel` `uniform`/`least-used`, `mixed`) on top of `rule × test ×
  trust × well-known-fraction`, swept on `uniform` / `scale-free` (`N ∈ {100,1000}`, unlimited capacity) and the
  capacity-aware `profiled` population (N=1000), at `D = 8`, 100 routes/cell, seeds `[1,2,3]`. Trust restricted
  to `well-known` + `partners+well-known` (partners-of-partners ruled out; `partners` kept as a zero-hub floor);
  `all-participants` dropped (no selection freedom). Answers debate gate 2.
- Scale: 61,479 records across 69 `(cell × seed)` runs; 4,688 of 6,900 drawn payments routed (68 %), routes
  2–9 parties long (67 % at L = 4–6, where the gate is read). `N = 10000` deliberately deferred (cost; see
  README § Cost).
- Headline (routed-weighted, split test, **acceptance restricted to L = 4–6**): **gate 2 is met with margin**,
  but only on a well-known hub tier and only with a *rotating* panel. `rotating-panel least-used` at hub
  fraction `f ≈ 0.1–0.2` holds split acceptance ≈ **1.00** while cutting top-voter share from the `minimal`
  notary's **1.00** down to **0.03** (single-referee) / **0.11** (`3-of-4`) / **0.20** (`5-of-7`) — all well
  below 0.5 — and cuts two/three-hub **collusion exposure** to **~0.055**. `share-cap` trades acceptance for
  spread and gives no pair-collusion benefit (its pair exposure equals its single-voter share). Under
  **`partners`** trust (no hubs) **every** policy gives **0 %** L = 4–6 split acceptance. Spread improves with
  hub-pool size (`N × fraction`); network family barely matters.
- Full trade-off curve, collusion, per-voter-load, the trust contrast, the honest left end (fewer than `n`
  hubs), per-seed stability and the size effect: `voter-set-policy/README.md` § *Finding*. What the gate-2
  verdict implies for the design is in the ticket's review handoff, not decided here.

## 2026-12-18 — voter-set acceptance (ticket `13.95.3-voter-set-experiment`)

- Commit: `3e500c80` (in-band; output pinned in `voter-set-acceptance/out/*.{jsonl,csv}` + the combined
  `voter-set-acceptance/voter-set-acceptance.jsonl`). Recover a past run's files with
  `git show <commit>:<path>`.
- What: how often a payment route has a voter set **every party on it accepts**, swept over `rule × test ×
  trust reading × well-known fraction` on the `uniform` / `scale-free` generators (`N ∈ {100,1000,10000}`,
  unlimited capacity) and the capacity-aware `profiled` population (N=1000), at depth `D = 8`, 100 routes per
  cell, seeds `[1,2,3]`.
- Scale: 22,032 records across 102 `(cell × seed)` runs; 6,445 of 10,200 drawn payments routed (63 %), routes
  2–9 parties long (peak at 4–6). Each `N=10000` spec runs ~2.5–3 min; full matrix, no cell-shrinking needed.
- Headline (routed-weighted mean `shareAcceptable`, whole sweep): under **`partners`** trust `3-of-4` is
  acceptable on 60 % of routes under the C7 test but only 4 % under split/stall, and `single-referee` on 13 %
  (short routes only); **`partners-of-partners`** lifts `3-of-4`/C7 to 100 % and the strict tests to ~49 %;
  under **`well-known`** trust the fixed-size rules reach ~100 % with a hub fraction of just 1–5 %, but **one
  hub sits in every acceptable set** (top-voter share 1.00) — a notary design. `all-participants` is the one
  rule whose well-known acceptance rises gradually (needs `f ≈ 0.5` for C7≥0.9) and the one with low
  concentration. Network shape (profiled > scale-free > uniform) matters only at the margins.
- Full tables (one per trust reading, by-length, composition, concentration, well-known-fraction-needed) and
  the plain-language finding: `voter-set-acceptance/README.md` § *Finding*. What it suggests for lift-model C7
  is in the ticket's review handoff, not decided here.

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
