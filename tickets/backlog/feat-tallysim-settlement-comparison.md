description: Run the implemented lift algorithms head to head in tallysim on the same networks and faults, so each comes with performance numbers — commit rate, time to settle, credit locked and for how long, how often a person is needed, losses — beside the formal safety profile.
prereq: tallysim-settlement-node-host
files: packages/tallysim/src, packages/tallysim/experiments, packages/tallysim/docs/design.md
----

## Why

The formal studies say what each algorithm can do (safety, who pays); they cannot say how often or how fast.
Tallysim runs the real engine with latency spreads, drops, sleeping nodes, non-relayers and bad actors
(`experiments/late-commit-rate/`). Once the engine runs several catalogued algorithms
(`packages/tallynet/catalog`), the same specs give a per-algorithm performance profile. Ground rule: **measure,
do not decide.**

## Scope (to be planned when promoted)

- Spec axis: the rule-set CID (and its parameter values). Same networks, seeds and faults per algorithm.
- Per algorithm: commit rate, settle time distribution, credit locked × time, stuck lifts at run end, lifts that
  would need a person (and at which rung), honest-party shorts and overlifts (should match the formal
  profile; any mismatch is a finding).
- A findings file with one table per fault setting; link it from each catalog entry.
