---
name: Local lift, carried release (L1)
slug: local-lift-l1
status: explored
base: local-lift-l0
short-name: tr0:391b-6sgw
cid: bafyreigof4gkffbtnqyipcgfn6q2kgwflqmt6db3cq2gsb4w4inefm3gdq
evidence: bounded
profile:
  honest-short: "Only the payee (its payment), or a party behind a dark one (bounded)"
  stays-locked: "a loss parked behind a dark party"
  needs-person: "no"
  known-flaw: "a false release can run the loss all the way to the payee"
missing-terms: []
findings:
  - file: local-lift.md
    section: "13.48962 local lift — L1 (carried release): containment repaired, the loss runs to the payee or parks on the dark"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Local lift, carried release (L1)

[Free release (L0)](local-lift-l0.md) with the release allowed to **carry**. Once a party has seen a release
on the tally where it is the **receiver** — its own receipt is gone — it may sign a release on the tally
where it is the **giver**, on its own, with no second signature, and pass the release token on toward the
payer. So the release walks down the route to the **payee**, which has no give-tally and so absorbs the loss.

This is the repair for what [free release (L0)](local-lift-l0.md) left broken: it restores containment at the
value layer, at the cost of concentrating the loss on the payee (or on a dark party), rather than stranding a
remote one.

## Expressible

Short name **`tr0:391b-6sgw`** · CID `bafyreigof4gkffbtnqyipcgfn6q2kgwflqmt6db3cq2gsb4w4inefm3gdq`.
Expressible in today's draft language; the typed rule set is
`localLiftL1RuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The term this entry
used to wait for — **`receive(member)`**, the tally where a member receives value — landed with the
vocabulary encoding: the carry is a second `release(e)` licence, giver-signed, requiring the giver to
hold a release on `receive(giver(e))`. The design is the `L1` block of
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Appendix A7.

## The common base

Builds on [free release (L0)](local-lift-l0.md): the two-party release, plus the giver's unilateral carried
release on top. The receiver's two-party release of L0 still exists; L1 adds the giver-only carry.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48962 and the "Local lift,
carried release (L1)" row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate
designs side by side. Evidence strength is **bounded** (time-cut searches plus simulation), stated as the
findings state it.

- **Can an honest party end short?** Only the **payee** (it forfeits its payment, exactly −1 of intention),
  or a party stranded **behind a dark one**. Containment (**C4/C5**) is restored where L0's two-party release
  broke it (`CarriedContainmentL`).
- **Most a cheater gains:** no more than walking away; a **false release** can run the loss down to the
  payee.
- **Evidence left behind:** releases are signed and attributable; a refusal looks like an outage (C9).
- **What can stay stuck:** a loss parked behind a dark party; the matching +1 windfall rests wherever the
  first release was seeded, pinned by no invariant.
- **Must be trusted / online:** the payee.

## Known flaws

- **A false release runs the loss to the payee.** Because the carry is unilateral (giver-only), a party that
  releases without cause can push the resulting one-unit loss all the way down the route to the payee, which
  has no give-tally to pass it further.
- **A loss can park behind a dark party.** If a party on the route is dark, the loss (and its matching
  windfall) can come to rest behind it rather than reaching the payee.

## Open questions

- Where the +1 windfall settles is not pinned by any invariant (§ 13.48962, finding 4); whether that matters
  in practice is open.
- Whether to add the payer's confirmation on top ([L2a](local-lift-l2a.md) / [L2b](local-lift-l2b.md)) to
  make the payee whole.
