---
name: Recovery (equiv-submajority)
slug: recovery-equiv-submajority
status: explored
base: recovery
short-name: tr0:r0ww-dy9m
cid: bafyreifi5eathvthq3uo4d3jf4r3h34e6u6a5cm2eb5xd4wjjladtrxzgq
evidence: bounded
profile:
  honest-short: "Blocks the sound-undo exactly (closed-form), but a stranded half-run unwind can leave reversals half-applied"
  stays-locked: "a half-run unwind — some tallies reversed, others not, nobody holding the licence — a stall shape the other variants do not have"
  needs-person: "no"
  known-flaw: "view-local and non-monotone: a late honest commit vote can retract everyone's licence mid-wave and strand the unwind (the audit's pivotal4 failure is this shape)"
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

# Recovery (equiv-submajority)

The [recovery](recovery.md) family's **pivotal-proof** member: the double vote licenses a reversal only if
it was **pivotal in the attacher's own view** — removing it would undo the holder's commit count. Read
[recovery](recovery.md) first for the family's shared mechanics; this file records only what this variant
chooses.

## Expressible

Short name **`tr0:r0ww-dy9m`** · CID `bafyreifi5eathvthq3uo4d3jf4r3h34e6u6a5cm2eb5xd4wjjladtrxzgq`.
Expressible in today's draft language; the typed rule set is
`recoveryEquivSubmajorityRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The
reversal licence is the family's shared core plus one conjunct: `pivotal(x)`. **That conjunct is the
catalog's least-grounded encoding** — "decisive in the attacher's own view" has no grounded spelling in
today's vocabulary, so it is carried as an opaque, documented operation; a validator can check the rest
of the licence but must take `pivotal` as a declared, implementation-defined predicate.

## What this variant trades

**Blocks the sound-undo exactly.** A view that holds an honest-only commit quorum carries no licence, by
a closed-form argument — the hazard [equiv-any](recovery-equiv-any.md) pays for its maximal repair cannot
arise here.

**The cost: a strandable wave.** The licence is **view-local and non-monotone**: a late honest commit
vote can retract everyone's licence mid-wave and **strand a half-run unwind** — some tallies reversed,
others not, nobody holding the proof — a new stall shape recovery otherwise does not have. The
independent audit's `pivotal4` failure is the same shape: a party acting only on a vote decisive *in its
own view* can end stuck short.

## What was measured

From the proof-strength sweep ([`../formal/findings/recovery.md`](../formal/findings/recovery.md)
§ 13.4883) and the independent audit's `pivotal4` leg. Evidence strength is **bounded**; the stranding
and the sound-undo block are both concrete results of the sweep, stated as the findings state them.
