description: Run the attack simulations across the different ways a payment can be approved, measure how badly each attack hurts and which approval rule holds up best, write down the findings, and feed the open questions to the brainstorm ticket about punishing bad peers.
prereq: tallysim-multivoter-and-vote-no, tallynet-equivocation-rule
files: packages/tallysim/experiments/, packages/tallysim/src/cli/consensus.ts, packages/tallysim/docs/design.md, tickets/backlog/feat-tallynet-hostile-peers.md
difficulty: medium
----

> **Re-plan before use (2026-11-27).** Written against the simulator's old entity stand-in. Per `packages/tallysim/docs/spec.md`, bad-actor scenarios run on real entities (`feat-tallysim-taleus-tier`); return this to `plan/` after that lands and adapt it. The measurement goals (several voters, no-voters, consensus-method and equivocation-rule comparison, damage by hop distance) stand.

## Why

The mechanisms now exist (refusers, non-relayers, stacked-voter padding, multi-voter sets, no-commit voters, the `consensusMethod` override, and the inconsistent-settlement / equivocator metrics). This ticket turns them into a **checked-in experiment** that answers the parent plan's two headline measurement questions and records the answers:

1. *How much does each hostile type hurt lift success, and does the majority-voting defence hold?*
2. *Which consensus method should be the default?* — run the same attacks under strict-majority `1/2` and a raised `2/3` (and a weight-split method if one ships), and recommend.

Model it on the existing checked-in experiments (`packages/tallysim/experiments/commit-vs-found/` and `found-vs-oracle/`): committed `specs/*.json`, a `regenerate.sh` that rebuilds `out/*.{jsonl,csv}` and the combined file **byte-identically** and runs agent-runnably (well under ~10 min — keep `N` small, ~50 queries, seeds `[1,2]`, one fixed mid-degree topology such as `scale-free, edgesPerNode=3`, unlimited capacity so a non-commit is always an attack effect, never a depleted tally). Drive it with the existing `yarn workspace tallysim consensus <spec>` CLI.

## The sweeps (one file each, one or two dimensions)

- **No-commit voters × method.** Multi-voter set (`k = 3` or `5`, off-route well-known hubs), sweep `voteNoFraction ∈ {0 … }` under `consensusMethod = 1/2` and `2/3`. Expected: under `1/2`, a *minority* of NC voters cannot break the lift (success holds) and the break point is at the majority; raising to `2/3` moves the break point **earlier** (a split clears neither threshold → more `pending`). `inconsistentSettlementCount` is **0 everywhere** (the correctness floor).
- **Stacked voters × method.** Sweep `stackedVoters` (obscure-referee padding count) under each method; the payer's discovery-time refusal (`planRefusalCount`) should rise with padding and be method-independent (refusal is a discovery-scorer decision, not a vote-threshold one) — confirm and report.
- **Refusers × method** (reuse the existing refuser dial) as the baseline "how much does a promise-refuser cost" curve, to sit beside `commit-vs-found`'s refuser result and show method-independence of a clean void.

## Damage by distance (the containment test)

The goal (tallynet design.md principle 5): a bad actor hurts itself, perhaps its direct tally partners, never a remote party. For every sweep, attribute each member's harm to its **hop distance** from the nearest bad actor (0 = the actor, 1 = a direct partner, 2+ = remote) and by **kind**: value lost (a tally booked on one side only, or the wrong outcome), credit held and for how long, and wasted effort (messages, signatures). **Pass:** no loss at distance ≥ 2, except when a voter majority equivocates or colludes; report that exception separately.

Also measure, under both equivocation rules from `tallynet-equivocation-rule` (`first-vote`, `neither`):

- equivocation with honest timing splits (honest voters divided): the minimum number of equivocators that splits a lift, per threshold;
- late vetoes under `neither` (a member settled, then the proof arrived) and how often a single voter was pivotal;
- the liveness cost (extra voids/pending) of each rule;
- deadbeats (from `feat-tallysim-taleus-tier`): alternating vs adjacent, with and without contact points.

Recommend a default equivocation rule and the **minimum voter-set size and threshold** at which no single equivocator is ever pivotal.

## Findings to record

- A short `### Hostile-actor experiment` subsection in `packages/tallysim/docs/design.md` (under § Consensus simulation, beside the `commit-vs-found` write-up): the data per sweep, the majority-voting result, the method comparison, and a **recommendation** on the default consensus method (likely: keep `1/2` as default — it commits strictly more cooperative-but-split lifts while the strict-majority floor still makes commit/void mutually exclusive; a higher threshold trades availability for a higher bar that only helps against a *near-majority* of bad voters — state the actual trade the data shows). Reference the prereq chain's hand-driven equivocation scenarios for the one inconsistent-settlement boundary rather than re-deriving it.
- Edit `tickets/backlog/feat-tallynet-hostile-peers.md`: feed it the **concrete** questions the data surfaces — e.g. "a minority of NC voters costs ~X% success before the majority breaks it: is that the right place to start down-weighting a repeatedly-NC-voting referee?"; "stacked-voter padding is refused cleanly at discovery — should a padder's reputation drop even though no lift was harmed?"; "method `2/3` trades availability for safety only near a voter majority — is a per-tally or per-lift method choice worth exposing?". Replace the plan's generic "Simulation can measure each policy" line with what the simulation now *does* measure.

## TODO

- Add `experiments/hostile-actors/` with `specs/*.json`, `regenerate.sh` (streams output via `tee`, never silent redirect), committed `out/`, and a combined jsonl, following `commit-vs-found/`'s exact shape and its README/regenerate conventions.
- Run `regenerate.sh`; commit the outputs; verify a second run is byte-identical.
- Write the design-doc subsection with the recommendation.
- Edit `feat-tallynet-hostile-peers` with the concrete questions.
- `yarn workspace tallysim test` / `lint` green.

## Edge cases & interactions

- **Agent-runnable wall-clock.** The consensus sweep is the costliest (keygen + sign/settle per query). Keep the grid small and **stream** output with `tee`; if a spec risks >~10 min, shrink `N`/seeds rather than letting the idle timer kill the run.
- **Byte-identical regeneration.** Pin seeds and spec order; the combined file must reproduce exactly, like the sibling experiments — this is asserted by re-running `regenerate.sh` and diffing.
- **Method comparison must share the attack draw.** `consensusMethod` is drawn on no RNG (it is a static spec field), so the `1/2` and `2/3` runs of a cell see the **same** injected hostile set and the **same** network/queries — the comparison is apples-to-apples. Verify the two method specs differ *only* in `consensusMethod`.
- **`inconsistentSettlementCount === 0` across the whole experiment** — assert it in the write-up as the headline safety result; a non-zero cell is a regression to chase, not a finding to report.
- **Do not add new mechanism here.** If a sweep needs a knob that does not exist, that is a gap in the prereq ticket — note it and route back, don't grow this experiment ticket into a mechanism change.
