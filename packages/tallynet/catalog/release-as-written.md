---
name: Local lift, release as written
slug: release-as-written
status: explored
base: payee-decides
evidence: simulation
profile:
  honest-short: "No if all four duties are kept and messages arrive within a known bound; otherwise yes, at any spacing"
  stays-locked: "a giver to a dark party, until the outcome arrives; between two dark parties, locked"
  needs-person: "no"
  known-flaw: "an honest party ends short if a duty is skipped or a message runs late, at any spacing"
missing-terms: []
findings:
  - file: local-lift.md
    section: "13.48972 local lift — the fallback studied: who ends short, stuck or whole under seek-then-sign"
  - file: local-lift.md
    section: "13.62 local lift — release spacing as a formula: the safe gap by position and route length"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Local lift, release as written

The release rule **as the developer wrote it**. A receiver first **seeks** the same release toward the payee,
and may sign at once if its own gives are already dealt with; but past its tally's own deadline it signs
**regardless**. The deadline grows toward the payer:
`release time = expiry + grace + position × step`, so tallies nearer the payee release first. The design
comes with a **delivery bound** — a message between two live parties arrives within a known number of ticks.

This is the release mechanism at the heart of the [leading mix](leading-mix-final.md); this entry studies it
on its own, before recovery and the other layers are added.

## Expressibility

This rule needs **no new language terms** — it is the release rule of the leading worked example, written in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Examples and § Appendix A8. It has **no short name or CID
here** (the "—" in the index), because no standalone fixture was pinned for it: the pinned rule set is the
full [leading mix](leading-mix-final.md), which is this release rule wrapped in recovery, committed-give
answers and proof-carrying chits. The release rule alone is shown here for study, without its own pinned
rule set.

## The common base

Named against [payee decides](payee-decides.md) — one voter, a cheating payee hurts only itself — this is the
[local-lift](local-lift.md) family's "release as written" refinement: a seek-first release ([L0+SF](local-lift-l0-seek-first.md))
with a **per-position deadline** (growing toward the payer) in place of L0's single flat deadline. The
[leading mix](leading-mix-final.md) is this rule plus recovery and the other layers.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48972 (the fallback studied)
and § 13.62 (the safe-spacing formula), and the "Local lift, release as you wrote it" row of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side.
Evidence strength is **simulation** (time-cut searches plus simulation on restricted schedules, never
complete); stated as the findings state it — it is **not** rounded up to "holds".

- **Can an honest party end short?** **No**, if four duties are kept and messages arrive within the bound:
  the payee decides by the expiry, each receiver answers by its deadline, everyone forwards what it holds
  promptly, and everyone applies the outcomes it holds. One tightening is needed — a party whose own give is
  already committed must answer with the commit, never by releasing its receive. **Otherwise yes**, at any
  spacing.
- **Most a cheater gains:** no more than walking away, taken from its direct partner.
- **Evidence left behind:** releases are attributable; a refuser looks dead (C9).
- **What can stay stuck:** a giver to a dark party, until the outcome arrives; between two dark parties, the
  tally is locked (under free, unbounded schedules).
- **Must be trusted / online:** the payee, plus timely behaviour by everyone.

## Known flaws

- **A skipped duty or a late message shorts an honest party, at any spacing.** The no-short result holds only
  under the four duties and the delivery bound. If a duty is skipped or a message runs late, an honest party
  can end short even two seats from a silence (the broken-containment case, **C5**) — and no wider release
  spacing fixes it. The residual risk is an honest party whose incoming proof was delayed past the bound.
- **The evidence is restricted.** Results are time-cut plus simulation on restricted schedules, never a
  complete search — weaker than a proof.

## Open questions

- What delivery bound and release spacing to promise in practice. § 13.62 gives a formula a party can compute
  from its own position and the route length (wider past a dark relay); whether to adopt it is a design
  choice.
- Whether to pursue this rule with the four duties and the tightening, or move to the fuller
  [leading mix](leading-mix-final.md), is the decision the findings frame.
