description: Add simulated people who trade with each other over time, so that balances and credit capacity build up and run out the way they would in a real economy, and measure how well lifts keep the network working under that load.
prereq:
files: packages/tallysim/, packages/tallysim/docs/design.md, ../../mc/mychips/doc/sim-agent.md
----

> **Now framed by the functional spec** (`packages/tallysim/docs/spec.md` § Population, § Activity, § Running: long run): entities are property values drawn from **profiles** (worker, employer, retailer, …) mixed into a **population** from text files, with partner preferences shaping the graph and money flowing in a circle. The brainstorm settles the property list, the starting profiles, how the generator meets partner preferences, and the trading loop; it runs on real entities.

Network shape alone does not decide whether lifts succeed. Lifts need credit capacity in the right **direction**, and that comes from trading: an entity that buys more than it sells uses up its capacity in one direction, and lifts (especially circular ones, which clear debt around a loop) restore it. Without a trading model, simulation results describe random graphs, not economies.

Needs a brainstorm with the developer before planning: which agent behaviours matter (producers vs. consumers, regular payment patterns, entities that seek out new tallies when a lift fails, credit limits that grow with trust), and which questions it must answer. MyCHIPs' agent modeler (`../../mc/mychips/doc/sim-agent.md`, versions 1–3, and its "Objectives for User Agent Model") is the prior art.

Candidate metrics: lift success rate over time, fraction of trade demand met, credit stuck with no usable capacity, share of debt cleared by circular lifts, how these vary with network growth.

## Brainstorm outcome (2026-12-04)

Settled with the developer (the spec's § Population, § Activity and § Running: long run now say this):

- **Headline question.** Over a simulated year of a profile-based economy: what share of payments succeed,
  how much capacity is stranded on the wrong side, and how much the network clears itself. Keep the frame
  honest: an unclearable debt is not dead — under its tally's terms the creditor can call it due and be paid
  by other means. So "settled outside the network" is a counted outcome, not a failure; self-clearing is the
  desired path, and the run measures how much of it to expect.
- **Who gets paid.** Repeat payees are usually tally partners (a regular store: direct tally payment, no
  search); one-off payees are a different party each time (marketplace sellers: usually a linear lift). A
  per-profile `repeat share` property sets the split.
- **Clearing is local.** No global policy. Any entity may start a circular lift when it holds value on one
  tally it would rather have on another; its own clearing properties (prior art: MyCHIPs' per-tally trading
  variables target / bound / reward / clutch) decide when. Everyone on the loop earns a small relay margin
  and joins if the lift looks viable; well-known entities get lifts accepted more easily because others
  accept the voters they propose.
- **Entity tier.** Run on whatever the CPU budget allows: real entities by default, fast entities for very
  large runs (freeze → micro for real-entity close study).
- **Static graph.** No tally opening/closing during a run for now; an evolving graph is a later feature.
- **"Failed".** A lift fails only when a voter majority refuses in the final phase — rare, provable,
  attributable. "No route found" is not a failed lift: the payment is settled outside the network (counted).
  A long partition leaves chits provisional until contact returns. Each entity applies its own policy
  (retry, smaller amount, pay by other means); no global rule.
- **One unit of account** in the simulator for now; several later (`feat-tallysim-multi-denomination`).
- **Profiles.** Start from a reasonable guess (informed by `sim-agent.md`); revisit if run outcomes look off.

Defaults (agreed): relay margin 0.1% of the amount moved, per-entity adjustable; a creditor calls a debt due
when the balance has sat above 80% of the credit limit for 30 periods (per-entity term); period = one day;
first run = one year, 500 entities, real entities if the CPU budget allows.

Plugs into the "step the economy" seam left in `tallysim-runner` (the tail of the tallysim network-model tier).
