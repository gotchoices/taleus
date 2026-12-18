---
name: Payee decides
slug: payee-decides
status: shortlist
short-name: tr0:crvd-cn8y
cid: bafyreidscrm4fydkkdkcm54viqqupjt2gx2taallo3p5mgoiwrtdnvsvdy
evidence: bounded
profile:
  honest-short: "No; a cheating payee forfeits its own payment"
  stays-locked: "everything, if the payee goes silent"
  needs-person: "no step in the protocol; a silent payee leaves only an off-protocol remedy (a court)"
  known-flaw: "a silent payee stalls everyone"
missing-terms: []
findings:
  - file: payee-decides.md
    section: "13.489 payee decides — the payee is the only voter"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Payee decides

The payee — the party being paid — is the lift's **only** voter. Once every participant has promised,
the payee's single signature settles the whole loop: commit or cancel, and nothing else does. No other
node votes, and **no clock cancels the lift** — the payee may still commit even after the agreed
expiry, because the payee is the one party that wants the payment.

Short name **`tr0:crvd-cn8y`** · CID `bafyreidscrm4fydkkdkcm54viqqupjt2gx2taallo3p5mgoiwrtdnvsvdy`.
Expressible in today's draft language; the typed rule set is
`payeeDecidesRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts).

## The common base

This is the **base design the single-decider family builds on**, so it names no base of its own.
Everything else in the shortlist — the local lifts, repairable release — adds a way for a lift that
has gone quiet to end (a release, a reassert, a human override) on top of "the payee decides".

The rule set here is the deciders **plus the recovery unwind** — the tally-level `reverse` a giver may
sign when it holds proof the payee double-signed (both commit and cancel), which outranks the commit.
That is the design as measured: the findings' `PayeeEquiv` configuration (the equivocating payee who
forfeits its own payment, "What was measured" below) runs *through* this unwind, so a fixture without
it would carry a profile it never earned. What this rule set still does **not** add: no timekeeper, no
clock, no release — a silent payee stalls everyone, exactly as the known flaw states.

## What was measured

From [`../formal/findings/payee-decides.md`](../formal/findings/payee-decides.md) § 13.489 and the
"Payee decides" row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate
designs side by side. Evidence strength is **bounded** — searches found no failure within their
limits (plus simulation), not a proof. It is stated here exactly as the findings state it; it is not
strengthened.

- **Can an honest party end short?** No; a cheating payee forfeits its own payment. If the payee
  equivocates (signs both commit and cancel), the recovery unwind runs the whole route and the
  cheating payee ends at zero — there is no third party to absorb the loss, because the sole decider
  that cheats pays itself.
- **Most a cheater gains:** nothing beyond timing.
- **Evidence left behind:** the commit block only. A hung lift leaves no evidence at all.
- **What can stay stuck:** everything, if the payee goes silent.
- **Must be trusted / online:** the payee, online.

## Known flaws

- **A silent payee stalls everyone.** With no clock to cancel the lift and the payee the only voter,
  a payee that goes quiet leaves every participant pending forever, with no in-protocol way out
  (findings: the `PayeeSilent` configuration and its `LivePayeeSilent` liveness witness). This is the
  single-decider trade-off: there is no voter split to cause, but the one decider's silence stops
  everything.
- **No evidence of death.** Because only the payee's signed cancel proves the lift is dead, a party
  cannot conclude a timed-out lift is finished and safely pay another way — a withheld commit could
  still surface (the finding tagged **C9**). The payee holds both the only commit pen and the only
  cancel pen.

## Open questions

- Whether and when a party may **permanently** release capacity reserved for a silently-stuck lift is
  out of scope here; it is the silence-recovery study's subject, which builds directly on this
  configuration.
- The at-will honest cancel (a payee that cancels a healthy lift) is argued from the classifier's
  determinism rather than run; the findings record the minimal model that would exercise it directly.
