description: DEFERRED until explicitly needed. Run one very large simulated tally network spread across many machines — eventually thousands of volunteers' computers in a community simulation — possibly as clusters of Sereus databases talking the normal Sereus way.
prereq: debt-tallysim-trading-memory-profile, feat-tallysim-farm-lan
files: packages/tallysim/, packages/tallysim/docs/design.md
difficulty: hard
----

## Status

**Do not plan or build until the developer asks for it.** Today one run is one Node process with one virtual
clock and every entity in one heap. Independent runs already scale across machines (`feat-tallysim-farm-core` + `feat-tallysim-farm-lan`)
and one run's memory is being trimmed (`debt-tallysim-trading-memory-profile`). This ticket is for when a *single*
network outgrows one machine.

## Two directions

**A. Partitioned simulation (deterministic).** Conservative parallel discrete-event simulation: partition the
tally graph (min-cut, so most tallies stay inside a partition), one partition per machine. Messages crossing a
partition carry link latency, which gives each machine a safe lookahead window: all machines advance to
`t + minLatency`, exchange the cross-partition messages for that window, repeat. Order cross-partition events by
(time, source node, sequence) so the run stays reproducible. Per-node seeds (`deriveNodeSeed`) and node-local
tally state already fit this. Metrics are reduced per window or at the end. Good for controlled experiments at
10⁵–10⁶ entities on a LAN.

**B. Community emulation over Sereus (realistic, not reproducible).** Each participating machine hosts a cluster
of simulated entities whose tallies are real Sereus strands (`taleus-sereus`), and lifts run over real tallynet
transport between machines — the protocol running as it would in production, at a scale no lab can match
(e.g. 10,000 volunteers each hosting a slice of a population). Needs: a coordinator that hands out population
slices and collects metrics; a way to inject activity (the trading driver per slice); clock handling (real time,
or a shared accelerated clock); trust boundaries (volunteers' machines are untrusted — results must be signed
or cross-checked); churn (machines leaving mid-run). Builds on `feat-tallysim-external-node` and the cadre work.

A is the simulator scaling up; B is closer to a public testnet. Decide which (or both) when this is picked up.

## When to pick up

When a question needs a single network larger than a 32 GB machine can hold after the memory work, or when a
community testnet is wanted.

Evidence so far (2026-12-07): the 500 × 365 showcase was CPU-bound, not memory-bound. It ran on one core of twelve and
had not finished day 1 after 3.5 h. `feat-tallysim-scale-extrapolation` sizes the gap first. Even within one machine,
direction A (partitions as worker threads) would use the idle cores.
