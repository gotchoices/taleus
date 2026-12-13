---
name: Partition unwind
slug: partition-unwind
status: explored
base: release-as-written
evidence: simulation
profile:
  honest-short: "At 3 parties no — a failed sale, every giver made whole (complete); at 4+ the payer pays for a failed sale, paid −1 while its neighbour keeps +1"
  stays-locked: "until the reversal wave finishes; a lost confirmation strands the payee's goods"
  needs-person: "the 4+ failed sale (out-of-band refund); the 4+ ship loss; a lost confirmation"
  known-flaw: "at 4+ a mid-route release leaves the payer paying for a dead sale, and the payer's confirmation is not a safe ship signal"
missing-terms:
  - "A neighbour's tally state — state(prev(e)), reading whether the tally one step toward the payer is released or reversed"
  - "A confirm fact — the payer's information-only ship signal, whose licence reads the payer's own give state"
findings:
  - file: partition-unwind.md
    section: "The partition unwind: a release-triggered reversal under the final ranking (13.64)"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Partition unwind

[Release as written](release-as-written.md) with **one rule added**: when the tally one step toward the payer is
released or already reversed, this tally may be reversed too. The effect is a **reversal wave** that unwinds a
half-done payment back toward the payee, making each reversed tally's giver whole. The intent: a late message
costs a **failed sale**, never a lost unit. The payee **ships on the payer's `confirm`** — a signed fact that
the payer's own give committed cleanly — which the payee's app reads before releasing goods (a **node policy**,
not a rank rule).

## Expressibility

A design the draft language **cannot yet express** — it needs language terms that do not exist yet, so it shows **no short name or CID**
(the "—" in the index) and is not a pinned fixture. The terms, reported in
[`../formal/findings/partition-unwind.md`](../formal/findings/partition-unwind.md) § Missing vocabulary and
gathered in [`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix, item 6:

- **A neighbour's tally state** — `state(prev(e))`, reading whether the tally one step toward the payer is
  released or reversed; a tally-state term over the shared record (the base `prev(e)` is already listed).
- **A `confirm` fact** — the payer's information-only ship signal, whose licence reads the payer's own give
  state (`state(give(payer)) = committed`, and no release on it).

## The common base

Builds on [release as written](release-as-written.md) under the final ranking: the same payee-decides base and
the same per-tally-deadline release, plus the one release-triggered reversal disjunct and the payer's
information-only confirmation. The payer's own give has no predecessor toward the payer, so **a payer-side
release stays final** and the wave only ever runs payee-ward.

## What was measured

From [`../formal/findings/partition-unwind.md`](../formal/findings/partition-unwind.md) § 13.64 (the whole
study) and the "Partition unwind" rows of [`../formal/findings/summary.md`](../formal/findings/summary.md)
§ Where we stand (row 3) and § The candidate designs side by side. Evidence strength is **mixed, stated as the
findings state it**: the two 3-party mains are **complete** searches; every 4-party result is time-cut BFS plus
simulation, and the **two ruling-out weaknesses below were found by simulation** (they sit deeper than the
bounded search reached). Not strengthened.

- **Can an honest party end short?** **At 3 parties, no** (complete): the unwind reclassifies the leading mix's
  permanent late-message short into a self-fixable transient — the victim is the giver of the triggered tally and
  one own signature cures it, all-or-none, byzantine carrier included. **At 4+ parties, yes in one shape** (see
  known flaws).
- **Most a cheater gains:** no more than walking away — but a **spiteful mid-route release** burns the payer's
  unit at no cost to the releaser (below).
- **Evidence left behind:** releases and reversals are signed and attributable; the mid-route release that burns
  the payer is fully attributable and fully legal — which is the point to weigh.
- **What can stay stuck:** until the reversal wave finishes; and if the payer signs the confirmation then crashes
  before sending it, the payee's goods wait on the payer's return (locked, not short).
- **Must be trusted / online:** the payee, plus the payer to confirm.

## Known flaws

This design is **ruled out** by two shown weaknesses at four-or-more parties — each stated with its run, or the
catalog would misrepresent its standing.

- **The 4+ mid-route hole (HEADLINE 1).** At ≥ 4 parties a relay can release its receive at its deadline while
  the payer-side tally is **already committed-clean**; the wave then runs only payee-ward of the break and cannot
  reach the committed tally. Result at rest: the **payer has paid (−1) for a failed sale and its neighbour keeps
  the unit (+1)** (`ProbeValueAllNoneA` violated, simulation, trace depth 27; held complete at 3 parties). The
  payer meant to pay, so containment still holds — but the sale is dead and the payer financed it.
- **The confirmation is not a safe ship signal at 4+ (HEADLINE 2).** The payer's `confirm` attests only the
  **payer's own** give. At 3 parties that is the payee's entire payer side, so the confirmation is effectively a
  global proof (complete). At ≥ 4 parties the payee's payer side contains tallies the confirmation never looked
  at, so it can arrive **before** finality: the payee ships on the delivered confirmation and its receive is
  reversed anyway (`ProbeNoShipReversalL` violated, simulation, trace depth 36).

## Open questions

- **The 4+ hole's candidate cure — a wave toward the payer too.** A reversal wave that also runs payer-ward would
  refund the payer, at the cost of the payer side no longer being final at the release. Not modelled; tracked in
  `backlog/feat-tallynet-formal-two-way-unwind.md` (see [two-way unwind](two-way-unwind.md)).
- **A safer ship signal.** Whether any signal short of the [seal](seal-with-release.md) suffices at 4+ is open;
  the findings note the seal covers the same hole with less automatic attack surface, which is why this automatic
  unwind is parked.
