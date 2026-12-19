# Experiment: voter-set policy — the acceptance-vs-spread trade-off

**Question.** The sibling [`voter-set-acceptance`](../voter-set-acceptance/README.md) experiment found that
letting parties trust **well-known hubs** makes almost every route acceptable under a fixed-size voting rule —
but that **one hub then sits in the chosen voter set of essentially every route** (top-voter share ≈ 1.00). A
design that leans on one notary is both a concentration-of-power problem and a collusion target ("two colluding
hubs could split every lift"). This experiment asks the follow-on question: **is there a way to *choose* the
voter set — among the many acceptable sets — that spreads the load across many hubs, keeping acceptance high
while pushing top-voter share and collusion exposure far down?** It is the measurement behind **gate 2** of the
ballot-voting debate ([`ballot-voting-debate.md`](../../../tallynet/formal/findings/ballot-voting-debate.md) § 5):

> ≥ 80 % **split**-test acceptance on routes of **L = 4–6 parties**, under `well-known` and
> `partners+well-known` trust, with **top-voter share well below 0.5**. Report the whole trade-off curve, not
> only pass/fail.

Like the baseline, this is a **measurement over network shape** answered by the whole-graph oracle — it never
runs the protocol. It **measures**; it does not rule on lift-model C7 or on whether the hub-voter design is
promoted. The reading of what the curve means for the debate's gate 2 is in the ticket's review handoff, not
here.

The selection-policy engine (`src/voter-set/policy.ts`), the sweep runner (`src/voter-set/policy-runner.ts`,
driven by `cli/voter-set-policy.ts`) and the spread/collusion metrics (`src/voter-set/policy-metrics.ts`) are
described in [`../../docs/design.md`](../../docs/design.md) § *Runner / experiments → Voter-set policy*. This
README states the specs and the finding.

## What a run varies

This is the baseline voter-set matrix (**voting rule × acceptance test × trust reading × well-known fraction**)
with one extra innermost axis — the **selection policy** — and two restrictions the debate fixed:

- **Voting rule** — the **choosing rules only**: `single-referee` (1 of 1), `3-of-4` (4 of 3), `5-of-7` (7 of
  5). `all-participants` is dropped: its voters *are* the route parties, so there is nothing to choose (the
  baseline experiment already measures its low concentration). The runner rejects it.
- **Acceptance test** — `split` is the headline (the debate's gate), with `c7` and `stall` carried for the full
  picture. For a party `p` let `u` be how many of the chosen voters `p` does not trust; the route is accepted
  iff every party passes `u ≤ t`, with `t = Q−1` (`c7`), `2Q−n−1` (`split`), `n−Q` (`stall`).
- **Trust reading** — `well-known` (`p` plus the network's top-degree hubs) and `partners+well-known` (the
  union with `p`'s own tally partners) — the two readings gate 2 names. **`partners-of-partners` is excluded**
  (the debate ruled it out: trust rests only on a party's own tallies). Plain **`partners`** is kept as a
  **floor reference** — it carries no hubs, so it shows what the policies can (and cannot) do without a
  recognised-hub tier.
- **Well-known fraction** — the share of the network recognised as hubs, over the **short ladder**
  `[0.01, 0.02, 0.05, 0.1, 0.2]`. The fixed-size rules saturate acceptance by `f ≈ 0.01–0.05`, so the expensive
  `f → 1` corner is omitted here; the baseline experiment carries the full `0 … 1` ladder for existence.
- **Selection policy** (the new axis) — **how** the voter group is picked among the acceptable sets:
  - `minimal` — the existence engine's first-feasible set (the proposer-biased baseline; same answer the
    `voter-set-acceptance` experiment reports). This is the concentrated starting point every policy tries to
    beat.
  - `share-cap` (swept over `k ∈ {0.05, 0.1, 0.2, 0.3, 0.5}`) — no voter may sit in more than a fraction `k` of
    the chosen sets; the existence search re-runs per route with capped voters made ineligible. Lost acceptance
    (when the cap leaves nothing feasible) is the policy's price for spread.
  - `rotating-panel` in both `uniform` and `least-used` modes — draw the whole group from the pool of hubs
    **every** route party trusts (so every pick is universally trusted, `u = 0` for all parties). `uniform`
    draws `n` at random; `least-used` takes the `n` least-used hubs (the strongest spreader). `|pool| < n` ⇒
    the route is unacceptable (not enough universally-trusted hubs).
  - `mixed` — one route party plus `n−1` pool hubs, verified against the test before use (dilutes hub usage by
    one slot; degenerate for `single-referee`, where `n = 1` means the party alone).

Each record carries the full spread/collusion metrics: `shareAcceptable` and the per-length
`acceptableByLength` buckets, the chosen-set **composition** (`onRoute`/`outsider`/`wellKnown`), the
**concentration** (`topVoterShare`, distinct voters, greedy 50/90 % cover), the **per-voter load**
distribution, and the **collusion exposure** — the share of acceptable routes whose chosen set contains the
single most-supported smallest-splitting coalition of size `s = max(1, 2Q−n)` (`s = 1` for single-referee, `2`
for `3-of-4`, `3` for `5-of-7`).

## Specs (`specs/*.json`)

Five committed specs, one per generator per size, listed in [`manifest.json`](manifest.json) order. All hold
the amount at a constant 10, draw 100 routes per cell over seeds `[1, 2, 3]`, and use depth `D = 8` (the most
permissive bound — longest routes in play). The policy matrix (3 rules × 3 tests × 3 trust readings × the
fraction ladder × 9 policies = **891 records per `(cell × seed)` run**) is identical across all five; only the
network differs.

| spec | generator | capacity | size `N` | connectivity swept |
|---|---|---|---|---|
| `uniform-100` / `-1000` | `uniform` (Erdős–Rényi) | unlimited | 100 / 1000 | `meanDegree ∈ {0.5,1,1.5,2,3,4,6}` |
| `scalefree-100` / `-1000` | `scale-free` (Barabási–Albert) | unlimited | 100 / 1000 | `edgesPerNode ∈ {1,2,3,4}` |
| `profiled` | profiled population | **real per-entity credit limits** | 1000 | — (one fixed population) |

**Unlimited capacity for the generator networks**, capacity-aware for `profiled` — same rationale as the
baseline: the voter question is about *trust and shape*, not capacity, so generator routes are purely
topological; the `profiled` population bakes real limits and its `connector` hubs are the natural well-known
voters.

> NOTE: `specs/profiled.json`'s inline population + nine profiles are a **snapshot** of
> `packages/tallysim/populations/default.json` and `packages/tallysim/profiles/*.json`, copied verbatim from
> the `voter-set-acceptance` baseline's `profiled.json` (byte-for-byte equal at `13.95.3` review). Nothing
> enforces that they stay in sync; if those source files change, re-sync this spec (and the baseline) and
> regenerate.

### Cost / what is **not** swept — the deferred `N = 10000` tier

`N = 10000` is **deliberately omitted**. A policy cell is heavier than a baseline acceptance cell: `share-cap`
re-runs the existence search once per `k` per route with changing eligibility (here 5 values of `k`), so the
DFS-heavy work per `(cell × seed)` is ≈ 3–4× the baseline's. Measured on this machine, one dense `N = 1000`
cell is ≈ 5 s and the whole `uniform-1000` spec (21 cells) ≈ 2 min — comfortably inside the runner's ~10-min
idle window. Extrapolating the baseline's ≈ 2.5–3 min `N = 10000` specs by the same ≈ 3–4× puts a single
`N = 10000` policy spec right at or past the idle window, and `share-cap`'s per-route eligibility recompute
over a 10 000-candidate universe makes it worse. The `N = 1000` tier already separates the size effect cleanly
(see *Network size* below), so the 10 000 tier was not forced.

> NOTE: if a future run wants the `N = 10000` tier, add it as **separate** per-generator specs (one generator
> per spec, and split by degree — one `meanDegree`/`edgesPerNode` per spec — if a spec approaches the idle
> window; the matrix is identical across specs, so splitting is mechanical) and confirm each step stays inside
> the window. Do **not** fold it into the existing specs.

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs all five specs, writes out/ + voter-set-policy.jsonl
```

Per-spec `out/<name>.{jsonl,csv}`, then the five JSON-lines files concatenated in `manifest.json` order into
**`voter-set-policy.jsonl`**. Fully deterministic — `regenerate.sh` reproduces the committed output
**byte-identically** (verified across two independent runs; `share-cap`'s order-sensitive choices and
`rotating-panel`'s seeded draws both replay exactly). `yarn test` (`src/experiments-manifest.test.ts`, Layer 1)
enforces spec↔out↔combined consistency; [`../verify.sh`](../verify.sh) (Layer 2) re-runs the engine and
byte-diffs. Both globs `experiments/*/manifest.json`, so this new folder is picked up automatically and the
`voter-set-acceptance` experiment is untouched.

> NOTE: this folder's `regenerate.sh` reads its `manifest.json` via a node `process.argv` path (not an
> interpolated string), so it runs on Windows Git Bash as well as POSIX — it does **not** carry the
> `fix/regenerate-scripts-windows-paths` bug that still affects the six older regenerate scripts.

The whole sweep produced **61,479 records** across **69** `(network cell × seed)` runs. Of 6,900 drawn
payments, **4,688 (68 %) routed** within `D = 8`; routes run 2–9 parties long, concentrated at **L = 4–6 (67 %
of routed payments)**, which is why the gate is read there.

## Finding — the trade-off curve

**Gate 2 is reachable, with margin — but only on a recognised-hub trust reading, and only with a *rotating*
panel, not a share cap.** For every `(well-known | partners+well-known) × (single-referee | 3-of-4 | 5-of-7)`
combination there is a policy point that holds **split acceptance at L = 4–6 ≈ 1.00** while dropping top-voter
share far below 0.5 — in every case the winner is **`rotating-panel` `least-used`** at a hub fraction of
`f ≈ 0.1–0.2`. Under plain **`partners`** trust (no hubs), **every** policy gives **0 % L = 4–6 split
acceptance** — the whole result rests on the well-known tier.

All figures below are **routed-payment-weighted over the whole sweep**. Acceptance is restricted to **L = 4–6**
by summing the per-length `acceptableByLength` buckets (a filter, not a re-run). The concentration, collusion
and load figures are **whole-cell** properties of the chosen sets (they are not computed per length), weighted
by each cell's acceptable-route count; since 67 % of routed traffic is L = 4–6, they are dominated by exactly
the routes the gate cares about.

### Table 1 — Gate-2 summary: lowest top-voter share reaching split acc@L4-6 ≥ 0.8

| trust | rule | best policy | split acc@L4-6 | **top-voter share** | collusion exposure (`s`) |
|---|---|---|---|---|---|
| `well-known` | single-referee | rotating-panel least-used, f=0.2 | 1.00 | **0.033** | 0.033 (`s=1`) |
| `well-known` | 3-of-4 | rotating-panel least-used, f=0.2 | 1.00 | **0.111** | 0.055 (`s=2`) |
| `well-known` | 5-of-7 | rotating-panel least-used, f=0.2 | 1.00 | **0.195** | 0.061 (`s=3`) |
| `partners+well-known` | single-referee | rotating-panel least-used, f=0.2 | 1.00 | **0.033** | 0.033 (`s=1`) |
| `partners+well-known` | 3-of-4 | rotating-panel least-used, f=0.2 | 1.00 | **0.111** | 0.054 (`s=2`) |
| `partners+well-known` | 5-of-7 | rotating-panel least-used, f=0.2 | 1.00 | **0.195** | 0.060 (`s=3`) |
| `partners` (floor) | any | — | **0.00** | — (no L4-6 acceptance) | — |

Gate 2 asks for top-voter share "well below 0.5"; the achievable values are **0.03–0.20**, and these are not
the only passing points — 22/29 (single-referee), 14/17 (`3-of-4`) and 9/12 (`5-of-7`) of the swept
policy×fraction points with split acc@L4-6 ≥ 0.8 also have top-voter share below 0.5. **The gate is cleared
with room to spare.**

### Table 2 — the curve itself: `3-of-4`, split, `well-known` (acceptance ↔ spread, by policy)

The baseline (`minimal`) is the point to beat: acceptance 1.00 but top-voter share 1.00 — the single-notary
corner. Each policy trades along the curve.

| policy | f=0.1 acc@L4-6 | f=0.1 top-voter | f=0.2 acc@L4-6 | f=0.2 top-voter | f=0.2 collusion |
|---|---|---|---|---|---|
| `minimal` | 1.00 | 1.000 | 1.00 | 1.000 | 1.000 |
| `share-cap` k=0.1 | 0.63 | 0.159 | 0.77 | 0.131 | 0.131 |
| `share-cap` k=0.2 | 0.72 | 0.278 | **1.00** | 0.200 | 0.200 |
| `share-cap` k=0.3 | 0.82 | 0.368 | 1.00 | 0.297 | 0.297 |
| `share-cap` k=0.5 | 1.00 | 0.499 | 1.00 | 0.499 | 0.499 |
| `rotating-panel` uniform | 1.00 | 0.292 | **1.00** | 0.176 | 0.059 |
| `rotating-panel` least-used | 1.00 | 0.220 | **1.00** | **0.111** | **0.055** |
| `mixed` | 1.00 | 0.261 | 1.00 | 0.171 | 0.055 |

Two readings jump out. (1) **`share-cap` buys spread by giving up acceptance**: a tight cap lowers top-voter
share but strands routes once the useful hubs cap out (k=0.1 reaches only 0.77 acceptance at f=0.2). To stay at
acceptance 1.00 it must loosen to k≈0.5, where top-voter share is back up at ~0.50 — barely at the gate.
(2) **the `rotating-panel` family keeps acceptance at 1.00 *and* drives concentration down**, because every hub
it draws is universally trusted (`u = 0`), so no draw ever costs acceptance. `least-used` is the best spreader.

### Table 3 — collusion exposure: the two-/three-hub split risk

`collusionExposure` is the share of acceptable lifts the single worst `s`-hub coalition sits inside — the
debate's "two colluding hubs could split every lift" made precise (`s = 2` for `3-of-4`). Lower is safer.
(`3-of-4`, split, `well-known`, f=0.2.)

| policy | top-voter share (`s=1`) | collusion exposure (`s=2`) |
|---|---|---|
| `minimal` (one fixed notary set) | 1.000 | **1.000** |
| `share-cap` k=0.1 | 0.131 | 0.131 |
| `share-cap` k=0.2 | 0.200 | 0.200 |
| `rotating-panel` uniform | 0.176 | **0.059** |
| `rotating-panel` least-used | 0.111 | **0.055** |
| `mixed` | 0.171 | **0.055** |

**This is the sharpest result.** `share-cap` lowers single-voter share but its **pair** exposure stays equal to
it — capping individuals doesn't stop the proposer bias from recombining the *same* capped pool, so a fixed
pair recurs as often as either hub alone. The **randomised** policies (`rotating-panel`, `mixed`) make a
specific pair co-occur rarely, so pair exposure falls to roughly **half** the single-voter share (0.055 vs
0.111). Against the `minimal` notary's 1.000, a rotating panel cuts the two-hub split exposure by ~18×.

### Table 4 — per-voter load: how evenly the work spreads (`3-of-4`, split, `well-known`, f=0.2)

`voterLoad` = appearances of each distinct hub across the acceptable sets. Mean ≈ equal share; a mean well
below the max means a few hubs still carry extra.

| policy | load mean | load max (busiest hub) |
|---|---|---|
| `minimal` | 92.6 | 92.6 (one hub in every set) |
| `share-cap` k=0.1 | 9.0 | 9.1 (hard cap) |
| `share-cap` k=0.3 | 23.2 | 27.6 |
| `rotating-panel` uniform | 10.2 | 15.9 (random ⇒ uneven tail) |
| `rotating-panel` least-used | 10.0 | **10.1 (near-perfectly even)** |
| `mixed` | 4.3 | 15.4 |

`least-used` is the only policy whose busiest hub carries essentially the mean load — it actively equalises;
`uniform` spreads well on average but leaves a random heavy tail.

### The `well-known` vs `partners+well-known` contrast (predicted, confirmed — modest)

The anticipation was that `partners+well-known` spreads *better* than `well-known` under a tight cap, because a
hub that caps out can fall back to a partner-based set rather than collapsing. **Confirmed, but the margin is
small and only shows at tight cap + small fraction.** For `share-cap` k=0.2, `3-of-4`, split:

| fraction | `well-known` acc@L4-6 / top-voter | `partners+well-known` acc@L4-6 / top-voter |
|---|---|---|
| f=0.01 | 0.21 / 0.497 | **0.34** / **0.455** |
| f=0.1 | 0.72 / 0.278 | **0.81** / **0.246** |
| f=0.2 | 1.00 / 0.200 | 1.00 / 0.199 |

`partners+well-known` consistently edges out `well-known` on acceptance (and usually top-voter share) at the
left of the ladder; by f=0.2 the hub pool dominates and the two converge. For the *winning* `rotating-panel`
policy the two readings are near-identical throughout (its pool is the universally-trusted hubs either way).

### The `minimal` baseline — the starting point every policy beats

Under `well-known`, `minimal`'s top-voter share is **1.000** for all three rules (the first-feasible set is the
same handful of top hubs on every route — the baseline experiment's notary finding). Under
`partners+well-known` it is 0.944–1.000 (single-referee dips slightly because a shared on-route partner is
sometimes picked instead of the global top hub). This is the concentration — one hub in ~100 % of sets — that
the policies cut to 0.03–0.20.

### Who the voters are — the hub-with-a-stake case (`composition.onRoute`)

Mean chosen voters that are themselves on the route (`3-of-4`, split, `well-known`, f=0.2): `minimal` 0.49,
`share-cap` 0.15–0.41 (rising with the cap), `rotating-panel` ≈ 0.23 — almost all chosen voters are off-route
hubs. `mixed` is ≈ 1.13 by construction (it always seats one on-route party). So apart from `mixed`, these policies rarely
give a route party a vote on its own lift; `mixed` deliberately does, as its split/stall budget allows.

### The honest left end — fewer than `n` hubs

When the recognised-hub pool is smaller than the rule's `n`, `rotating-panel` **correctly** reports 0 %
acceptance (not a bug). For `5-of-7` (`n = 7`), split, `well-known`, acc@L4-6 by size:

| network | f=0.01 | f=0.02 | f=0.05 | f=0.1 | f=0.2 |
|---|---|---|---|---|---|
| `uniform-100` / `scalefree-100` | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 |
| `uniform-1000` / `scalefree-1000` / `profiled` | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |

At `N = 100` a fraction of 0.05 is only 5 hubs — fewer than the 7 a `5-of-7` panel needs — so acceptance is 0
until `f ≥ 0.1`. At `N = 1000` even `f = 0.01` (10 hubs) suffices. This is the left end of the curve, shown as
it is.

### Network size dominates network shape

The generator **family** (uniform / scale-free / profiled) barely matters; the recognised-hub **pool size**
(`N × fraction`) is what sets the achievable spread. Same winning cell (`rotating-panel` least-used, `3-of-4`,
split, `well-known`, f=0.2):

| network | acc@L4-6 | top-voter share | load mean |
|---|---|---|---|
| `uniform-100` | 1.00 | 0.206 | 16.9 |
| `scalefree-100` | 1.00 | 0.200 | 20.0 |
| `uniform-1000` | 1.00 | **0.026** | 1.8 |
| `scalefree-1000` | 1.00 | **0.021** | 1.9 |
| `profiled-1000` | 1.00 | **0.021** | 1.9 |

At `N = 100`, f=0.2 ⇒ 20 hubs, so the four `3-of-4` seats recur on ~0.2 of sets; at `N = 1000`, f=0.2 ⇒ 200
hubs, so each is used ~1.8 times and top-voter share falls to ~0.02. **The bigger the recognised-hub set, the
lower the concentration** — spread is a function of how many hubs there are to rotate through. The whole-sweep
top-voter share in Table 1 (0.111 for `3-of-4`) is the pool of these; on a realistically large network it is
far lower still.

### Every test passes equally for the rotating panel

Because `rotating-panel` only ever seats universally-trusted hubs (`u = 0` for every party), **split and stall
are no harder than C7** — acc@L4-6 = 1.00 across `c7`/`split`/`stall` for all three rules at f=0.2. This is the
opposite of the baseline's `all-participants`, where `stall` was by far the hardest test; here the voters are
chosen precisely so that no party distrusts any of them.

### Per-seed stability

The three seeds are three independent networks + route orders, and `share-cap` is order-sensitive, so the
seed spread is the stability evidence. The headline numbers are tight:

| cell (split acc@L4-6) | seed 1 | seed 2 | seed 3 |
|---|---|---|---|
| `well-known` / `3-of-4` / rotating-panel least-used / f=0.1 | 1.000 | 1.000 | 1.000 |
| `well-known` / `3-of-4` / minimal / f=0.1 | 1.000 | 1.000 | 1.000 |
| `well-known` / `3-of-4` / share-cap k=0.1 / f=0.1 | 0.649 | 0.618 | 0.631 |
| `partners+well-known` / `3-of-4` / mixed / f=0.1 | 1.000 | 1.000 | 1.000 |
| `well-known` / `5-of-7` / rotating-panel least-used / f=0.2 | 1.000 | 1.000 | 1.000 |

The rotating-panel and minimal results are seed-independent (the pool is the same set of top-degree hubs each
time); even the order-sensitive `share-cap` spreads only ~0.03 across seeds.

## Reading the data yourself

- `voter-set-policy.jsonl` — all 61,479 records, self-describing. Each line carries `generator`, `capacity`,
  the swept coords (`params.*`), `seed`, the seven matrix coords (`rule`, `test`, `trust`, `wellKnownFraction`,
  `policy`, `capK`, `panelMode`) and the full `metrics` (including the per-length `acceptableByLength` array and
  the `voterLoad`/`collusionExposure`/`collusionCoalitionSize` fields the CSV flattens or omits).
- `out/<spec>.csv` — the flat per-run summary (one row per matrix cell); `acceptableByLength` is JSON-lines
  only.
- The shares above are **routed-payment-weighted** and the acceptance ones are **restricted to L = 4–6** by
  summing the length buckets; the spread/collusion/load figures are whole-cell, weighted by acceptable-route
  count. Per-generator and per-size breakdowns are recoverable by filtering on `generator` and the
  `entityCount` / `population.size` coord.
