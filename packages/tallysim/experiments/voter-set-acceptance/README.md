# Experiment: voter-set acceptance

**Question.** A lift is decided by a small group of **voters** named in its proposal, and every party on the
payment route judges that group before it promises. Trust here is private and pairwise — a party trusts the
people it holds tallies with, not a global list — so the party proposing a lift cannot just pick its own
friends. This experiment asks, over many generated networks: **how often does a payment route have a group of
voters that *every* party on it would accept?** It is a question about the *shape* of the network, answered by
the whole-graph oracle — it never runs the protocol, and it only measures; it does not choose a voting rule or a
reading of trust.

The underlying engine (a per-route "does an acceptable voter set exist?" decision), its voting rules, trust
readings and acceptance tests are described in [`../../docs/design.md`](../../docs/design.md)
§ *Runner / experiments → Voter-set acceptance*. This README states the specs and the finding.

## What a run varies

Each record is one cell of a six-way matrix: **network × size × connectivity × voting rule × acceptance test
× trust reading** (and, for the two trust readings that use it, a **well-known fraction**). The pieces:

- **Voting rule** — `n` voters, `Q` of them needed to decide:
  `single-referee` (1 of 1), `3-of-4` (4 of 3), `5-of-7` (7 of 5), and `all-participants` (every party on the
  route votes; `Q` is just over two thirds of the route).
- **Acceptance test** — for a party `p`, let `u` be how many of the voters `p` does **not** trust (a voter that
  *is* `p` counts as trusted). The route is accepted iff every party passes:
  - `c7` — `u < Q` (the voters `p` distrusts cannot form a quorum on their own; lift-model C7 as written);
  - `split` — `u ≤ 2Q − n − 1` (too few to make two honest parties settle opposite ways);
  - `stall` — `u ≤ n − Q` (too few to withhold a quorum by going silent).
- **Trust reading** — `partners` (`p` plus everyone it holds a tally with), `partners-of-partners` (one tally
  further out), `well-known` (`p` plus the network's top-degree hubs), `partners+well-known` (the union),
  `nomination-backed` (the nominator-liability reading, 13.991 — a party accepts any voter the route's
  **proposer** bonds for, and the proposer may bond only its own tally partners, so acceptance turns on the
  *proposer's* degree, not on every party's neighbourhood), and `nomination-backed-no-stall-bond` (the 13.992
  **counterfactual** — identical to `nomination-backed` on `c7`/`split`, but on the `stall` test it does **not**
  count the proposer's bond: a party is trusted for a stall only if the voter is genuinely its own tally partner,
  so stall acceptance is judged by each party's own `partners` set over the proposer's chosen panel). The
  well-known readings sweep a **fraction** — what share of the network counts as a recognised hub — over the
  ladder `0, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1`; both nomination readings ignore the fraction (no hubs) and are
  evaluated once per cell.

## Specs (`specs/*.json`)

Seven committed specs. All hold the payment amount at a constant 10, draw 100 routes per cell over seeds
`[1, 2, 3]`, and use one depth bound `D = 8` — the most permissive route-existence bound, which puts the
longest routes in play (a short route is easy; a long one is the test). The full acceptance matrix (4 rules × 3
tests × the six trust readings, with the eight-step fraction ladder on the two well-known readings and a single
pass on `partners` / `partners-of-partners` / `nomination-backed` / `nomination-backed-no-stall-bond` = **240
records per cell × seed**) is identical across all seven; only the network differs. (The two nomination readings
each contribute `4 rules × 3 tests = 12` of those 240 — no fraction ladder, and cheaper than the well-known
readings since they sign no hubs. `nomination-backed` was added at 13.991.3, the no-stall-bond counterfactual at
13.992.3.)

| spec | generator | capacity | size `N` | connectivity swept |
|---|---|---|---|---|
| `uniform-100` / `-1000` / `-10000` | `uniform` (Erdős–Rényi) | unlimited | 100 / 1000 / 10000 | `meanDegree ∈ {0.5,1,1.5,2,3,4,6}` |
| `scalefree-100` / `-1000` / `-10000` | `scale-free` (Barabási–Albert) | unlimited | 100 / 1000 / 10000 | `edgesPerNode ∈ {1,2,3,4}` |
| `profiled` | profiled population | **real per-entity credit limits** | 1000 | — (one fixed population) |

**Why unlimited capacity for the generator networks.** The voter question is about *trust and shape*, not about
capacity: which voter sets a given route accepts does not depend on how much the route can carry. Realistic
(finite, partly-consumed) capacity would only *remove or shorten* some routes, never change the acceptance of a
route that does exist. So the generator specs run unlimited, and routes are purely topological.

**The profiled population is the exception, on purpose.** It bakes real per-entity credit limits from the
profiles, so its routes are capacity-aware. Its default mix includes the `connector` profile (0.5 % of
entities) — how a hub such as a community bank appears — and hubs are the natural well-known voters, which is
the point of including it. Because the voter-set CLI does no population-file resolution (that lives in
`tallysim-server`, not the platform-neutral core), `specs/profiled.json` carries the population **and** the nine
resolved profile definitions inline, so the sweep stays self-contained and byte-stable.

> NOTE: that inline population + the nine profiles are a **snapshot** of `packages/tallysim/populations/default.json`
> and `packages/tallysim/profiles/*.json` (verified byte-for-byte equal at `13.95.3` review). Nothing enforces
> that they stay in sync — the drift guards only check that this spec reproduces *its own* output. If those
> source files ever change, re-sync `specs/profiled.json` from them and regenerate, or this spec silently keeps
> measuring the old population.

**One spec per generator per size** (rather than one giant spec with `N` varied) keeps each `regenerate.sh` step
bounded: the two `N = 10000` specs each run ~2.5–3 min, the rest in seconds, and progress streams between steps
so the output never goes silent for the runner's ~10-min idle window. **No deliberate cell-shrinking was
needed** — the full matrix, including every `N = 10000` cell at well-known fraction 1 (the most expensive
corner), completes well inside the idle window.

> NOTE: the cost ceiling is the `N = 10000`, well-known-fraction-1 corner (each route evaluation builds a
> per-entity signature over ~`N` trusted candidates; see the tripwires in `src/voter-set/runner.ts` and
> `src/voter-set/acceptance.ts`). It is fine today. **If a future change — a larger depth bound `D` (longer
> routes), a larger `N`, or a slower/loaded CI — ever pushes one of these specs past the idle window, split that
> spec further (one degree value per spec) or shorten the fraction ladder for the `N = 10000` tier; never drop
> work silently.** The acceptance matrix is identical across specs, so splitting is mechanical.

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs all seven specs, writes out/ + voter-set-acceptance.jsonl
```

It writes per-spec `out/<name>.jsonl` and `out/<name>.csv`, then concatenates the seven JSON-lines files, in
the [`manifest.json`](manifest.json) order, into **`voter-set-acceptance.jsonl`** — one self-describing artifact
(every record carries its generator, capacity kind, swept coordinates — including `entityCount`/`population.size`
and `depth` — the four matrix coordinates `rule`/`test`/`trust`/`wellKnownFraction`, and the metrics). The sweep
is fully deterministic: `regenerate.sh` reproduces the committed output **byte-identically** (verified across
independent runs). `yarn test` (`src/experiments-manifest.test.ts`, Layer 1) enforces spec↔out↔combined
structural consistency at commit time; [`../verify.sh`](../verify.sh) (Layer 2, out-of-band) re-runs the engine
and byte-diffs against the committed data.

The whole sweep produced **24,480 records** across **102** `(network cell × seed)` runs (240 per cell × seed —
216 for the original four trust readings, plus 12 for `nomination-backed` (13.991.3) and 12 for
`nomination-backed-no-stall-bond` (13.992.3)). Of the 10,200
payments drawn, **6,445 (63 %) found a route** within `D = 8`; the rest have no route and are counted separately,
never folded into a share. The routed payments run 2–9 parties long, concentrated at 4–6 parties (L=4 23 %, L=5 24 %,
L=6 17 %), with a tail to the depth-bound maximum of 9.

## Finding (plain words)

**Whether a route can be given a voter set everyone accepts depends almost entirely on the reading of trust, and
secondarily on the rule — not much on the network.** Three pictures emerge, and they are very different:

1. **Trust only your direct partners, and most routes cannot be given a multi-party voter set.** No outsider is
   a partner of every party on a route, so an acceptable set has to be built from the route's own parties — and
   on a route of more than a handful of parties, the middle parties don't trust enough of each other. Under
   `partners` trust, a `3-of-4` set is acceptable (C7) for 60 % of routed payments, but only 4 % under the
   stronger `split`/`stall` tests; `all-participants` reaches 77 % under C7 but 13 %/2 % under split/stall. The
   single-referee rule works for only 13 % of routes — exactly the short ones (see below).
2. **Let parties also trust well-known hubs, and the picture flips — but it concentrates on a handful of
   parties.** With even 1 % of the network recognised as hubs, every *fixed-size* rule (single, 3-of-4, 5-of-7)
   becomes acceptable on essentially **100 %** of routes — because one hub is trusted by everyone, so the
   proposer just names hubs. But then **the same one hub sits in the chosen set of every acceptable route**
   (top-voter share 1.00; one voter covers 100 % of routes for single-referee; the top four hubs cover 100 %
   for 3-of-4). The design, under this reading, leans on a few notary-like parties.
3. **Let the route's *proposer* bond for the panel (`nomination-backed`), and much of the hub tier's
   availability comes back — with no hubs, no length cliff, and the *lowest* concentration of any reading.**
   Because a party relies on its own partner's guarantee rather than on trusting the voter, the pool of
   universally-acceptable voters is the proposer's partners, so acceptance turns on the **proposer's tally
   degree** alone: a route clears when the proposer has at least `n − t` partners. This makes the strict
   `split`/`stall` tests reachable on 5–6-hop routes (`3-of-4`/split 74 % overall and still 67 % at L=6, where
   `partners-of-partners` has already fallen to 0 %), and because each proposer names its *own* partners the
   voter load spreads across the graph (top-voter share 0.09–0.17, below even plain `partners`) — the structural
   opposite of the hub tier's single notary. See the nomination-backed tables below (Table 5 onward).

**`all-participants` is the one rule whose well-known acceptance rises *gradually* with the hub fraction** (it
cannot name outsiders — its voters are the route itself — so it benefits only as route parties themselves come
to recognise more hubs), and it is the one well-known case with **low** concentration (top-voter share ≈ 0.23).

**Extending trust just one hop out (`partners-of-partners`) is the cheapest big win** without any hubs:
single-referee jumps from 13 % → 60 %, `3-of-4` C7 from 60 % → 100 %, and even the strict `split`/`stall` tests
rise to ~40–49 %.

**Network shape matters only at the margins.** The ordering profiled > scale-free > uniform holds throughout
(denser, more hub-heavy graphs give shorter routes and more shared partners), but the trust-reading effect
dwarfs it. The dense profiled population is the standout: under plain `partners` trust it reaches `3-of-4` C7 on
99 % of routes and `all-participants` C7 on 100 % — because its routes are short and its parties share many
partners through the connector hubs.

### Table 1 — `partners` trust (routed-weighted mean `shareAcceptable`, whole sweep)

| rule | `c7` | `split` | `stall` |
|---|---|---|---|
| single-referee | 0.128 | 0.128 | 0.128 |
| 3-of-4 | 0.600 | 0.039 | 0.039 |
| 5-of-7 | 0.550 | 0.009 | 0.009 |
| all-participants | 0.771 | 0.128 | 0.023 |

The **C7-vs-(split/stall) gap** is the headline of this table: C7 (which tolerates up to `Q−1` distrusted
voters) is far more forgiving than the split/stall tests (which tolerate only 1 for `3-of-4`, 2 for `5-of-7`).
Choosing which promise a party actually wants is therefore a first-order decision, not a detail.

### Table 2 — `partners-of-partners` trust (routed-weighted mean `shareAcceptable`, whole sweep)

| rule | `c7` | `split` | `stall` |
|---|---|---|---|
| single-referee | 0.600 | 0.600 | 0.600 |
| 3-of-4 | 1.000 | 0.492 | 0.492 |
| 5-of-7 | 1.000 | 0.409 | 0.409 |
| all-participants | 1.000 | 0.771 | 0.358 |

### Table 3 — `well-known` trust, by hub fraction (routed-weighted mean `shareAcceptable`)

| rule / test | f=0 | 0.01 | 0.02 | 0.05 | 0.1 | 0.2 | 0.5 | 1 |
|---|---|---|---|---|---|---|---|---|
| single-referee / any | 0.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 3-of-4 / c7 | 0.000 | 0.726 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 3-of-4 / split=stall | 0.000 | 0.643 | 0.661 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 5-of-7 / c7 | 0.000 | 0.643 | 0.825 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 5-of-7 / split=stall | 0.000 | 0.643 | 0.643 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| all-participants / c7 | 0.128 | 0.264 | 0.330 | 0.483 | 0.652 | 0.843 | 0.991 | 1.000 |
| all-participants / split | 0.128 | 0.154 | 0.179 | 0.247 | 0.348 | 0.534 | 0.898 | 1.000 |
| all-participants / stall | 0.000 | 0.001 | 0.007 | 0.024 | 0.071 | 0.193 | 0.658 | 1.000 |

At `f = 0` the well-known reading leaves each party trusting only itself, so only `all-participants/c7` (which is
then "every party trusts itself and its neighbours") is ever acceptable. One hub (`f ≈ 0.01`) is enough to carry
every fixed-size rule.

### Table 4 — `partners+well-known` trust, by hub fraction (routed-weighted mean `shareAcceptable`)

| rule / test | f=0 | 0.01 | 0.02 | 0.05 | 0.1 | 0.2 | 0.5 | 1 |
|---|---|---|---|---|---|---|---|---|
| single-referee / any | 0.128 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 3-of-4 / c7 | 0.600 | 0.999 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 3-of-4 / split=stall | 0.039 | 0.734 | 0.956 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 5-of-7 / c7 | 0.550 | 0.976 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| 5-of-7 / split=stall | 0.009 | 0.666 | 0.719 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| all-participants / c7 | 0.771 | 0.867 | 0.892 | 0.934 | 0.969 | 0.994 | 1.000 | 1.000 |
| all-participants / split | 0.128 | 0.309 | 0.365 | 0.479 | 0.601 | 0.757 | 0.964 | 1.000 |
| all-participants / stall | 0.023 | 0.038 | 0.059 | 0.106 | 0.183 | 0.322 | 0.730 | 1.000 |

This is the union of partners and hubs, so `f = 0` reproduces Table 1 and the first hub fills in the rest.

### Table 5 — `nomination-backed` trust (routed-weighted mean `shareAcceptable`, whole sweep)

The nominator-liability reading (parent **question 5**). A party accepts any voter the route's **proposer** bonds
for, and the proposer may bond only its own tally partners, so acceptance turns on the **proposer's tally
degree** alone: a route is acceptable exactly when the proposer has at least `n − t` partners (it fills the panel
with bonded partners; any slot it cannot fill is one distrust for *every* party, so the whole route trips
together). No hubs, no middle-party trust.

| rule | `c7` | `split` | `stall` |
|---|---|---|---|
| single-referee | 1.000 | 1.000 | 1.000 |
| 3-of-4 | 0.894 | 0.736 | 0.736 |
| 5-of-7 | 0.736 | 0.401 | 0.401 |
| all-participants | 1.000 | 1.000 | 1.000 |

`single-referee` and `all-participants` are **1.000 at every length and every test**: a routed proposer always
holds at least its route neighbour as a partner (degree ≥ 1), which is all `single-referee` ever needs; and
under `all-participants` the voters *are* the route parties, every one already on the guarantee chain, so `u = 0`
(the degenerate corner — acceptable on every route). `3-of-4`/split and `5-of-7`/c7 come out identical because
both demand proposer degree ≥ 3 (`n − t = 3` for each). Unlike `partners`, there is **no `split`=`stall`
coincidence of *rule*** here — the two happen to match because both thresholds give the same `n − t`.

**What the `stall` column rests on (resolved at 13.992).** This reading counts the proposer's bonded voters as
trusted for the `stall` test as well as `split`, so `stall` tracks `split` exactly (both 0.736 for `3-of-4`).
That is only sound if the panel-picker's bond actually *pays out on a stall* — a vote that emits neither
certificate, so nothing settles yet every party sits holding reserved credit. When this sweep was first written
(13.991.3) that stall bond was not yet designed, so the `stall` figure was an assumption. The stall bond is now
designed (§ 13.992, formal-model ticket 13.992.2): the chosen design **does** bond stalls (bonded voters are
compensated for the credit they hold through the deadline), so **`nomination-backed` is the reading the chosen
design supports**, and the `3-of-4`/stall = 0.736 figure above is the measured stall availability of that design
— no longer a caveat. The next table measures the counterfactual: what stall availability would collapse to if
stalls were left *uncovered*.

### Table 5a — `nomination-backed-no-stall-bond`: the stall counterfactual (13.992)

The same reading except the **`stall`** test does **not** lean on the proposer's bond: a party is trusted for a
stall only if the voter is genuinely its own tally partner, so `stall` is judged by each party's own `partners`
set over the proposer's (unchanged) chosen panel. `c7` and `split` are byte-identical to Table 5 (the bond still
covers them); only `stall` moves. This isolates how much of Table 5's `stall` column is the stall bond's doing.

| rule | `c7` | `split` | `stall` (no stall bond) | `stall` (bonded, Table 5) |
|---|---|---|---|---|
| single-referee | 1.000 | 1.000 | **0.052** | 1.000 |
| 3-of-4 | 0.894 | 0.736 | **0.002** | 0.736 |
| 5-of-7 | 0.736 | 0.401 | **0.001** | 0.401 |
| all-participants | 1.000 | 1.000 | **0.023** | 1.000 |

**The stall column collapses almost to nothing.** Without the bond, `3-of-4`/stall falls from **0.736 to 0.002**
— the bond is essentially the *entire* reason group-voting stays available against a stall. The choosing-rule
figures land even **below** their `partners`-trust counterparts (Table 1: `single-referee` 0.128, `3-of-4` 0.039,
`5-of-7` 0.009), because the panel here is the *proposer's* partners — which the other route parties mostly do
not hold tallies with — not a free-search optimum. `all-participants` is the exception and the consistency
check: its voters *are* the route parties, so judging them by each party's own partners is exactly
`partners`/`all-participants`/stall, and it reproduces that cell **to the record** (146 / 6445 = 0.023 either
way). Collapsing by route length tells the same story — `3-of-4`/stall no-bond is 0.068 at L = 2, 0.009 at L = 3,
and 0.000 from L = 4 on; the panel's partner-locality cannot survive a single middle party.

**Reading the two together.** The chosen § 13.992 design bonds stalls, so the operative stall availability is
Table 5's **0.736** (for `3-of-4`); Table 5a's **0.002** is the measured cost of *not* bonding stalls — the gap
the stall bond buys back. The `split` bond alone (covering a bad split but not a silent stall) would have left
stall availability at the 0.002 floor.

### The comparison parent question 5 asks for — `nomination-backed` vs the earlier readings at L = 4–6

Nomination-backed trust exists to remove the **length cliff**: acceptance depends on the proposer's degree, not
on the middle parties' neighbourhoods, so it should not collapse as the route lengthens. The sharpest view is the
strict **split** test (the one `partners` almost never clears), share routed-weighted at each length:

| rule / reading | L=4 | L=5 | L=6 | overall |
|---|---|---|---|---|
| **3-of-4 / split** | | | | |
| `partners` | 0.000 | 0.000 | 0.000 | 0.039 |
| `partners-of-partners` | 1.000 | 0.553 | 0.000 | 0.492 |
| `nomination-backed` | 0.864 | 0.772 | 0.665 | 0.736 |
| `well-known` f=0.1 | 1.000 | 1.000 | 1.000 | 1.000 |
| **5-of-7 / split** | | | | |
| `partners` | 0.000 | 0.000 | 0.000 | 0.009 |
| `partners-of-partners` | 0.867 | 0.351 | 0.000 | 0.409 |
| `nomination-backed` | 0.530 | 0.406 | 0.288 | 0.401 |
| `well-known` f=0.1 | 1.000 | 1.000 | 1.000 | 1.000 |

`partners-of-partners` *starts* higher at L=4 but **collapses to zero by L=6** — its two-hop reach runs out in the
middle of a six-party route. `nomination-backed` degrades only gently (0.86 → 0.77 → 0.67 for `3-of-4`/split),
because a longer route does not shrink the proposer's own degree; the mild decline is just the weak correlation
between route length and endpoint degree. So **nomination-backed is the only hub-free reading that keeps a
split-safe panel reachable on 5–6-hop routes.** The hub tier (`well-known`) still wins outright on raw
acceptance — at the concentration cost in the next table. (Under the forgiving `c7` test the gap narrows:
`partners-of-partners` already holds 1.00 through L=6 for `3-of-4`, so `split`/`stall` is where nomination-backed
earns its place. For `c7`, `nomination-backed` `3-of-4` is 0.95 / 0.94 / 0.89 at L=4/5/6.)

### Concentration — `nomination-backed` spreads the load; the hub tier does not (`c7`)

Each proposer names voters from its **own** partners, so across many routes the voter load spreads over the whole
graph rather than collecting on a few hubs. Over the acceptable routes (top-voter share is acceptable-route-
weighted; the voter counts are a per-run mean):

| case | top-voter share | distinct voters | covering 50 % | covering 90 % |
|---|---|---|---|---|
| single-referee, `nomination-backed` | 0.091 | 43.9 | 16.1 | 37.3 |
| single-referee, `well-known` f=0.1 | 1.000 | 1.0 | 1.0 | 1.0 |
| 3-of-4, `nomination-backed` | 0.170 | 158.7 | 11.9 | 50.1 |
| 3-of-4, `well-known` f=0.1 | 1.000 | 4.0 | 1.0 | 1.0 |
| 3-of-4, `partners` | 0.223 | 96.8 | 5.5 | 23.7 |

**Nomination-backed has the *lowest* top-voter share of any reading** (0.09–0.17, below even plain `partners`),
and spreads across dozens to ~160 distinct voters — the structural opposite of the hub tier's one notary in every
set (top-voter share 1.00, 1–4 distinct voters). This is the availability-without-a-notary result the
nominator-liability design set out to reach: it recovers group-voting availability on 4–6-hop routes, bounded by
proposer degree, with far lower concentration than the recognised-hub tier.

> NOTE: the engine fills a shortfall panel slot (when the proposer's degree is below `n`) **route-locally** — with
> the route's own parties, not a fixed global-lowest id — precisely so this concentration measures the real
> spread of proposers' partners. A future change that filled shortfall slots with fixed outsider ids would spike
> top-voter share artificially; that is a code-site tripwire (`src/voter-set/acceptance.ts`,
> `evaluateNominationBacked`), not a property of the reading.

### Endpoint choice: payee vs payer proposer

The design names the **payee** (the route's last party) as the proposer by default, but the payer (the first
party) is an equally well-formed mirror. Because a drawn payment's two endpoints are both uniformly-random
parties, payee-degree and payer-degree have the same distribution, so **in aggregate the two endpoints are
indistinguishable**: the largest difference in routed-weighted `shareAcceptable` across every rule × test is
**0.004** (and even on the hub-heavy profiled population the two track within ≈ 0.01). Endpoint choice can still
flip an *individual* route when the two endpoints have very different degrees (demonstrated in the unit tests,
`src/voter-set/acceptance.test.ts`), but it does not move the measured availability. The committed sweep uses
payee-as-proposer; the payer mirror is reproducible by setting `"nominationProposer": "payer"` in a spec and
re-running the sweep.

### Share by route length

Route length is where `partners` trust shows its ceiling. Under `partners`/`c7` (share, routed-weighted over the
whole sweep):

| rule | L=2 | L=3 | L=4 | L=5 | L=6 | L=7 | L=8 | L=9 |
|---|---|---|---|---|---|---|---|---|
| single-referee | 1.00 | 1.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| 3-of-4 | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| 5-of-7 | 0.88 | 0.93 | 0.93 | 0.90 | 0.00 | 0.00 | 0.00 | 0.00 |
| all-participants | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 | 0.00 | 0.00 |

Each rule has a hard **length cliff** under partners trust, and the cliff moves out as the rule allows more
outsiders / more slack: single-referee dies past L=3, `3-of-4/c7` past L=5, `all-participants/c7` past L=6. The
strict tests cliff even earlier — `all-participants/split` is acceptable only at L≤3, `all-participants/stall`
only at L≤2 (see below). Under `well-known` trust at `f = 0.1`, the fixed-size rules stay at 1.00 for **every**
length (a hub is trusted at every length), while `all-participants` sags in the middle lengths (0.5–0.7) because
its voters are the route parties, not the hubs.

For the strict tests under partners trust, the cliffs are sharper still:

| rule / test | L=2 | L=3 | L=4 | L=5+ |
|---|---|---|---|---|
| 3-of-4 / split=stall | 0.88 | 0.18 | 0.00 | 0.00 |
| all-participants / split | 1.00 | 1.00 | 0.00 | 0.00 |
| all-participants / stall | 1.00 | 0.00 | 0.00 | 0.00 |

### Who the voters are (composition of the chosen set, mean per acceptable route, `c7`)

| case | on-route | outsider | well-known |
|---|---|---|---|
| 3-of-4, `partners` | 3.44 | 0.56 | 0.00 |
| 3-of-4, `well-known` f=0.1 | 0.44 | 3.56 | 4.00 |
| single-referee, `well-known` f=0.1 | 0.10 | 0.90 | 1.00 |
| all-participants, `partners` | 4.56 | 0.00 | 0.00 |
| all-participants, `well-known` f=0.5 | 5.30 | 0.00 | 4.09 |

Under `partners` the chosen voters are mostly route parties; under `well-known` they are hubs (outsiders).
`all-participants` is on-route by construction.

### Concentration (how few parties the sets lean on, `c7`)

| case | top-voter share | voters covering 50 % | covering 90 % | distinct voters |
|---|---|---|---|---|
| single-referee, `well-known` f=0.1 | 1.000 | 1.0 | 1.0 | 1.0 |
| 3-of-4, `well-known` f=0.1 | 1.000 | 1.0 | 1.0 | 4.0 |
| 3-of-4, `partners` | 0.223 | 6.8 | 32.4 | 149 |
| all-participants, `partners` | 0.219 | 7.4 | 39.3 | 210 |
| all-participants, `well-known` f=0.5 | 0.231 | 10.8 | 50.9 | 273 |

**The well-known fixed-size rules are maximally concentrated** — one hub in every acceptable route's set — which
is the plain structural fact that a hub-voter design is a notary design. The partners-based and
all-participants readings spread across dozens to hundreds of distinct voters.

### The well-known fraction needed (smallest swept hub fraction reaching `shareAcceptable ≥ 0.9`)

| rule / test | `well-known` | `partners+well-known` |
|---|---|---|
| single-referee / any | 0.01 | 0.01 |
| 3-of-4 / c7 | 0.02 | 0.01 |
| 3-of-4 / split=stall | 0.05 | 0.02 |
| 5-of-7 / c7 | 0.05 | 0.01 |
| 5-of-7 / split=stall | 0.05 | 0.02 |
| all-participants / c7 | 0.5 | 0.05 |
| all-participants / split | 1 | 0.5 |
| all-participants / stall | 1 | 1 |

A tiny hub fraction (1–5 %) is all it takes for the fixed-size rules; `all-participants` needs a large fraction
because it cannot name an outsider hub. (Computed here from the swept cells, not in the runner.)

## Hypotheses from the parent plan (checked, not assumed)

1. **"Under `partners` trust, a route of more than three or four parties rarely has an acceptable `3-of-4`
   set."** **Held, with a precise cliff.** Under `3-of-4`/c7 the share is 1.00 through L=5 and drops to 0.00 at
   L≥6; under the strict `split`/`stall` tests it is already near-zero past L=3 (0.18 at L=3, 0.00 at L≥4). So
   "rarely, past a short route" is right; the exact cut-off depends on the test.
2. **"Under `well-known` trust the share follows the well-known fraction, and concentration is high."**
   **Mixed — and the nuance matters.** Concentration *is* high (top-voter share 1.00 for the fixed-size rules).
   But the share "follows the fraction" only for `all-participants` (0.13 → 1.00 across the ladder); the
   fixed-size rules jump to ≈1.00 at the *first* non-zero fraction, because any single hub is trusted by
   everyone, so they don't need the fraction to grow.
3. **"`all-participants` fails `split`/`stall` on all but the shortest routes under `partners` trust."**
   **Held.** `all-participants/split` is acceptable only at L≤3, `all-participants/stall` only at L=2; both are
   0.00 beyond. (The straight-route argument: an inner party trusts itself and its two neighbours, so it
   distrusts `L−3` of the `L` voters, which exceeds the stall threshold `≈ L/3 − 1` as soon as `L > 3`.)
4. **"The single referee is acceptable exactly when one party is trusted by the whole route."** **Held.** Under
   `partners` the single referee works only at L=2 and L=3 (one party is a partner of all the others on a very
   short route) and never beyond; under `well-known` at `f ≥ 0.01` it works at every length, because the hub is
   the one party the whole route trusts.

## Reading the data yourself

- `voter-set-acceptance.jsonl` — all 24,480 records, self-describing. Each line carries `generator`, `capacity`,
  the swept coords (`network.params.*`/`network.population.size`, `workload.depth`), `seed`, the four matrix
  coords, and the full `metrics` (including the per-length `acceptableByLength` array, which the CSV omits).
- `out/<spec>.csv` — the flat per-run summary (one row per matrix cell); `acceptableByLength` is JSON-lines only.
- The shares above are **routed-payment-weighted means across the whole sweep** (a cell with few routed payments
  contributes little, and no-route payments are excluded). Per-network-family and per-size breakdowns are
  recoverable by filtering on `generator` and the `entityCount`/`population.size` coord.
