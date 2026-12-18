---
name: ChipNet (today)
slug: chipnet-today
status: explored
short-name: tr0:w7et-9vmm
cid: bafyreidsqeb57kdj2r5i7f2laon5k6gmnemnyp4sbdvbz3oozlq53jhosq
evidence: bounded
profile:
  honest-short: "Yes, for good: one double-promising participant, one lying referee, or honest referees split by an even voter count (counterexamples)"
  stays-locked: "a silent participant or referee locks everyone"
  needs-person: "no"
  known-flaw: "one lying voter splits two honest parties for good, and an even voter count lets honest voters split with nobody lying"
missing-terms: []
findings:
  - file: summary.md
    section: "ChipNet: what the model found in its settlement rule"
  - file: refusal-rule.md
    section: "SettlementRefusalSplit — the refusal split under the current rule: Atomicity VIOLATED"
  - file: refusal-rule.md
    section: "CurrentHonestRefuse — current rule + honest refusal: VoidSafety VIOLATED (and Atomicity still)"
  - file: summary.md
    section: "The candidate designs side by side"
---

# ChipNet (today)

**The rule that ships today.** A set of named **voters** decides the lift: **any refusal voids it**, and
otherwise a **majority** of commit votes settles it (void outranks commit when both are supported). This is
the *order-free* form of ChipNet's rule — the only form the rule language can write. ChipNet's code also keeps
**the first outcome it settles** ("first to settle stands", a `setIsReleased` lock), and that depends on the
order signatures arrive in, which the language excludes by design
([`../docs/lift-rules.md`](../docs/lift-rules.md) § A9). The order-dependence the language cannot express is
exactly what the model found splits the rule.

Short name **`tr0:w7et-9vmm`** · CID `bafyreidsqeb57kdj2r5i7f2laon5k6gmnemnyp4sbdvbz3oozlq53jhosq`. This is
expressible in today's draft language; the typed rule set is `chipnetRuleSet`, re-exported into
the catalog registry as `chipnet-today`, in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). It encodes
and keeps its CID but is deliberately **not well formed**: it counts both vote faces against `ceil(|voter| / 2)`
with no tolerance constraint, which the language's quorum-safe counts rule
([`../docs/rule-language.md`](../docs/rule-language.md) § 4, rule 21) rejects — so a node refuses to take part
in a lift under it.

## Why it is parked

**Explored, ruled out by shown weakness.** ChipNet's rule is a **multi-voter** design, and the model's one
cross-cutting finding is that *every* multi-voter rule can be split by one lying voter unless its vote counts
are hardened — and hardening brings stalls. The [corrected majority](corrected-majority.md) entry states that
headline once and carries the fix the model found for the two bugs below (treat a refusal as grounds to *vote*
void, and settle only on a vote count). This entry records the shipped rule's measured weaknesses.

## What was measured

From [`../formal/findings/summary.md`](../formal/findings/summary.md) § ChipNet (written for ChipNet's
author) and § The candidate designs side by side, with the splits detailed in
[`../formal/findings/refusal-rule.md`](../formal/findings/refusal-rule.md). Evidence strength is **bounded** —
each failure is a concrete counterexample trace, found within a bounded search (not a proof that these are the
only failures). Stated here exactly as the findings state it.

- **Can an honest party end short?** **Yes, for good** — three ways, each a found counterexample:
  - **One double-promising participant** splits two honest parties. On a ring A–B–C, a participant signs a
    promise toward one neighbour and a refusal toward the other; one side counts a commit majority and
    settles committed, the other reads the refusal and voids. The two disagree on their shared tally
    permanently (`SettlementRefusalSplit`, counterexample at depth 14 — the "any refusal voids" clause reads a
    refusal that never had a void-vote count behind it).
  - **One lying referee** splits, and the split is **not confined to the liar's neighbours** — a party with no
    tally to the liar can end on the wrong side.
  - **An even voter count** lets **honest** referees split with **nobody lying**: `ceil(total/2)` is not a
    strict majority at even counts, so one referee signing just before the deadline and one just after give
    opposite votes, and a node holding only the commit vote settles committed while a node holding the void
    vote rolls back.
- **Most a cheater gains:** a split, for free.
- **Evidence left behind:** the conflicting signature is **logged locally and never forwarded** — a node that
  receives it logs the record as invalid and keeps its own result, so the partners who would need the evidence
  to see what happened never get it.
- **What can stay stuck:** a silent participant or referee locks everyone — votes may be cast only once every
  participant has promised, and nothing casts a vote when time runs out.
- **Must be trusted / online:** a referee majority.

## Known flaws

- **A single lie splits honest parties permanently.** Both the double-promise split and the lying-referee
  split leave two honest parties holding opposite answers for the same tally, with no in-protocol way to
  reconcile — every lock is final on sight.
- **An even voter count splits with no malice at all.** The threshold `ceil(total/2)` is a strict majority
  only at odd counts; at even counts a single deadline-straddling split among honest voters decides both ways.
  (TallyNet's port has since fixed the even-count threshold and added timeout votes; the rule as ChipNet ships
  it is what this entry records.)
- **The repair the design assumes never arrives.** ChipNet's docs say a lie "will be discovered during
  Consensus" and healed by correcting lifts — but the conflicting vote is logged invalid and dropped, never
  merged or forwarded, so it does not reach the parties who would act on it.

## Open questions

- **The fix lives next door.** Treating a refusal as *grounds for voters to vote void* and settling only on a
  vote count removes the double-promise split (complete search, no split); see
  [corrected majority](corrected-majority.md). It does not remove the deeper multi-voter weakness — one
  *vote-equivocating* voter still splits a strict majority — which is the whole family's headline.
- **Arrival-order rules are out of scope of the language.** "First to settle stands" is not something the rule
  language can express, so this catalog cannot carry a fixture for ChipNet's exact shipped behaviour — only
  its order-free cousin ([`../docs/lift-rules.md`](../docs/lift-rules.md) § A9).
