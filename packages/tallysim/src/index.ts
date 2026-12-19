/**
 * TallySim: the Taleus tally-network simulator. See docs/design.md.
 *
 * This barrel ships the network-model tier and the oracle: the plain, serialisable network data model
 * (`model.ts`), the directed-capacity model (`capacity.ts`), the capacity/balance distributions
 * (`distributions.ts`), the four seeded network generators (`generators/`), the pure structural graph
 * utilities (`structure.ts`), the compiled directed-capacity graph view (`graph-view.ts`), and the
 * whole-graph oracle (`oracle.ts`), and the experiment harness: the scenario/sweep model (`scenario.ts`),
 * the sweep runner (`runner.ts`), the shared workload primitives (`workload.ts`), the metric aggregation
 * (`metrics.ts`), and the output serialisers (`serialize-records.ts` for the oracle sweep,
 * `serialize-sim-records.ts` for the discovery sweep, sharing one generic core). It also ships the discovery
 * simulation tier (`sim/`), which runs the real `tallynet` route-discovery protocol over a simulated
 * network on compressed time and measures it against the oracle. It also ships the population tier
 * (`population/`): the editable profile/population file formats, their neutral defaults, and the
 * plain-language validators — the data-model foundation the profile-aware generator and trading run build
 * on. It also ships the job-farm core (`farm/`): the farm spec + pure job expander (`farm/spec.ts`) and the
 * pure, platform-neutral slot scheduler (`farm/scheduler.ts`) that farms a batch of independent CLI jobs across
 * parallel slots and merges their outputs in job order. The Node-only CLI (`cli/`) — including the farm's local
 * worker (`cli/farm.ts`) — is deliberately **not** exported here; it is the one platform-specific tier and
 * ships separately.
 */

export * from './model.js'
export * from './capacity.js'
export * from './distributions.js'
export * from './structure.js'
export * from './generators/index.js'
export * from './graph-view.js'
export * from './oracle.js'
export * from './voter-set/trust.js'
export * from './voter-set/acceptance.js'
export * from './voter-set/metrics.js'
export * from './voter-set/policy.js'
export * from './voter-set/policy-metrics.js'
export * from './voter-set/runner.js'
export * from './voter-set/policy-runner.js'
export * from './scenario.js'
export * from './metrics.js'
export * from './runner.js'
export * from './workload.js'
export * from './serialize-records.js'
export * from './serialize-sim-records.js'
export * from './serialize-consensus-records.js'
export * from './serialize-late-commit-records.js'
export * from './serialize-trading-records.js'
export * from './serialize-voter-set-records.js'
export * from './serialize-voter-set-policy-records.js'
export * from './sim/index.js'
export * from './world/index.js'
export * from './population/index.js'
export * from './farm/spec.js'
export * from './farm/scheduler.js'
