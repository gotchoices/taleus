---
name: Recovery (void-set)
slug: recovery-void-set
status: explored
base: recovery
short-name: tr0:myp9-5xdh
cid: bafyreifi5oxtelkeqdwmn5626pfbinoogqmhbd3cfuila6vcxkt2zexvwe
evidence: bounded
profile:
  honest-short: "As the family where the licence fires; but plain withheld-vote cheats go un-repaired"
  stays-locked: "the same as commit wins, plus every short a never-forming void quorum leaves un-repaired"
  needs-person: "no"
  known-flaw: "the weakest repair: with no deciding void count the licence never fires, so withheld-vote cheats — where no honest void quorum ever forms — stay un-repaired"
missing-terms: []
findings:
  - file: recovery.md
    section: "13.488 recovery — the offender's position decides"
  - file: recovery.md
    section: "Independent audit (2026-12-08)"
  - file: recovery.md
    section: "13.4883 proof strength — what evidence should license a reversal?"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Recovery (void-set)

The [recovery](recovery.md) family's **two-condition** member: the reversal needs a positioned double
voter (the boundary) **plus** a deciding count of void votes (the licence) — and the licence alone, with
no positioned equivocator, reverses nothing. Read [recovery](recovery.md) first for the family's shared
mechanics; this file records only what this variant chooses.

## Expressible

Short name **`tr0:myp9-5xdh`** · CID `bafyreifi5oxtelkeqdwmn5626pfbinoogqmhbd3cfuila6vcxkt2zexvwe`.
Expressible in today's draft language; the typed rule set is
`recoveryVoidSetRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The reversal
licence is the family's shared core conjoined with the decided void:
`and(exists x in voter: and(holds(giver(e), double(x, vote)), seat(giver(e)) > anchor(x)), decided(void))`.

## What this variant trades

**Monotone, and sound-undo-safe at exclusive counts.** Like [equiv-any](recovery-equiv-any.md) the
licence never retracts once it fires, and it blocks the sound-undo at exclusive vote counts by a
closed-form argument — without [equiv-submajority](recovery-equiv-submajority.md)'s strandable wave.

**The cost: the weakest repair.** The licence fires only with both a positioned equivocator **and** a
deciding void count, so the plain withheld-vote cheats — where no honest void quorum ever forms — go
**un-repaired** under it.

## What was measured

From the proof-strength sweep ([`../formal/findings/recovery.md`](../formal/findings/recovery.md)
§ 13.4883). Evidence strength is **bounded**; the un-repaired withheld-vote residue is the sweep's
concrete result for this arm, stated as the findings state it.
