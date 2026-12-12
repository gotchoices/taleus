---
name: Local lift
slug: local-lift
status: explored
base: payee-decides
evidence: bounded
profile:
  honest-short: "the payee (its payment), or a party behind a dark one; free release (L0) can short a remote party"
  stays-locked: "a loss can park behind a dark party until the outcome arrives"
  needs-person: "no"
  known-flaw: "free release (L0) breaks containment; seeking the release first, or timely schedules, restore it"
missing-terms: []
findings:
  - file: local-lift.md
    section: "13.4896 local lift — the side-by-side"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Local lift

A **family** of designs, not one rule set: can a lift be settled entirely from **local realities** — what
each party decides for itself and what it can do with its **direct** partners — with no third-party voters at
all? Like [payee decides](payee-decides.md), the payee is the only party that signs the outcome. What this
family adds is a **two-party release**: past the deadline, the giver of a still-pending tally may ask its
receiver to sign a **release** chit, after which that tally moves no value, and a commit arriving *later*
does **not** revive it (**release outranks a late commit**). Freeing the stuck credit is the whole point.

This page is the family's overview. Each way of handling the release is a separate entry, because each one
changes the rules:

- **[Free release (L0)](local-lift-l0.md)** — the base: the receiver signs a release once the deadline has
  passed. Vocabulary 0 (expressible today); fixture-backed.
- **[Seek-first release (L0+SF)](local-lift-l0-seek-first.md)** — L0, but the receiver first seeks the same
  release toward the payee before signing. Vocabulary 0; fixture-backed.
- **[Carried release (L1)](local-lift-l1.md)** — once a party has seen a release on the tally where it
  receives, it may release the tally where it gives, passing the loss down the route to the payee.
- **[Payer confirmation (L2a)](local-lift-l2a.md)** — L1, plus the payer signs a confirmation that **wins**
  over a release, so the payee is made whole wherever the confirmation reaches.
- **[Confirm as information (L2b)](local-lift-l2b.md)** — the payer's confirmation carries no weight in the
  outcome; the release still stands.

A separate refinement, **[release as written](release-as-written.md)**, seeks the release toward the payee
first and signs at a per-tally deadline that grows toward the payer; it is the body of the
[leading mix](leading-mix-final.md) discussion and is listed on its own.

## The common base

Builds on [payee decides](payee-decides.md): one voter (the payee), and a cheating payee only hurts itself.
The family adds the `release` fact and the two-party release licence on top. The base variant (L0) needs no
new language terms and is pinned as a fixture; the carried and confirmation variants (L1, L2a, L2b) are
vocabulary 1 — see their entries.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.4896 (the cross-variant
side-by-side) and the local-lift rows of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side. Each
variant's own measured profile is on its own entry; evidence across the family is **bounded** (time-cut
searches plus simulation), stated as the findings state it. The family-wide results:

- **Nobody beats walking away.** Across ten modelled attacks, no cheat or coalition netted more than one
  unit — exactly one direct-partner default, which simply abandoning a committed give already yields
  (§ 13.48964, `UnitRangeA` / `CoalitionCeilingA`).
- **A silence looks like an outage.** A party that refuses leaves the same record as a party that has gone
  dark; nothing tells them apart (the recurring **C9** finding).

## Known flaws

- **Free release (L0) breaks containment.** Signing a release without first seeking it toward the payee can
  short a party two seats away from a silence, **even when everyone is honest**. The seek-first tightening
  (L0+SF) and timely delivery schedules restore containment. This is recorded on the
  [free-release (L0)](local-lift-l0.md) entry, where it is the known flaw.
- Each variant has its own residual cost — a loss parked behind a dark party, a lost confirmation, a
  one-unit overlift — recorded on its own entry.

## Open questions

- Which variant to pursue is a design choice the findings quantify but do not make.
- The carried and confirmation variants need language terms that do not exist yet (`receive(member)`, and a
  confirm/reassert chaining); whether to build those terms is open. See the individual entries.
