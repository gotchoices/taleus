---
name: Leading mix (final release)
slug: leading-mix-final
status: explored
base: release-as-written
short-name: tr0:49f5-3p9s
cid: bafyreiady6yqgcbgq5gojrjd7gytgkyxm3cfizuaqrtwefqqr4rf4uozhe
evidence: bounded
profile:
  honest-short: "No under the duties and a delivery bound (complete at 3 honest, bounded otherwise); a late commit shorts a released relay, for good"
  stays-locked: "a silent payee stalls everyone; a dark relay strands parties toward the payer beyond it"
  needs-person: "no"
  known-flaw: "a commit later than a relay's deadline shorts that relay permanently under the final ranking"
missing-terms: []
findings:
  - file: leading-mix.md
    section: "The leading mix: payee decides, release as written, recovery — under the final ranking"
  - file: leading-mix.md
    section: "Detailed records"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Leading mix (final release)

The leading settlement candidate, armed as one piece under the **final** ranking. It combines:

- the payee is the **sole voter** (as [payee decides](payee-decides.md));
- the [release as written](release-as-written.md) fallback (seek toward the payee, sign at a per-tally
  deadline);
- a party whose own give is committed **answers with the commit**, never by releasing its receive;
- **recovery** from a proven double signature (a cheating payee is unwound);
- every chit **carries its proof**, so a holder can check the outcome itself.

"**Final** ranking" means a release, once signed, **stands permanently** — a commit proof arriving later can
never outrank it. (The alternative, where a late commit revives a released tally, is
[repairable release](repairable-release.md).)

Short name **`tr0:49f5-3p9s`** · CID `bafyreiady6yqgcbgq5gojrjd7gytgkyxm3cfizuaqrtwefqqr4rf4uozhe`.
This is vocabulary 0 (expressible in today's rule language); the typed rule set is the shipped
`leadingCandidateRuleSet`, re-exported as `leading-mix-final` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). Its CID and short name are pinned by
`encode.test.ts` / `short-name.test.ts`.

## The common base

Builds on [release as written](release-as-written.md) — itself the [local-lift](local-lift.md) family's
seek-then-sign release over [payee decides](payee-decides.md) — and adds recovery, the committed-give answer
rule, and proof-carrying chits. [Repairable release](repairable-release.md) is this same mix with the one
rank flipped.

## What was measured

From [`../formal/findings/leading-mix.md`](../formal/findings/leading-mix.md) (the final-ranking study and
its Detailed records) and [`../formal/findings/summary.md`](../formal/findings/summary.md) § Where we stand
(row 1, "Final release") and § The candidate designs side by side (the "Leading mix" row). Evidence strength
is **bounded** overall — a **complete** search exists only for the 3-party honest carrier; every byzantine,
4-party and 5-party result is a time-cut search plus simulation. Stated as the findings state it, and not
strengthened.

- **Can an honest party end short?** **No** under the kept duties and a delivery bound — complete at 3 honest
  parties, bounded otherwise. **But** a commit that arrives later than a relay's deadline shorts that relay:
  the relay has already released its receive, so under the final ranking the late commit can never outrank
  the release. **No party cheated and none crashed — one message was slower than one signature** — and the
  relay is short one unit, **for good** (the study's headline, an 11-state trace at 3 parties, 15 at 4).
- **Most a cheater gains:** no more than walking away from one tally, taken from its direct partner; a
  cheating payee that double-signs is **unwound** and ends even (`RecoveredEvenA`).
- **Evidence left behind:** releases are attributable; a cheating payee's double vote is self-proving proof
  (though it may assemble only once gossip delivers both faces).
- **What can stay stuck:** a silent payee stalls everyone (the single-decider trade-off); a dark relay
  strands the parties toward the payer beyond it.
- **Must be trusted / online:** the payee, plus timely behaviour by everyone.

## Known flaws

- **A late commit shorts a released relay, permanently.** This is the price of the final ranking. A relay
  whose receive-tally released at its deadline cannot be revived when the commit proof finally arrives, so an
  honest relay can lose one unit **with no one to blame** — the loss has no in-protocol cure, and the short
  relay is the party left without recourse (§ Where we stand, row 1). [Repairable release](repairable-release.md)
  flips exactly this rank to close the loss, at a different cost.
- **A silent payee stalls everyone.** Inherited from the single-decider base: with the payee the only voter,
  its silence leaves everyone pending.

## Open questions

- **Final vs repair** — whether a released tally should stand permanently (here) or be revivable by a late
  commit ([repairable release](repairable-release.md)) — is the live decision the findings quantify both ways
  and leave to the developer (`../docs/lift-rules.md` § Open).
- The general no-short result beyond 3 honest parties is bounded, not complete; the byzantine 3-party
  complete search was measured intractable on the study's hardware.
