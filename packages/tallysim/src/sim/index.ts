/**
 * The discovery-simulation tier: wiring that runs the real `tallynet` route-discovery protocol over a
 * simulated tally {@link Network} on compressed, deterministic time, so a payment search behaves as it
 * would on a live network (each node's own view of its tally capacity, plus latency, dropped messages and
 * sleeping nodes) and finds only routes the all-seeing oracle agrees exist. See `docs/design.md`
 * § Discovery simulation.
 *
 * - `naming.ts` — the node↔entity bijection and the tally→link-id naming shared by harness and conditions.
 * - `well-known.ts` — derive the well-known (high-degree) entities, and build a run's referee nominations.
 * - `terms.ts` — the discovery link-term type and the capacity-aware node policy (the correctness anchor).
 * - `entity.ts` — the entity interface (one participant behind interchangeable implementations) + registry.
 * - `entity-cross-check.ts` — run a cooperative sequence on two entities and diff them (the fast↔real cross-check core).
 * - `conditions.ts` — compile a declarative conditions spec into the harness's per-link condition map.
 * - `identity.ts` — the deterministic signer/verifier layer that gives consensus nodes reproducible keys.
 * - `consensus-resource.ts` — failure-injecting consensus resource ports (keyed by entity id) for tests.
 * - `harness.ts` — build a running discovery (and optionally consensus) network from a `Network`.
 * - `sim-build.ts` — `buildSim`: instantiate the chosen entity's population, then `buildSimNetwork` with its ports.
 * - `plan-select.ts` — the originator's plan-selection policy (shortest-path) over a query's found plans.
 * - `route.ts` — invert a chosen plan's anonymised nonces back to the concrete tally route it walks.
 * - `consensus-harness.ts` — drive one found plan through the real sign-and-settle lift; move money on commit.
 * - `trace-format.ts` — the versioned NDJSON trace-line union, `serializeTraceLine` and `parseTrace`.
 * - `trace-writer.ts` — `makeTraceWriter`: stream a header + network + per-event lines to a `LineSink`.
 * - `protocol-metrics.ts` — pure measurement: trace + outcome + oracle verdict → per-query / per-run metrics.
 * - `consensus-metrics.ts` — pure measurement: consensus trace + lift result → per-lift / per-run commit metrics.
 * - `late-commit.ts` — pure measurement: a committed lift's trace → per-seat commit-delivery timing, late/dark rates.
 * - `sim-runner.ts` — the discovery sweep runner (mirrors `runner.ts`): one record per (cell × seed).
 * - `consensus-runner.ts` — the sequential consensus sweep runner: one commit-metrics record per (cell × seed).
 * - `late-commit-runner.ts` — the sequential late-commit sweep runner: one late/dark-rate record per (cell × seed).
 * - `trading-run.ts` — the period-stepped trading driver: a population earns, budgets and pays over periods.
 * - `trading-metrics.ts` — pure measurement: a period's payment attempts + balances → period metrics.
 * - `record-entity.ts` — the entity interface on the record medium (one party's steps, the tallies' verdicts).
 * - `record-medium.ts` — the record medium: records carried across tallies on the run's clock under its conditions.
 * - `record-step.ts` — one settlement step on a fresh `SettlementNode`: what it records, when it wakes.
 * - `record-fast.ts` — the fast entity on the record medium: one plain shared record per tally.
 * - `record-host.ts` — drive searches and lifts on the record medium; read outcomes and tally verdicts.
 * - `record-cross-check.ts` — run one payment sequence on two entities' record populations and diff them.
 */

export * from './naming.js'
export * from './well-known.js'
export * from './terms.js'
export * from './entity.js'
export * from './entity-cross-check.js'
export * from './conditions.js'
export * from './identity.js'
export * from './consensus-resource.js'
export * from './hostile-records.js'
export * from './harness.js'
export * from './sim-build.js'
export * from './plan-select.js'
export * from './route.js'
export * from './consensus-harness.js'
export * from './consensus-metrics.js'
export * from './late-commit.js'
export * from './trace-format.js'
export * from './trace-writer.js'
export * from './protocol-metrics.js'
export * from './sim-runner.js'
export * from './consensus-runner.js'
export * from './late-commit-runner.js'
export * from './trading-run.js'
export * from './trading-metrics.js'
export * from './record-entity.js'
export * from './record-medium.js'
export * from './record-step.js'
export * from './record-fast.js'
export * from './record-host.js'
export * from './record-cross-check.js'
