---
name: Silence
slug: silence
status: explored
evidence: bounded
profile:
  honest-short: "One silence heals; two silences can short the honest party between them, for good"
  stays-locked: "a timed-out lift is never known to be finished"
  needs-person: "no"
  known-flaw: "two silences short the party between them permanently; credit can overlift by one unit unless capped"
missing-terms:
  - "either(e) — either partner of a tally (today's language names only the giver or the receiver)"
  - "a per-party overlift cap (gap 3): cross-tally/cross-lift credit state a lift rule set can only declare, e.g. requires: [capacity.cap]"
findings:
  - file: silence.md
    section: "13.48951 silence — timeout-and-recover: convergence and progress"
  - file: silence.md
    section: "13.48952 silence — containment & bearing: who is short, false timeouts, what is never certain"
  - file: silence.md
    section: "13.48953 silence — overlift: withhold-then-reveal, the per-party cap, the re-assertion cut-off"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Silence

A rule for freeing credit that a stalled lift has tied up. When a party in the middle of a lift stops
answering, every party on the payer's side is left holding **pending** promises that reserve their credit
with no way to release it. Under this design, past its own deadline a party may attach a **timeout** chit to
a pending tally where it is giving value — its reserved credit is freed. If the party reappears later and the
real commit arrives, a **reassert** chit re-takes the value: the commit outranks the timeout, so a late
commit always un-does a premature timeout.

A timeout is signed by the **giver alone**, so it is only ever provisional — the agreed commit overrides it.
That is deliberate: a unilateral timeout must never be able to cancel a lift the others still intend.

## Missing terms

This design is **not yet expressible** in today's rule language. Its two gaps:

- **`either(e)`** — the reassert may be signed by **either** partner of the tally, but the language can
  currently name only the `giver` or the `receiver` of a tally, not "either one".
- **A per-party overlift cap (gap 3).** The one-unit overlift below is bounded by a party's credit limit,
  which is **state that spans tallies and lifts** — it lives in the tally's trading variables and the node's
  policy, not in any single lift's rule set. A rule set can only **declare** that it relies on such a cap
  (for example `requires: [capacity.cap]`); it cannot enforce one itself.

Both are listed in [`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix (item 6 for
`either(e)`, item 3 for the cap). The design is written in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Appendix A6.

## The common base

This is a **single-decider-family** rule: the lift's commit is still decided by one voter (the payee), and
this design layers the giver's timeout and the reassert on top of that decision. It is studied on its own
rather than as a variant of one base design, so it names none.

## What was measured

From [`../formal/findings/silence.md`](../formal/findings/silence.md) § 13.48951 (convergence and progress),
§ 13.48952 (who ends short), and § 13.48953 (overlift), and the "Silence" row of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side.
Evidence strength is **bounded** — concrete witnesses from time-cut searches plus simulation, with the
general healing result **argued** rather than exhaustively searched. Stated here as the findings state it.

- **Can an honest party end short?** With **one** silence, the silence's partner can be one unit short only
  **until it heals** — healing is witnessed, and argued to hold in general (§ 13.48952). With **two**
  silences and an honest party strictly between them, that party can lose message connectivity and be one
  unit short **for good** (a witness). A single break does **not** cause a permanent loss; a permanent loss
  needs two.
- **Most a cheater gains:** not measured beyond the overlift below. No value is stolen — every reassert is
  backed by a real commit.
- **Evidence left behind:** a timeout proves nothing (it is indistinguishable from an outage); only a signed
  cancel ever proves a lift is dead.
- **What can stay stuck:** a timed-out lift is never *known* to be finished — a withheld commit could still
  surface and reassert it.
- **Must be trusted / online:** the voters. Credit can be over-lent by one unit (below) unless a cap bounds
  it.

## Known flaws

- **Two silences short the party between them, permanently.** A single silence heals, but two silences on
  either side of one honest party can leave that party one unit short with no evidence that could ever fix it
  (§ 13.48952, the `SilenceTwoCuts` witness). This overturned the study's own starting expectation that a
  single break would cost a permanent unit.
- **Withhold-then-reveal overlift (capped at one unit).** Because a late commit always reasserts, a party
  can **hang** a lift by withholding the commit past the payer side's deadline; the payer-side giver times
  out, frees the credit, re-lends it on another lift that commits — and then the withheld commit is revealed
  and the first lift reasserts. Two valid commitments now sit where one unit of room was promised, pushing
  the honest giver **one unit past its credit limit** (§ 13.48953). Nothing is stolen at the value layer;
  the harm is the overlift, and it is **capped at one unit** by the re-assertion cut-off. The withholder
  needs no cheating action — a late message is enough.

## Open questions

- The per-party overlift cap is the design's missing piece (above): where exactly it lives (tally trading
  variable vs node policy) and how a rule set declares it. Until that exists, the one-unit overlift is
  unbounded only in the sense that the rule set cannot itself promise the bound.
- The general one-silence healing result is argued, not exhaustively searched; the findings record the
  witnesses that back the argument.
