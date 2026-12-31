# Experiment: two-ended search on the record medium

**Question.** A route search on the record medium has no round budget: from the payer alone it spreads to its full
depth, writing a query on nearly every tally in reach. If the payee searches back toward the payer too (handed the
payer's query outside the tallies), and every party carries the search only a short way each way (`search.spread`),
do the two ends still meet — and how many fewer records does a search disturb?

**Setup.** One scale-free network (`edgesPerNode = 2`, mean degree ≈ 3.9, N = 100, unlimited capacity, so a missed
route is always the search's doing), 30 payments at depth D = 6, a constant 100 ms per tally, the fast entity on the
record medium, run seeds `[1, 2]`. Six specs, one per way of searching:

| spec | `search.ends` | `search.spread` |
|---|---|---|
| `payer` | payer | unlimited |
| `payer-spread-3` | payer | forward 3 |
| `both` | both | unlimited |
| `both-spread-3` | both | 3 / 3 |
| `both-spread-2` | both | 2 / 2 |
| `partners-spread-2` | both + the payee's tally partners | 2 / 2 |

`messages` counts every record a search wrote on a tally — queries both ways and answers; `nodesTouched` the parties
that took a step; `timeToFirstPlanMs` when the payer first held a complete route.

**What the data shows** (per run seed 1 / 2):

| spec | found of 30 (oracle: 30) | records per search | parties touched | first route (ms) |
|---|---|---|---|---|
| `payer` | 30 / 30 | 400 / 401 | 100 / 100 | 620 / 567 |
| `payer-spread-3` | 20 / 24 | 116 / 135 | 68 / 74 | 520 / 508 |
| `both` | 30 / 30 | 538 / 512 | 100 / 100 | 310 / 283 |
| `both-spread-3` | 30 / 30 | 157 / 162 | 72 / 73 | 310 / 283 |
| `both-spread-2` | 29 / 30 | 50 / 51 | 37 / 36 | 303 / 283 |
| `partners-spread-2` | 29 / 30 | 48 / 45 | 36 / 34 | 203 / 183 |

A search from both ends, each party carrying it two tallies each way, finds 97–100 % of the routes the oracle
sees while disturbing an eighth of the records and touching a third of the parties a one-ended search does, and the
payer holds its first route in half the time (the two ends meet in the middle). The same short spread from the payer
alone loses a fifth to a third of the routes. Searching from both ends with no limit costs more than from one end:
two floods. Adding the payee's partners as further starts brings the first route a hop sooner, for slightly fewer
records: where every party recorded its ID with its partners, a partner the payer's query reaches answers for the payee
at once instead of passing the query on (fast and real alike; the real entity records the answerable targets as rows).

**Reproduce:** `regenerate.sh` (rebuilds tallysim, runs the six specs through `dist/cli/simulate.js`, writes
`out/<spec>.{jsonl,csv}` and the combined `two-ended-search.jsonl`); byte-stable, and covered by
`../verify.sh`.
