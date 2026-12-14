---
name: Payee + timekeeper referee
slug: payee-timekeeper-referee
status: explored
base: payee-decides
short-name: tr0:w4xk-qfm2
cid: bafyreidgrknmyek2h3ndw72l7zbeua7yt2sfawzanxbt4363uhqtwo56qi
evidence: bounded
profile:
  honest-short: "Only the payee, by design; a referee + payee coalition could take one unit, closed by the fix"
  stays-locked: "less than payee decides: an 'expired' ends a hung lift; a silent referee falls back to payee decides"
  needs-person: "no"
  known-flaw: "a referee + payee coalition's frozen-wave theft (found, since fixed)"
missing-terms: []
findings:
  - file: payee-decides.md
    section: "13.4891 payee decides + referee timekeeper — the referee can end a hanging lift, never decide one"
  - file: payee-decides.md
    section: "13.4892 payee + referee timekeeper — abuse: the referee's worst is priced, and one coalition can steal"
  - file: payee-decides.md
    section: "13.61 payee + timekeeper, order-free form — the frozen-wave theft by construction cannot persist"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Payee + timekeeper referee

[Payee decides](payee-decides.md), with one party added that can **end** a hanging lift but can never
**decide** one. That party is a **referee** everyone accepted when they promised, acting here only as a
**timekeeper**: it watches the clock, nothing else.

- The payee is still the **only** party that votes commit or cancel. A referee never votes.
- **Before the deadline**, once the referee has seen the payee's commit, it may sign a dated **receipt**.
- **After the deadline**, having signed no receipt, it may sign **expired** — the agreed "time is up".
- A commit **with** a receipt stands permanently. A commit **without** one gives way to an expired: the
  whole route unwinds, with the loss landing on the payee (the one party the lift was paying), so every
  other party comes back even.

This fixes payee decides' worst problem — a silent payee that leaves everyone pending forever — because the
referee's **expired** ends a hung lift. If the referee itself goes silent, the design falls back exactly to
payee decides: no receipt and no expired, so nothing the referee would have added happens.

## Expressible

Short name **`tr0:w4xk-qfm2`** · CID `bafyreidgrknmyek2h3ndw72l7zbeua7yt2sfawzanxbt4363uhqtwo56qi`.
Expressible in today's draft language; the typed rule set is
`payeeTimekeeperRefereeRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The terms
this entry used to wait for — `nominator(member)`, `seat(member)`, `anchor(x)` — landed with the
vocabulary encoding, so the double-signature recovery against the referee's nominator is now a rank
rule (a caught receipt-and-expired pair reverses the tallies payer-ward of the nominator's seat). The
fixture encodes the **order-free form** (§ 13.61): the reversal licence keys on `expired` alone, never
testing a receipt's absence — the measured, theft-closing shape. Note the charge-back's *effect* on the
nominator is encoded but was never modelled (see Open questions). The design is written in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Appendix A5.

## The common base

Builds directly on [payee decides](payee-decides.md): the payee is the sole voter and a cheating payee only
hurts itself. This design adds the timekeeper referee and its `receipt` / `expired` facts on top; nothing
below that changes.

## What was measured

From [`../formal/findings/payee-decides.md`](../formal/findings/payee-decides.md) § 13.4891 (the honest
case), § 13.4892 (the abuse case), and § 13.61 (the order-free form), and the "Payee + timekeeper referee"
row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side.
Evidence strength is **bounded** (time-cut searches plus simulation found no failure within their limits);
it is stated here exactly as the findings state it and is not strengthened.

- **Can an honest party end short?** Only the payee, by design — a payee that skipped the receipt and let
  the deadline pass forfeits its own payment, and no other honest party is touched (§ 13.4891,
  `SettledNoHonestShortPR` / `FullUnwindEvenPR`).
- **Most a cheater gains:** with the fix below, no more than walking away from one tally. A byzantine
  referee's examined cases — signing a bogus early expired, a blind double-sign, collusion with the payer,
  total silence — all priced at or below what the honest case already charged (§ 13.4892).
- **Evidence left behind:** the referee's dated receipt or expired; a receipt-and-expired pair is a
  self-proving double signature.
- **What can stay stuck:** less than payee decides. An expired ends a hung lift; a silent referee degrades
  cleanly to payee decides.
- **Must be trusted / online:** the payee and the referee.

## Known flaws

- **The frozen-wave theft (found, since fixed).** A byzantine referee could sign **expired first** —
  starting the unwind — and then, after the first tallies had reversed, sign a **late receipt**. Under the
  first form of the rule the late receipt turned the reversal licence off **forever**, freezing the unwind
  part-way; the lift then committed and an honest party caught at the frozen front was left one unit short,
  for good. This is a genuine theft channel for a **referee + payee coalition** (§ 13.4892, the ordering
  finding — the study's one real theft).
- **How it was closed.** Two ways, both measured. The silence study added a step
  (`FinishFrozenWave`, § 13.48954) that recognises the receipt-and-expired pair as proof of a cheating
  referee and lets honest parties finish the frozen unwind. The **order-free form** (§ 13.61, written as
  Appendix A5) closes it *by construction*: its reversal licence keys on **expired alone**, never testing
  whether a receipt is absent, so a late receipt cannot freeze anything. The still-reachable short state is
  then only a passing transient, not a permanent theft (confirmed without the first fix).

## Open questions

- What the double-signature recovery step does to the referee's **nominator** is the design's open piece.
  The charge-back is now *expressed* (the fixture's first rank rule), but its effect was never modelled —
  § 13.61 confirms the order-free reversal behaves; the nominator charge-back's consequences are unmeasured.
- Whether to adopt the order-free form (closes the theft by construction) or the explicit `FinishFrozenWave`
  patch is a design choice the findings report but do not make.
