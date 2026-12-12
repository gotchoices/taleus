---
name: Repairable release
slug: repairable-release
status: shortlist
base: leading-mix-final
short-name: tr0:9a42-852b
cid: bafyreieew532wj3gmqrd62erajtsc3jt2wmatn4nav5nk3rgi5fiqjaujm
evidence: bounded
profile:
  honest-short: "No: a commit proof re-asserts a released tally, so nobody is left short"
  stays-locked: "a released tally is never strictly final"
  needs-person: "no"
  known-flaw: "a one-unit overlift on the giver who re-lent the freed credit"
missing-terms: []
findings:
  - file: leading-mix.md
    section: "The leading mix under the repair ranking (13.606) — and final vs repair"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
---

# Repairable release

Candidate **C** of the shortlist. The [leading mix](leading-mix-final.md) with its one rank **flipped**: a
late commit proof now **outranks** an earlier release (the **repair** ranking). The receiver of a tally that
was released, and that later holds the deciding commit proof, signs a **reassert** chit that revives the
original lift chit. So the permanent loss the final ranking leaves — an honest relay short because its commit
arrived after its deadline — is **repaired**: nobody is left short.

The cost is twofold: a released tally is **never strictly final** (a late commit can always revive it), and
the giver who re-lent the credit a release had freed can be pushed **one unit over** its limit when the
original tally reasserts.

Short name **`tr0:9a42-852b`** · CID `bafyreieew532wj3gmqrd62erajtsc3jt2wmatn4nav5nk3rgi5fiqjaujm`.
This is vocabulary 0 (expressible in today's rule language); the typed rule set is `repairableReleaseRuleSet`
in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts), with its CID and short name pinned by
`catalog.test.ts`.

The commit condition the reassert licence depends on is written out **in full** in the rule set (the lift's
own "all promised, the payee voted commit"), rather than referring to a not-yet-existing `commit-proof`
shorthand. That is what lets this design be a vocabulary-0 fixture at all; the shorthand itself is still a
listed gap.

## The common base

Builds on [the leading mix (final release)](leading-mix-final.md): same payee-decides base, same release as
written, same recovery and proof-carrying chits. The only change is the rank — a late commit proof revives a
released tally instead of being overridden by it — plus the `reassert` fact and licence that carry out the
revival.

## What was measured

From [`../formal/findings/leading-mix.md`](../formal/findings/leading-mix.md) § The leading mix under the
repair ranking (13.606) and [`../formal/findings/summary.md`](../formal/findings/summary.md) § Where we stand
(row 2, "Repairable release"). Evidence strength is **bounded** overall — a **complete** search exists for
the 3-party honest repair carrier (45,082,221 distinct states, depth 35); every byzantine, 4-party, 5-party
and ring result is a time-cut search plus simulation. Stated as the findings state it, and not strengthened.

- **Can an honest party end short?** **No permanently** — the released-then-committed tally revives with no
  cheat and no crash, and at every quiet ending everyone is even (`MixHealedEvenA`, complete at 3 honest).
  The repair **converts a permanent loss into an in-flight window**: at a rest a victim can still be short
  while its fixing proof is one delivery away, but it is then one step from fixing itself (unlike the final
  ranking, where the same short is for good).
- **Most a cheater gains:** no more than walking away; a cheating payee is unwound, same as the final
  ranking.
- **Evidence left behind:** releases and reasserts are attributable; the payee's double vote is self-proving.
- **What can stay stuck:** a released tally is never strictly final — a late commit can always revive it.
- **Must be trusted / online:** the payee, plus timely behaviour. The one party the repair cannot help is a
  **crashed receiver that cannot sign its own reassert** (a C4 outage loss remains).

## Known flaws

- **A one-unit overlift on the giver who re-lent.** When a release frees a giver's reserved credit, that
  giver may re-lend it on another lift; if the original tally then reasserts, two valid commitments sit where
  one unit of room was promised, pushing the honest giver one unit past its limit (§ 13.606, the H1 overlift;
  the ceiling is bounded at one unit). The bearer is the honest giver of the reasserted tally.
- **A released tally is never strictly final.** The flip that closes the permanent loss also means an honest
  party can never treat a released tally as finished — a late commit can always revive it, so transient
  rest-shortness appears everywhere, duty-compliant schedules included (§ 13.606).

## Open questions

- **The payee's self-release bar — kept, and worth a second look.** This fixture keeps the leading
  candidate's rule that the **payee may not release its own tally** (`release(e)` requires the tally's
  position to be past the payee). The findings model, run *without* that bar, surfaced a timely-schedule
  surprise: a payee with no gives can release its own receive early, then vote commit and reassert it, so the
  final-vs-repair choice is **not** invisible even under kept duties (§ 13.606, the `NoReassertL` violation).
  § 13.6335 notes that barring the payee's self-release — as this fixture does — **closes** that
  self-reassert window. Keeping the bar is therefore the deliberate choice here. Dropping it is a valid
  alternative the developer owns; it would change the rule set's content hash (a documented rename). This
  entry **confirms** the bar and reports the tradeoff rather than resolving it.
- **Final vs repair** overall — the permanent loss (final) vs the never-final-plus-overlift cost (repair) —
  is the shortlist decision these two entries are measured to inform (`../docs/lift-rules.md` § Open).
