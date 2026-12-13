---
name: Local lift, confirm as information (L2b)
slug: local-lift-l2b
status: explored
base: local-lift-l1
evidence: bounded
profile:
  honest-short: "As L1; the confirmation carries no weight in the outcome"
  stays-locked: "a carried unwind runs to the payee even after it has shipped"
  needs-person: "no"
  known-flaw: "the release still wins, so a late unwind can strand a payee that already shipped"
missing-terms:
  - "receive(member) — the tally where a member receives value (inherited from the carried release, L1)"
  - "a confirm fact (payer-signed), carried as information only (it licenses no reassert)"
findings:
  - file: local-lift.md
    section: "13.48963 local lift — L2 (confirmation; L2a vs L2b): the payer's sign-off, safe-to-ship, and the clash priced both ways"
---

# Local lift, confirm as information (L2b)

The mirror of [payer confirmation (L2a)](local-lift-l2a.md). The payer still signs a **confirm**, but here it
is **information only**: when a confirmation meets a timeout release on the same tally, **the release wins**.
There is no re-assertion; the confirmation changes no value. L2a and L2b are studied together as the two ways
to price the one clash — a confirmation meeting a release — so the tradeoff between them can be read off
directly.

## Missing terms

This design is **not yet expressible** in today's rule language:

- **`receive(member)`** — inherited from the [carried release (L1)](local-lift-l1.md) it builds on.
- **A `confirm` fact, carried as information only.** Unlike [L2a](local-lift-l2a.md), the confirm licenses no
  reassert; it is a signed fact the record carries but the ranking ignores.

Listed in [`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix (item 6). The design
is written as the `L2b` block of [`../docs/lift-rules.md`](../docs/lift-rules.md) § Appendix A7 ("confirm is
information only; no reassert licence, L0/L1 rank unchanged").

## The common base

Builds on [carried release (L1)](local-lift-l1.md): the two-party and carried releases unchanged, with a
payer confirmation added that carries no weight in the outcome.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48963 (the L2b arm, priced
against L2a). Evidence strength is **bounded** (time-cut searches plus simulation), stated as the findings
state it.

- **Can an honest party end short?** As [L1](local-lift-l1.md): the confirmation does not change the value,
  so the carried release behaves exactly as it does without it.
- **Most a cheater gains:** no more than walking away (the family-wide ceiling).
- **Evidence left behind:** the confirmation, as attributable information — but it attests nothing the
  outcome depends on.
- **What can stay stuck:** because the release wins, a carried unwind can run to the payee **even after the
  payee has already shipped** — the confirmation gave it no safe-to-ship guarantee.
- **Must be trusted / online:** the payee.

## Known flaws

- **The release still wins.** With the confirmation inert, a late carried unwind reaches the payee even when
  the payee treated the confirmation as a go-ahead and shipped. L2b trades L2a's made-whole guarantee (and
  its overlift exposure) for a confirmation that promises nothing.

## Open questions

- The L2a-vs-L2b choice — confirmation wins (made whole, but a timed overlift) vs release wins (no overlift,
  but no ship guarantee) — is the tradeoff § 13.48963 lays out and leaves to the developer.
