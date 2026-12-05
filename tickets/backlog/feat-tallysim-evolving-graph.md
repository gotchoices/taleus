description: Let simulated participants open and close tally relationships while a long run is in progress, so the network grows and reshapes over time instead of staying fixed for the whole run.
prereq: feat-tallysim-trading-run
files: packages/tallysim/src/sim/, packages/tallysim/docs/spec.md
----

Deferred from the trading-model brainstorm (parent `feat-tallysim-trading-model`, 2026-12-04): "Static graph.
No tally opening/closing during a run for now; **an evolving graph is a later feature**."

The first trading run (`feat-tallysim-trading-run`) runs on a **static** graph — the population is generated
once and the set of tallies does not change for the whole run. A real economy is not static: people take new
jobs, change suppliers, quit relationships. MyCHIPs' agent model (`../../mc/mychips/doc/sim-agent.md`)
already contemplated this — agents "decide to open new stock relationships", "respond to new foil
invitations", "request to close an occasional stock/foil tally".

This ticket is the future capability to let the trading loop **open and close tallies during a run**, driven
by the same per-entity profile properties (connectedness, reach, partner preferences) that
`feat-tallysim-profiles-populations` uses to wire the graph at birth — now applied continuously.

Open questions a future plan pass must settle (do not resolve here):
- How a new tally is formed mid-run against the persistent-node / shared-store substrate, and how the oracle
  ground truth and the live discovery link terms absorb a topology change mid-sequence.
- What triggers an open or a close (profile-driven; informed by sim-agent.md's decisions).
- Determinism of a changing graph under the seeded streams, and how saved state / replay handles it.
- How trend metrics and "where the network clogs" read against a moving topology.

Not urgent: the static-graph first run answers the brainstorm's headline question. File this so the deferral
is not lost.
