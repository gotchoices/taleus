# Experiment: entity cross-check (fast ↔ real)

**Question.** The simulator has two interchangeable entity implementations (`packages/tallysim/docs/spec.md`
§ *What is real*): the **real** one (`sim/real-entity.ts`, backed by `taleus-core`'s real lift policy and schema
checks) for small networks, and the **fast** stand-in (`sim/fast-entity.ts`, a dumbed-down entity with fixed
capacity and a plain balance decrement) for large ones. The fast entity declares which questions it honestly
answers and refuses the rest. So: **does the fast entity actually give the same answers as the real engine,
everywhere it claims to?** If it does on every small network the real engine can run, we can trust it on the
bigger networks the real engine cannot reach — which is the whole reason it exists.

This is the committed, regenerable half of the **standing cross-check** the spec asks for. The other half is the
jest test `src/sim/entity-cross-check.test.ts`. **Both reuse the same comparison core** — `crossCheckScenario` /
`diffCrossChecks` in `src/sim/entity-cross-check.ts` — so they compare in exactly the same way; this experiment
does **not** fork its own metric list. They differ only in where they live and how far they reach: the test runs
inside `yarn test`; this experiment is an artifact a human or CI runs to confirm agreement at a glance, and
reaches a few larger scale-free sizes the unit test does not.

> **This is the real entity's domain — small sizes only.** The real `taleus-core` engine is for small networks
> (one shared strand + a real finalize per committed tally; see [`../real-entity-scale/`](../real-entity-scale/)
> for its cost). The cross-check's job is to earn trust in the fast entity at sizes **both** entities can run,
> not to scale — scale is [`../entity-scale/`](../entity-scale/) and [`../real-entity-scale/`](../real-entity-scale/).
> A 10,000-entity cross-check point is deliberately **not** run here.

## What it runs

Generated networks across three shapes, several seeds, and small-to-medium sizes, each a **cooperative** payment
sequence (every member online; no bad actors, deadbeats or non-default voting — those are out of the fast
entity's declared scope, and the script asserts `requiredCapabilities(scenario) ⊆ fastEntity.capabilities` for
every scenario before running it):

| shape | sizes (`entityCount`) | seeds | sequence |
|---|---|---|---|
| **line** | 5, 10 | 1, 2, 3 | a seeded batch of linear payments that deplete edges (so some route and commit, some are refused at discovery once the edge is spent) |
| **ring** | 4, 8, 12 | 1, 2, 3 | a **circular** clearing lift first (on fresh balances), then a seeded batch that reroutes across the two arcs as one depletes |
| **scale-free** | 30, 100, 300, 1,000 | 1, 2, 3 | a Barabási–Albert graph (`edgesPerNode = 2`); a clearing lift at hub 0 first, then a seeded batch so hub edges see repeated traffic and deplete |

Plus one raised-base-latency line (50 ms per delivery) to confirm the **simulated** discovery timing metrics
track identically between the two entities (a raised base latency does not trip the `network-conditions`
capability, so it stays in scope). Capacity depletes **across** each sequence, so a later query's discovery reads
the projected (changed) terms — the crux the cross-check is built to catch (if the two entities' `project()`
ever drifted, a later query's metrics would diverge and the differ would name it).

## What it compares

Every field in the fast entity's **declared scope**, computed identically for both entities from one query's run
and deep-compared per payment (the authoritative list is `COMPARED_FIELD_SET` in `src/sim/entity-cross-check.ts`):

- **route existence** — `found`, the concrete `route` `[from, …, to]`, and the `tallyPath` (hop tally indices);
- **consensus commit** — the `outcome` (commit / void / pending) and the booker's `recordedCount` / `pendingCount`;
- **discovery reach** — `plansFound`, `nodesTouched`;
- **discovery cost** — `messages`, `roundsUsed`, `pruneReasons` (per reason), and the simulated-clock timing
  (`timeToFirstPlanMs`, `timeToCompletionMs`);
- **per-tally capacity** — every tally's store balance after each payment booked (`balancesAfter`).

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs the cross-check, writes out/summary.json
```

It is a **standing guard**, not a report. On **any** disagreement on **any** field of **any** payment, the
script prints the first-differing payment (the differ names it: shape, seed, payment index, query, field, both
values) and exits non-zero — so `regenerate.sh` fails loudly and CI / a human sees the break immediately. On
full agreement it exits zero and writes `out/summary.json`.

The whole committed run finishes in ~1–2 minutes under Node's **default** heap (no raised heap needed — these
sizes are small for the real engine). Progress is streamed one line per scenario, so the run never goes silent.

## The pinned artifact: `out/summary.json`

Because the comparison outcome is **deterministic** — pass/fail plus the per-shape/seed counts of payments
checked / found / committed / voided, all from the seeded network / workload / identity streams, with **no**
wall-clock — `out/summary.json` is **byte-pinnable**, like the sweep experiments' `.jsonl` (and unlike the
timing experiments' `out/run.log`, which carries wall-clock and is a representative sample). `regenerate.sh`
reproduces it byte-identically. **If a re-run changes `out/summary.json`, non-determinism has leaked in — fix
it, do not commit a drifting artifact** (this experiment must satisfy the general
`debt-tallysim-experiment-drift-guard`). The file carries no millisecond timings or RSS: those are the timing
experiments' concern and are explicitly non-pinned there.

## Finding

**Full agreement.** The fast entity and the real `taleus-core` engine agree on every declared-scope metric of
every cooperative payment, across all 28 scenarios (line / ring / scale-free × seeds × sizes, plus the latency
variant). No narrowing of the fast entity's capability set was needed. See the counts in `out/summary.json` and
the matching record in [`../../docs/design.md`](../../docs/design.md) § The entity interface → *Standing
cross-check*.

This is the expected result: the prereq's jest test already proved agreement, and this experiment makes that
agreement regenerable and visible at a glance (and at a few larger scale-free sizes). A future disagreement here
that the test did **not** catch would mean this experiment reaches a case the test does not — a real finding:
the fix is to **narrow** the fast entity's declared capability and record exactly what was narrowed and **why**
(both here and in `docs/design.md`), not to loosen the comparison or suppress the failure.
