# TallyNet status and sequence

Where TallyNet and its simulator stand, as a checklist in the order the work follows. Design lives in [design.md](design.md); the work itself lives in `tickets/` (slugs below, without sequence prefixes). Tick items as they land; this file records the **sequence** and why.

## Strategy: real code in a simulated world

TallyNet was developed and measured on its own first, with a simulator stand-in for the Taleus entity. That stand-in began to duplicate `taleus-core` (and once got shared-tally recording wrong), so the plan changed (2026-11-27):

- **Bind now.** `taleus-core` binds TallyNet's settlement node over the tally strands: every lift step a record on a shared tally, never a message (design.md; Taleus `docs/architecture.md` § Lifts and TallyNet). The binding contract is architecture § What a lift records on a tally.
- **Simulate only the world.** The simulator runs real `tallynet` and, per run, either real `taleus-core` entities or a deliberately simple fast entity behind one interface; it builds the population, wires shared tallies and the clock, injects faults and observes. Spec: [`packages/tallysim/docs/spec.md`](../../tallysim/docs/spec.md).
- **Every node decides alone.** No rule is global (design.md principle 0). The simulator may set up the world and watch it; every runtime transition is an entity acting on what it holds.
- **Driven by agents too.** The simulator is a service with one command set used by MCP (agents, headless), the CLI and the browser viewer, so agents can run full end-to-end checks and the developer can watch.

### 1. Protocol core
- [x] Shared pieces: crypto ports, session codes, nonces, canonical digest, step sequencing, rule engine; `Clock` and `TraceSink` ports; `tallynet/testing` (`tallynet-scaffold`, `tallynet-discovery-ports`)
- [x] Discovery: one round per level, depth = hops, hooks for currencies (`tallynet-discovery`)
- [x] Consensus (legacy voter engine): union merge, promise then vote, every signature verified on arrival (`tallynet-consensus`, `debt-tallynet-forged-commit-shadows-vote`)
- [x] Regression check against ChipNet: no correctness regressions; push-echo fixed (`tallynet-chipnet-regression`, `bug-tallynet-push-echo-suppression`)
- [x] Voter model: terms (participant / voter / referee), consensus method and lift contract as proposal parameters, acceptance and plan-scoring hooks, the originator's plan→record minting, record pull (legacy voter engine), equivocation proof (`tallynet-terms-and-proposal-params`, `tallynet-lift-policy-hooks`, `tallynet-originator-proceed`, `tallynet-record-availability`)
- [x] Timeouts (legacy voter engine): deadline from the transaction code, voters void at the deadline, recovery loop (`tallynet-deadline-timeout-votes`, `tallynet-stalled-recovery`)
- [x] Void when the promise set never completes: at the deadline a voter that hasn't committed votes void even without every promise, so a lift with a dead participant closes (`tallynet-void-incomplete-promises`)
- [x] Per-node settings for the remaining hard-coded limits (pending-vote cap, proof cap, TTL ceiling), each defaulting to today's value (`tallynet-per-node-consensus-limits`)
- [ ] Equivocation rule as a proposal parameter: first vote counts, or the equivocator counts in neither direction with the proof carried to every member (`tallynet-equivocation-rule`)

### 2. Simulator and viewer, current engine
- [x] Generators, whole-graph oracle, sweep runner and CLI; discovery and consensus on simulated time; refusers, drops, voter-model and timeout scenarios; route-existence, found-vs-oracle and commit-vs-found experiments
- [x] Independent nodes: persistent nodes, originator-minted records, voters from nominations, per-node settings and streams, isolation guard (`tallysim-independent-nodes`)
- [x] Hostile scenarios, hand-driven: forgery and equivocation (`tallysim-hostile-consensus-scenarios`)
- [x] Viewer: graph view, trace replay, live runs, sweep charts, consensus animation, camera controls, voter-set view
- [x] Functional spec (`packages/tallysim/docs/spec.md`) and viewer UX spec (`packages/tallysim-viewer/docs/ux.md`, `feat-tallysim-viewer-ux-spec`)
- [x] Fix the on-route well-known voter crash — a hub that nominates ITSELF on-route now folds to one `[P,V]` member instead of a duplicate (`bug-well-known-on-route-voter-duplicate`)
- [x] Fix the remaining upstream variant: when the well-known hub is the originator (or any node upstream of a nominator on its route) the hub folds to one `[P,V]` member instead of being minted twice and throwing `Duplicate member entry in topology` (`bug-well-known-upstream-hub-voter-duplicate`)
- [ ] Viewer UX phase 1: layout, samples, legend, inspector, transport; recorded runs (`tallysim-viewer-ux-phase1`); developer click-through after
- [ ] Simulation service: one command set; MCP, CLI and viewer clients; headless agent end-to-end tests; scheduler and event-order seams (`tallysim-service`)
- [ ] Viewer UX phase 3: large networks, focus, filter, lens (`tallysim-viewer-ux-phase3`)
- [ ] Viewer UX phase 2: one payment live through the service, path choice, faults (`tallysim-viewer-ux-phase2`)

### 3. Binding to Taleus
- [x] Bind `taleus-core`: voter sets, the tally verification contract, lift contracts, either partner finalises, dispute file; rename ChipNet → TallyNet — landed across `9.21`–`9.28` (see `tickets/complete/`)
- [ ] When a tally may release a held pledge (`feat-lift-timeout-release`)
- [ ] Real multi-currency lifts (`feat-tallynet-multi-denomination`)

### 4. Simulator on real entities
- [ ] One entity interface, two implementations (`tallysim-entity-interface`)
- [ ] Fast entity: today's stand-in trimmed to route and capacity questions (`tallysim-fast-entity`)
- [ ] Real entity: `taleus-core` with shared in-memory tallies; deadbeats; tallies-recorded metric (`feat-tallysim-taleus-tier`)
- [ ] Cross-check fast against real (`tallysim-entity-cross-check`)
- [ ] Profiles, populations and trading; long run (brainstorm with the developer first) (`feat-tallysim-trading-model`)
- [ ] Viewer UX phases 4–7: populations and files, live stepping with faults at any step, long run, freeze and resume (tickets after the simulator pieces land; a short Fable pass first)
- [ ] Multiple currencies in the simulator (`feat-tallysim-multi-denomination`); clearing discovery over the real protocol now runs in the sweep tier — remaining: a checked-in result set (`feat-tallysim-clearing-experiment`) and the trace/viewer/consensus wiring (`feat-tallysim-clearing-trace`)

### 5. Policy (brainstorm with the developer)
- [ ] Reputation, evidence, dispute file and expelling bad peers, fed by the hostile-actor results (`feat-tallynet-hostile-peers`)
- [ ] Settlement code: implement the measured candidates as selectable rule sets (`feat-lift-timeout-release`, rewritten 2026-12-11). Interim fix for the any-refusal split **landed** (`13.665-bug-tallynet-refusal-voids-lift`): a participant's `NP` no longer instant-voids; a voter that holds a verified refusal votes `NC`, and the lift voids on the deciding `NC` count — so two honest nodes can no longer split on the same lift. The settlement-code rule sets remain the follow-on.
- [ ] Lift rule sets: content-addressed, order-free rules a lift names by CID (`lift-rules.md`, `feat-tallynet-lift-rule-sets`). Encoding half **landed** (`tallynet-rule-set-encoding`): the typed model, canonical DAG-CBOR encoding and the CID that names a rule set, in `src/ruleset/` (the two worked examples included as fixtures). Parameter-value validation **landed** (`tallynet-rule-set-value-validation`). Remaining: see § 6.

### 6. Settlement: from measured algorithms to the app (plan, 2026-12-12)

Strategy: no algorithm is perfect, so none is "the" rule. Catalogue every algorithm with a stable name (CID +
short name) and its measured profile; support a developer-chosen **shortlist** in code; make the engine
rule-set driven (one general evaluator for values/validity/finality, one small behaviour driver per rule set);
give the app a generic lift-status and human-action API so it never needs algorithm-specific screens. Formal
modelling pauses after the out-of-band runs; the independent audit runs beside the code work. Measure, do not
decide.

Order (R = tess runner, A = interactive agent, D = developer):
1. [x] A: out-of-band TLC — fresh long searches of the ladder carriers (3-party honest, stolen key, byzantine
   relay; 4-party honest): no violation, none complete (`findings/runs.md` § out-of-band long runs). The two
   liveness lassos were dropped (both expected to fail; argued instead).
2. [x] R: late-commit rate under a latency tail (`13.71-tallysim-late-commit-latency-tail`).
3. [x] D: choose the shortlist (written into `13.74`).
4. [x] R: rule-set internal consistency (`13.72`), short names (`13.73`), the catalog (`13.74`–`13.77`,
   `packages/tallynet/catalog/`).
5. [x] D + A: syntax for the missing terms (`lift-rules.md`; one draft language, released later as
   `tallynet.rules/1`; `agreed` outcomes + alarm; shortlist A keeps its automatic unwind). Deferred, not
   blocking: `findings/summary.md` refresh. (The settlement section of `design.md` is written: § Settlement
   under a rule set.)
6. [x] R: language reference `docs/rule-language.md` (`13.81-tallynet-rule-language-reference`); complete the
   draft vocabulary + fixtures for the remaining catalog entries (`13.82-tallynet-rule-set-vocabulary-complete`).
7. [x] R: general evaluator (`13.83-tallynet-rule-set-evaluator`; `state(e)` from the decision only, `13.84`). In parallel, D + A: independent audit of the
   shortlist (`feat-tallynet-formal-shortlist-audit`).
8. [x] R: proposal/acceptance (`13.85`), rule-set record fields (`13.852`), chit proofs checked off-database
   by the evaluator (`13.855`–`13.856`; the schema now judges no lift at all); shortlist drivers A/B/C,
   retiring the interim classifier (`13.86`–`13.8614`); route constraints and non-default e2e (`13.865`,
   `13.866`); high-key facts counted only under the high key (`13.88`).
9. [x] R: app-facing status API + `docs/integration.md` (`13.871`, `13.872`).
10. [ ] R: algorithms head to head in tallysim (`feat-tallysim-settlement-comparison`); app wiring for
    stories 23/32 (`feat-lift-attention-wiring`, needs `feat-attention-signals`).

### 7. Records, not messages (worked in the foreground with the developer, tracked in Taleus `docs/STATUS.md`)
- [x] Settlement node run a step at a time over shared tallies (`taleus-core` `src/lifts/`); docs brought back to the record-based design
- [x] Route search as records: `considerQuery` / `considerAnswer` over records a party holds, with hints; the per-party rules shared with `DiscoveryNode` (`rules.ts`), which stays for the long-lived hosts until tallysim moves over; parity with it on random graphs
- [x] tallysim on the new lift code (its record medium); `taleus-core`'s legacy `src/lift/` retired
- [ ] The legacy voter engine (`src/consensus/`) retired: tallysim's message medium still runs it

Parked: `feat-tallynet-formal-two-way-unwind`, `debt-tallynet-formal-ladder-timely-leg` (catalogued as
unexplored/open).

### Deferred until a step needs them
Protocol: `feat-tallynet-multi-path-lift`, `feat-tallynet-bidirectional-search`, `feat-tallynet-trust-query`, `feat-tallynet-identity-verification`, `debt-tallynet-query-economics`. Overtaken by the record-based design (§ 7), so obsolete: `feat-tallynet-adaptive-budget` (no budgets), `feat-tallynet-routing-hints` and `feat-tallynet-discovery-caching` (hints and old records steering are the design), `feat-tallynet-lift-identity-options` (per-lift keys are the design).
Simulator: `feat-tallysim-viewer-3d` (only if phase 3 falls short), `feat-trace-plan-found-path`, `feat-tallysim-false-capacity-advertising`, `feat-tallysim-hostile-query-flooding`.
Cleanups: `debt-tallynet-macrotask-callback-drop`, `debt-tallysim-sweep-clone-extraction`, `debt-tallysim-viewer-headless-webgl-smoke`, `debt-tallysim-experiment-drift-guard`.

## Regression check against ChipNet

Done (`tallynet-chipnet-regression`): no correctness regression; feature tables in [chipnet-review.md](chipnet-review.md) § Regression check.

## Research question

How complex must a tally network become before lift payments become statistically likely? Results so far are in `packages/tallysim/docs/design.md`: § First experiment (route existence), § Found vs. oracle (discovery), § Commit vs. found (consensus: 10% refusers already cost a third of commits). A fuller answer needs real entities, profiles and trading, and the hostile-actor results.
