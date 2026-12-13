---
name: Local lift, payer confirmation (L2a)
slug: local-lift-l2a
status: explored
base: local-lift-l1
evidence: bounded
profile:
  honest-short: "As L1, but the payee is made whole wherever the confirmation reaches"
  stays-locked: "a lost confirmation: the payee never ships"
  needs-person: "no"
  known-flaw: "can time a one-unit overlift; a lost confirmation strands the payee's goods"
missing-terms:
  - "receive(member) — the tally where a member receives value (inherited from the carried release, L1)"
  - "a confirm fact (payer-signed) and the confirm→reassert chaining it licenses"
findings:
  - file: local-lift.md
    section: "13.48963 local lift — L2 (confirmation; L2a vs L2b): the payer's sign-off, safe-to-ship, and the clash priced both ways"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Local lift, payer confirmation (L2a)

[Carried release (L1)](local-lift-l1.md) with a **confirmation** from the payer. Once the payer's own give
is committed with no release on it, the payer signs a **confirm**. The payee does not ship its goods until
that confirmation reaches it. If a confirmation meets a timeout release on the same tally, **the confirmation
wins** (L2a): the released tally **re-asserts**, reviving its value. The ranking becomes
confirmation › release › unconfirmed commit.

The point is to make the **payee whole**: wherever the payer's confirmation reaches, a release that would
otherwise have cost the payee its payment is undone.

## Missing terms

This design is **not yet expressible** in today's rule language:

- **`receive(member)`** — inherited from the [carried release (L1)](local-lift-l1.md) it builds on.
- **A `confirm` fact and the confirm→reassert chaining.** The payer signs a `confirm`, and a receiver's
  `reassert` is licensed only by a *seen* confirmation on a ratified, released tally. Expressing that one
  fact can only act when another specific fact is held — the chaining — is the piece this variant adds.

Listed in [`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix (item 6). The design
is written as the `L2a` block of [`../docs/lift-rules.md`](../docs/lift-rules.md) § Appendix A7.

## The common base

Builds on [carried release (L1)](local-lift-l1.md): the two-party and carried releases, plus the payer's
confirmation and the receiver's confirmation-licensed reassert on top.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48963 (the L2a arm) and the
"L2a" row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by
side. Evidence strength is **bounded** (time-cut searches plus simulation), stated as the findings state it.

- **Can an honest party end short?** As [L1](local-lift-l1.md) — but the **payee is made whole** wherever the
  confirmation reaches it (the released tally re-asserts).
- **Most a cheater gains:** no more than walking away; the attack it adds is the ability to **time a one-unit
  overlift** (the H1 capacity cost, measured with the silence study's overlift layer).
- **Evidence left behind:** the confirmation — which attests the payer's own give, **not** that the whole
  route committed.
- **What can stay stuck:** a lost confirmation means the payee never ships its goods.
- **Must be trusted / online:** the payee, and the payer (to confirm).

## Known flaws

- **A lost confirmation strands the payee's goods.** Because the payee waits for the confirmation before
  shipping, a confirmation that never arrives leaves the payee holding goods it will not release.
- **A timed one-unit overlift.** The confirmation-licensed reassert opens the same withhold-then-reveal
  window the [silence](silence.md) design has, letting a party push one unit past its credit limit.

## Open questions

- Whether the confirmation is a safe "ship now" signal in all cases — it attests only the payer's give, not
  the whole route — is the question § 13.48963 frames and does not settle.
