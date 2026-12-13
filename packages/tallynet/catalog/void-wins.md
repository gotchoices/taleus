---
name: Void wins
slug: void-wins
status: explored
base: corrected-majority
short-name: tr0:9mp1-x8f2
cid: bafyreif4sj6njfztwg2cpcqrs4ig7mrlsnfhgqd7hbgaddkd6zgsyhvb4i
evidence: complete
profile:
  honest-short: "The mirror of commit wins: only parties the void proof cannot reach; everyone reached heals to void (complete on a 2-party kernel)"
  stays-locked: "the same as corrected majority"
  needs-person: "no"
  known-flaw: "a duality check only, never proposed — a later void proof reverses a commit, the dual of commit wins' late flip"
missing-terms: []
findings:
  - file: commit-wins.md
    section: "13.487 commit-wins analyses + void-wins mirror — cost of a flip, who gets stranded, what stays stuck"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Void wins

The **mirror** of [commit wins](commit-wins.md): [corrected majority](corrected-majority.md) with
`order: [void, commit]`, so a **void stands and a commit is only provisional** — a committed node re-locks to
void when a self-proving void count reaches it. It is a **duality check, never proposed as a candidate**: it
exists so the model can confirm that the asymmetry in commit wins is the *rule's*, not an artefact of the
model.

Short name **`tr0:9mp1-x8f2`** · CID `bafyreif4sj6njfztwg2cpcqrs4ig7mrlsnfhgqd7hbgaddkd6zgsyhvb4i`. This is
expressible today; the typed rule set is `voidWinsRuleSet` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts) — a trivial order flip of `commitWinsRuleSet`, cheap
to pin.

## What was measured

From [`../formal/findings/commit-wins.md`](../formal/findings/commit-wins.md) § 13.487 (the mirror and the
kernels). The same honest deadline race that commit wins heals to commit, void wins heals to **void**
(`VoidWinsConverge`, exhaustive — 14,141 states, complete at depth 17). The residue dualises: a party that
crashes off the *commit* side of a deciding void stays committed while the survivors void. A teeth check
confirms the mirror really reverses commits (a scratch `CommitStable` check is genuinely violated on a
commit→void reversal), so the direction of the asymmetry belongs to the rule.

Because void wins shares [corrected majority](corrected-majority.md)'s base, it inherits the whole
multi-voter headline unchanged (one lying voter splits unless the counts are hardened). Its only purpose in the
catalog is the duality it proves; it is not a design anyone would ship, since privileging void over commit
means a late void reverses a payment that had already settled.

## Why it is here

A single entry, kept short on purpose. It carries its own fixture pin (the order flip changes the content hash,
so it is a distinct rule set in the wild) but adds no measured profile of its own beyond the mirror result. For
the design people actually weigh, read [commit wins](commit-wins.md); for the family's standing, read
[corrected majority](corrected-majority.md).
