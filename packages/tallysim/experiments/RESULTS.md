# Experiment results log

One dated entry per notable run, newest first, so past results stay findable after an experiment is
regenerated. Each entry: date, commit, experiment and spec, scale, headline numbers, and where the output is.

- **In-band** experiments pin their output in `<experiment>/out/`; regenerating overwrites it, so the entry's
  commit is how to recover that run's files (`git show <commit>:<path>`).
- **Out-of-band** runs (e.g. `trading-year` showcase) write dated files (`out/<YYYY-MM-DD>-<spec>.*`); commit
  the ones worth keeping and link them here.
- Ad-hoc runs (viewer, MCP) earn an entry only when their result matters; say how to reproduce (seed, params).

The detailed reading of each experiment stays in its README § Finding and tallysim `docs/design.md`.

## 2026-12-05 — trading-year pilot

- Commit: `b5486f1` (output `trading-year/out/pilot.{jsonl,csv}`).
- Scale: closed economy, 36 periods, 2,073 payments, 2 injected refusers, real entity, seed 0.
- Commit rate 63.0 %; success given a route 69.0 %; settled outside the network 26.0 %.
- Clearing: 213 of 576 attempts committed (288 found no loop, 75 refused); 880 units of capacity recovered.
- Called due: 28 debts, 1,194 units. Bad-actor failures by distance from a refuser: d0 61, d1 93, d2+ 74
  (d2+ are one-shot route give-ups, not value losses).
