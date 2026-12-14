---
name: Two-way unwind
slug: two-way-unwind
status: unexplored
base: partition-unwind
short-name: tr0:jyk5-vj76
cid: bafyreigz5sbiercaqcynwslpyfrispojryv6wsrhpopnvrtep2l2mxoi4y
evidence: argued
profile:
  honest-short: "not modelled"
  stays-locked: "not modelled"
  needs-person: "not modelled"
  known-flaw: "not modelled — the cost to measure is the payer side losing finality at the release"
missing-terms: []
findings:
  - file: partition-unwind.md
    section: "The partition unwind: a release-triggered reversal under the final ranking (13.64)"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
---

# Two-way unwind

**Unexplored — an idea named but never modelled.** [Partition unwind](partition-unwind.md) runs its reversal
wave only toward the payee, which leaves the **4+ mid-route hole**: a relay releases while the payer-side tally
is already committed, so the payer pays for a dead sale. A **two-way unwind** would run the wave toward the
**payer as well**, licensed by a release or reverse fact on the tally one step toward the *payee*
(`present(release(next(e)))` or `present(reverse(next(e)))`), refunding the payer.

**Expressible.** Short name **`tr0:jyk5-vj76`** · CID
`bafyreigz5sbiercaqcynwslpyfrispojryv6wsrhpopnvrtep2l2mxoi4y`. The typed rule set is
`twoWayUnwindRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts) — the payer-ward
mirror (a `present(release/reverse(next(e)))` test) landed with the vocabulary encoding, so the
`reverse(e)` licence simply gains the two `next(e)` disjuncts. A fixture is a *name*, not a profile: the design stays **unexplored** and
the profile above stays "not modelled".

**What studying it would need.** All-or-none at 4–5 parties with the two-way wave; who is short in transit and
whether one own signature cures it; the cost — the payer side would **no longer be final at the release**, so
when *is* it final; the ship signal (the confirmation already fails at 4+); and the attack surface the
payer-ward licence adds. No fixture, no measured profile.

**Where the gap is tracked.** `backlog/feat-tallynet-formal-two-way-unwind.md` — parked because the
[seal](seal-with-release.md) and [escalation ladder](escalation-ladder.md) cover the same hole with less
automatic attack surface. Cross-reference [partition unwind](partition-unwind.md).
