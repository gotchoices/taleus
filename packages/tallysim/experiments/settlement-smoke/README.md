# Experiment: settlement smoke

**Question.** Does a payment actually settle when the simulator drives it through TallyNet's settlement node
(`consensus.path: "settlement"`) under each of the three shortlisted rule sets — payee-decides, the escalation
ladder and repairable release? This is a proof that the path works end to end, run before the rule sets are
compared (backlog `feat-tallysim-settlement-comparison`). It does not compare them.

`regenerate.sh` **fails** unless, for each spec: some cell commits a lift; no cell splits a tally (one end moved
value while the other did not); and, for the ladder, some cell both commits and turns a query away as
`values-illegal-for-route`. Balanced holds need no check here: the runner throws at the end of a run if any
entity's holds do not balance. The check is in the script, not a jest test, because an in-suite run would add
seconds to every `yarn test`; `src/experiments-manifest.test.ts` and [`../verify.sh`](../verify.sh) already pin
the bytes it writes.

## Specs (`specs/*.json`)

One spec per rule set, identical otherwise: `scale-free` (`edgesPerNode = 3`, mean degree ≈ 5.4), **unlimited**
capacity, `N = 30`, 15 queries of 10, depth `D = 6`, constant **200 ms** per-link latency (so settle times are
not all 0), the fast entity, the default 600 000 ms code lifetime. Each varies `conditions.dropFraction ∈ {0,
0.2}` over seeds `[1, 2]`: 0 is the clean path, 0.2 leaves lifts stuck so the booking verdicts other than
`recorded` are exercised.

| spec | rule set values |
|---|---|
| `payee-decides` | none |
| `escalation-ladder` | `abandonNeed = 3` — legal for routes of 3–5 participants (`2 × abandonNeed > participants ≥ abandonNeed`) |
| `repairable-release` | `expiryAfterMs = 20000`, `step = 1000`, `deliveryBound = 200` (the per-link latency; `step > deliveryBound`) |

The ladder's `abandonNeed` rides the search, before the route is known. The host picks the shortest found plan
whose participant count the value fits; a query with no such plan counts into
`settlement.valuesIllegalForRouteCount` and produces no lift. `abandonNeed = 2` (1–2-hop routes) also gives both
counts non-zero on this network; 3 was kept because it covers the 2–4-hop routes a depth-6 search mostly returns.

## Numbers

Per cell (15 queries each). `held`, `unpromised`, `void tallies` and `split` count tallies, summed over the
cell's lifts; the rest count lifts. Settle time is virtual ms over committed lifts. Log lines are settlement node
log lines (stderr).

| spec | drop | seed | lifts | commits | pending | illegal for route | held | unpromised | void tallies | split | settle p50 / max | log lines |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| payee-decides | 0 | 1 | 15 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 1000 / 1200 | 0 |
| payee-decides | 0 | 2 | 15 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 1000 / 1200 | 0 |
| payee-decides | 0.2 | 1 | 13 | 12 | 1 | 0 | 2 | 0 | 0 | 0 | 1000 / 1200 | 4 |
| payee-decides | 0.2 | 2 | 15 | 14 | 1 | 0 | 2 | 0 | 0 | 0 | 1000 / 1200 | 4 |
| escalation-ladder | 0 | 1 | 11 | 11 | 0 | 4 | 0 | 0 | 0 | 0 | 1200 / 1800 | 0 |
| escalation-ladder | 0 | 2 | 12 | 12 | 0 | 3 | 0 | 0 | 0 | 0 | 1200 / 1800 | 0 |
| escalation-ladder | 0.2 | 1 | 9 | 8 | 1 | 4 | 2 | 0 | 0 | 0 | 1200 / 1800 | 4 |
| escalation-ladder | 0.2 | 2 | 12 | 11 | 1 | 3 | 2 | 0 | 0 | 0 | 1200 / 1800 | 4 |
| repairable-release | 0 | 1 | 15 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 1000 / 1200 | 0 |
| repairable-release | 0 | 2 | 15 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 1000 / 1200 | 0 |
| repairable-release | 0.2 | 1 | 13 | 12 | 1 | 0 | 1 | 0 | 1 | 0 | 1000 / 1200 | 4 |
| repairable-release | 0.2 | 2 | 15 | 14 | 1 | 0 | 1 | 0 | 1 | 0 | 1000 / 1200 | 4 |

No cell voids a lift (`voidCount` 0 throughout). Notes on reading the table:

- **The lift sets differ by rule set.** The ladder never runs a 1-hop lift (2 participants is below
  `abandonNeed`), and turns away 3–4 queries per cell; payee-decides and repairable release run every found
  route. Its settle times and messages per lift (mean 22.8–27.6 vs 10.4–13.8) are over a different set of
  routes.
- **The stuck lift.** Each drop-0.2 cell has one lift left pending. Payee-decides and the ladder end with two
  tallies `held` (legacy `permanentlyPendingCount` 1). Repairable release, on the same seeds and plan choice as
  payee-decides, ends with one tally `void` and one `held`; its credit-held time peaks at 26 000 / 22 700 ms
  (seed 1 / 2) against at most 1 200 ms in every other cell, and legacy `permanentlyPendingCount` reads 0. The
  remaining `held` tally is consistent with that rule set barring the payee from releasing its own tally
  (`release(e)` requires `position(e) > 0`, TallyNet `src/ruleset/catalog.ts` § Candidate C) — inferred from
  the verdict counts, not traced.
- `voidReasons.stalled` reads 1 in each drop-0.2 cell: the stuck lift, classified through the legacy analysis
  (see `../../docs/design.md` § *Consensus metrics*).

## Regenerating

```
./regenerate.sh   # rebuilds tallysim, runs and checks the three specs, writes out/ + settlement-smoke.jsonl
```

About 40 s after the build; nearly all of it is the stuck lift in each drop-0.2 cell, which polls until the
simulator's recovery give-up (60 000 virtual ms) — about 10 s of wall time per such cell under the ladder,
about 3 s under the others. Output is byte-identical across runs (`../verify.sh` re-checks it).
