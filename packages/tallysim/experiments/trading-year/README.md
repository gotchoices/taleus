# Experiment: the trading year — does a credit network keep payments flowing?

**Question.** Over a long stretch of simulated time, how well does a tally (private-credit) network keep
payments flowing? Specifically: what share of payments succeed (and succeed *when a route actually exists*),
how much credit capacity ends up **in use** vs **stranded**, how much the network **clears itself** vs has debt
**called due and settled outside**, how balances settle **by profile**, where the network **clogs**, and how a
few **bad actors** are contained over time.

This is the trading-tier counterpart to the oracle tier's [`route-existence/`](../route-existence/) and the
discovery tier's [`found-vs-oracle/`](../found-vs-oracle/). Where those sweep a *batch* of independent queries
over many networks, this drives one **population's** economic life — earn, budget, pay — over the real
discovery + consensus execution substrate, one period (a "day") at a time, on the `taleus-core`-backed **real
entity** (`cli/trade.js` → `sim/trading-run.ts`). The output is a **time series**, one record per period.

**Out of band until the record medium models bad actors.** Both configs run on the real entity with injected bad
actors over the message medium. The real entity now runs on the record medium only, and no message-medium entity
declares `bad-actors`, so the trading run refuses both specs (naming the capability and the knob). `manifest.json`
lists them as `outOfBand`, `regenerate.sh` regenerates nothing, and `out/pilot.*` and the dated showcase runs are
the last results recorded before the change. What follows describes the experiment as it ran.

## The two configs (and the budget decision)

A whole real-entity trading **year** at the developer's full defaults (500 entities, ~365 periods) runs on the
order of **hours** of wall-clock — the real accounting engine's per-committed-payment cost (sign-and-settle
lift + per-tally finalize, ~tens of ms each) times the
hundreds of thousands of payments a year of 500 entities dispatches. That is firmly past the 10-minute
agent-run idle ceiling, so — exactly as the 50,000-entity scale point is run out-of-band — this experiment
ships **two configs of the same economy**:

| config | spec | scale | entity | run by | wall-clock | outputs |
|---|---|---|---|---|---|---|
| **pilot** | `specs/pilot.json` | 40 entities × 36 periods | real | `regenerate.sh` (normal flow) | **~2:02**, peak RSS ~170 MB | `out/pilot.{jsonl,csv}` — **committed, byte-pinned** |
| **showcase** | `specs/showcase.json` | 500 entities × 365 periods | real | `regenerate-showcase.sh` (**out-of-band**, human/CI) | **hours** (≈ 2.4 GB heapUsed / ≈ 3.5 GB RSS extrapolated — a 4 GB heap carries it) | `out/<date>-showcase.{jsonl,csv,run.log}` — dated, one set per run |

The trading driver releases each lift's history the moment it is booked (discovery contexts, settled strand
pledges — `sim/trading-run.ts` § Memory release), so memory grows only ≈ 0.012 MB heapUsed per entity-period
(the residual: consensus records and V8 overhead). Measured curve and holders: `../RESULTS.md` (2026-12-06,
release entry).

Both drive the **same closed economy** (below), so the pilot is the showcase in miniature: the CI guard pins
the trend numbers at a small scale, and the showcase makes the year-long statement at full scale. The pilot's
outputs are **deterministic** (seeded) and **byte-identical** run to run — `regenerate.sh` reproduces the
committed `out/pilot.*` exactly. (A run's wall-clock varies, but the JSONL/CSV carry only outcome metrics, so
their bytes do not.)

## The economy (both configs)

A minimal **closed supply-chain ring**, adapted from the starting profiles in
[`../../profiles/`](../../profiles/) (same `EntityProperties` fields — income / spend / credit / clearing)
distilled into four ring profiles plus a hub:

- Money flows in a cycle: **household → shop → distributor → firm → household** (wages close the loop). Each
  ring profile `take`s from the profile it pays and `give`s to the profile that pays it, so every edge has
  demand on both sides and the generator wires it; the resulting money digraph is a single cycle, so the mix's
  **flow closure is clean** (`report.flowClosure.closes === true`, no draining profiles — the generation report
  rides on every period record, so this is checkable from the artifact alone). A closed economy is the point:
  it does **not** trivially drain to all-settled-outside.
- A small **hub** (`both`-partners everyone) shortens discovery routes and gives circular (clearing) lifts
  somewhere to rotate.
- **Credit limits are fixed integers** (household 40, shop 50, distributor 60, firm 80, hub 300). This is
  deliberate: `isPinnedAtCapacity` / `strandedCapacity` key off a directed capacity hitting **exactly 0**
  (`balance === a credit limit`), and payment balances are integers — so with the **float** credit limits the
  realistic `profiles/` draw, a tally never pins exactly and `capacityStranded` / `talliesClogged` read ~0
  regardless of the economy. Integer limits let the stranding / clearing-recovery / clog machinery actually
  fire, so the pilot exercises the *entire* measurement surface. (See the tripwire note at
  `src/sim/trading-metrics.ts` — a run over a float-limit population reads near-zero stranded/clogged.)
- A small **bad-actor** injection: `consensus.refuserFraction: 0.05` (two refusers at 40 entities) — a refuser
  on a taken route signs no-promise, voiding that lift — so the bad-actor-over-time trend is non-trivial.

The pilot uses `callDue.periods: 8` (so debt actually gets called within 36 periods); the showcase uses the
developer's default `callDue.periods: 30` over its ~365.

## Regenerating

```
./regenerate.sh                                                  # the pilot — ~2 min, writes out/pilot.{jsonl,csv}
NODE_OPTIONS=--max-old-space-size=4096 ./regenerate-showcase.sh   # the showcase — HOURS, out-of-band only
```

`regenerate.sh` rebuilds tallysim and runs `cli/trade.js` over the pilot spec, streaming one progress line per
period to stderr (so a long run never goes silent), and reproduces the committed `out/pilot.*` **byte-identically**.
`regenerate-showcase.sh` is the out-of-band (human/CI) year-long run; do **not** run it inside an agent ticket.

The in-band spec list lives in [`manifest.json`](manifest.json) — the single source `regenerate.sh` reads, so
the two can never drift. `pilot` is in-band; `showcase` is declared under `outOfBand` there (no committed
`out/` expected), so the guard does not demand any `out/*-showcase.*`. `yarn test`
(`src/experiments-manifest.test.ts`) enforces at commit time that `specs/` and `out/pilot.*` stay consistent;
there is no combined artifact here (`combined: null`), so the concat check is skipped, and it does **not**
re-run the engine.

The strong guard that *does* re-run the engine is [`../verify.sh`](../verify.sh) (Layer 2): it regenerates
every byte-stable experiment into a throwaway temp dir and fails on any byte drift from the committed data —
catching the case where a code change moved the output but `out/` was never regenerated. For this experiment it
regenerates **only the pilot** (`manifest.specs`), never the multi-hour `showcase`. It is **out-of-band**
(rebuilds the workspace and drives the real engine; ~5-7 min total across all experiments, of which the pilot
is ~2 min) and is **not** part of `yarn test`; run it deliberately after a change that could move output.

## Finding

Recorded in [`../../docs/design.md`](../../docs/design.md) § Trading run → *The trading-year experiment*. In
short, from the committed pilot (36 periods, 2,073 payments): the closed ring sustains a **63 % commit rate**
and **69 % success-given-route** while capacity-in-use climbs and ~26 % of payments **settle outside** as
tallies fill; self-clearing **recovers 880 units** of stranded capacity across the run and **28 debts** (1,194
units) are **called due** — both *counted* outcomes, not failures. Bad-actor loss is attributable (failed
payments bucket by hop-distance from the two refusers), and the handful of distance-2+ failures are **not value
losses** (the lift voids atomically) but one-shot route give-ups under the driver's no-retry policy. The
showcase is expected to show the same shape sustained over a full year at 500 entities — with the
clearing-loop DFS cost (`buildCircularOutcome`) the likely binding term at that scale.
