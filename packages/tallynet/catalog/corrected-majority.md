---
name: Corrected majority
slug: corrected-majority
status: explored
base: chipnet-today
short-name: tr0:vpc7-t0qj
cid: bafyreie7v6suyeplkocc46piy6mnxnisv5haq4fc4bxqktokihozq7ic6i
evidence: complete
profile:
  honest-short: "Not from a double-promising participant (complete, 3 parties); yes from one vote-equivocating voter at a strict majority — harder counts stop the split but can stall"
  stays-locked: "ties, silent voters, and honest deadline stalemates"
  needs-person: "no"
  known-flaw: "one vote-equivocating voter splits a strict majority for good; hardening the counts to tolerate it admits an honest full-turnout stalemate"
missing-terms: []
findings:
  - file: refusal-rule.md
    section: "CorrectedRefusalSplit — the corrected rule on the splitting case: NO VIOLATION (exhaustive)"
  - file: voting-rules.md
    section: "CorrectedVoteEquiv — corrected rule + byzantine vote equivocation: Atomicity VIOLATED"
  - file: voting-rules.md
    section: "13.41 voting-rules sweep — asymmetric rules, small voter sets, and honest stalemate"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Corrected majority

The lift model's **corrected** version of [ChipNet's rule](chipnet-today.md). A refusal is only **grounds for
voters to vote void** — it no longer voids the lift by itself — and the lift settles on a **count of votes**
that excludes any voter caught signing both ways: a deciding count of commit votes commits, a deciding count
of void votes voids. Two whole-number thresholds set the design: `commitNeed` (votes to commit) and `voidNeed`
(votes to void), over a voter set of size `|voter|`.

Short name **`tr0:vpc7-t0qj`** · CID `bafyreie7v6suyeplkocc46piy6mnxnisv5haq4fc4bxqktokihozq7ic6i`. This is
expressible today; the typed rule set is `correctedMajorityRuleSet` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). It is **order-free**: it declares no `order`, because
its two thresholds already guarantee no single consistent view can support both outcomes at once.

## The multi-voter headline

**This is the one finding that parks the whole multi-voter family, so it is stated here once and the other
multi-voter entries link back to it.** *Every settlement design that lets several voters decide can be split by
one lying voter unless its vote counts are hardened past a strict majority — and the only hardening that stops
the split also admits a stalemate among honest voters.* You cannot have all three of: exclusivity (no view
holds both outcomes), zero honest stalemate, and tolerance of even one vote-equivocating voter. The entries
that inherit this base — [commit wins](commit-wins.md), [void wins](void-wins.md), [recovery](recovery.md),
[trusted referees](trusted-referees.md) — each add something on top of it, but none removes it; and the
not-yet-expressible ideas [sequential signing](sequential-signing.md) and [closed step](closed-step.md) run into the
same wall from a different direction. The single-decider family ([payee decides](payee-decides.md) and the
local lifts) exists precisely because it has *no* voter split to cause.

### The three closed-form bounds

The voting-rules sweep ([`../formal/findings/voting-rules.md`](../formal/findings/voting-rules.md) § 13.41)
proves three facts arithmetic in `commitNeed`, `voidNeed`, `|voter|` and `f` (the number of voters that
equivocate their vote), each confirmed by an enumerated set of TLC runs. Recorded here exactly as the findings
state them:

1. **Exclusivity** — no single view holds both majorities iff `commitNeed + voidNeed > |voter|`.
2. **Equivocation tolerance (no split)** — no two views hold opposite majorities iff
   `commitNeed + voidNeed − |voter| > f`; the largest tolerated `f` is `commitNeed + voidNeed − |voter| − 1`.
   (Bound 1 is the `f = 0` case of bound 2.)
3. **No honest stalemate at full turnout** — a full honest turnout always decides iff
   `commitNeed + voidNeed ≤ |voter| + 1`.

Exclusivity and no-stalemate together force `commitNeed + voidNeed = |voter| + 1`, which by bound 2 tolerates
only `f = 0`. To survive even one equivocating voter a rule must reach `commitNeed + voidNeed ≥ |voter| + 2`,
which by bound 3 **necessarily** admits an honest full-turnout stalemate. The `+1` of slack can buy either a
full-turnout decision *or* `f`-tolerance, never both — the choice is a per-proposal one for the participants,
and the model shows the tradeoff without picking a point on it. The pinned fixture here sits at the sweet spot
(`commitNeed + voidNeed = |voter| + 1`: exclusive, no stalemate, `f = 0`) — a strict majority at odd `|voter|`.

## What was measured

From [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side, the
corrected-rule run in [`../formal/findings/refusal-rule.md`](../formal/findings/refusal-rule.md), and the
vote-equivocation run and sweep in [`../formal/findings/voting-rules.md`](../formal/findings/voting-rules.md).

- **Can an honest party end short?**
  - **Not from a double-promising participant** — the bug that splits [ChipNet's rule](chipnet-today.md) is
    gone. A complete search on the splitting ring found no split (`CorrectedRefusalSplit`, 184.7 M states,
    exhaustive within its stopping constraint).
  - **Yes from one vote-equivocating voter at a strict majority.** At three voters, two to commit and two to
    void, one voter signing both `C` and `NC` sits in the forced overlap and splits two honest parties
    permanently — and the harm reaches parties two tally-hops from the cheat, remote parties included
    (`CorrectedVoteEquiv`, simulation; containment broken in `ContainN5Equiv`).
  - **Harder counts stop the split but can stall.** A rule like four-to-commit / three-to-void of five
    tolerates one equivocator, at the cost of a reachable honest stalemate (per the bounds above).
- **Most a cheater gains:** a split, with one lying voter.
- **Evidence left behind:** both of a liar's votes, if they are kept (value questions here are reasoning, not
  measured — the model tracks signed faces, not balances).
- **What can stay stuck:** ties, silent voters, and honest deadline stalemates.
- **Must be trusted / online:** a voter majority.

## Parameter-only variants (same rule, different counts)

Different `commitNeed` / `voidNeed` over the same voter set are **not new designs** — they are this rule set at
different parameter values, so they belong under this entry rather than as separate catalog pages. The sweep
measured several, each reducible to the bounds above:

- **Strict majority** (sweet spot at odd `|voter|`): exclusive, no stalemate, tolerates `f = 0`. The pinned
  fixture.
- **Asymmetric** (e.g. three-to-commit / two-to-void of three, or three/two of four): reaches the sweet-spot
  sum at even `|voter|` that symmetric strict majority overshoots — still `f = 0`.
- **Hardened** (sum `≥ |voter| + 2`, e.g. four/three of five, or unanimity): buys `f ≥ 1` tolerance and takes
  the honest stalemate.
- **Sub-majority** (sum `≤ |voter|`): **not exclusive** — it splits even with nobody lying
  (`CorrectedSubMajority`). Recorded as the rule that fails, not a candidate.

## Known flaws

- **One vote-equivocating voter splits a strict majority, for good.** This is the multi-voter headline above:
  at the sweet-spot counts the rule tolerates zero equivocators, so a single two-faced voter divides two
  honest parties with no in-protocol reconciliation.
- **The only cure costs liveness.** Hardening the counts to survive an equivocator (sum `≥ |voter| + 2`)
  guarantees a reachable state where a full honest turnout still decides neither way — the lift stalls. Safety
  against a liar and progress under honest division are the same `+1` of slack, spent on one or the other.
