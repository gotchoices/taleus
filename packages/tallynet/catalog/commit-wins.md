---
name: Commit wins
slug: commit-wins
status: explored
base: corrected-majority
short-name: tr0:h0n6-eq5t
cid: bafyreief2gvziva7firximsjilkfhe4nxcbuwyugluppeu5cloecuz24xi
evidence: complete
profile:
  honest-short: "Only parties the commit proof cannot reach; everyone the proof reaches heals to commit (complete on a 2-party kernel)"
  stays-locked: "the same as corrected majority — ties, silent voters, honest stalemates"
  needs-person: "no"
  known-flaw: "a cheater can time a late flip: a lift treated as cancelled turns committed when a withheld commit proof is revealed"
missing-terms: []
findings:
  - file: commit-wins.md
    section: "13.486 commit-wins — a valid commit always wins once seen: commit is permanent, and a split heals"
  - file: commit-wins.md
    section: "13.487 commit-wins analyses + void-wins mirror — cost of a flip, who gets stranded, what stays stuck"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Commit wins

[Corrected majority](corrected-majority.md) with one change: **a proven commit stands, and a void is only
provisional**. A party that recorded void moves to commit when it later sees a valid commit proof (a complete
promise set plus a deciding count of commit votes) — the one un-freeze in the model, strictly void→commit. In
the rule language this is the corrected rule's conditions plus `order: [commit, void]`, "commit outranks void".

Short name **`tr0:h0n6-eq5t`** · CID `bafyreief2gvziva7firximsjilkfhe4nxcbuwyugluppeu5cloecuz24xi`. This is
expressible today; the typed rule set is `commitWinsRuleSet` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts).

## Why it is parked

**Explored, ruled out as a multi-voter design.** Commit wins still carries the whole family's weakness — see
[corrected majority](corrected-majority.md) § The multi-voter headline. It does not make the split *cheaper*;
it changes what the split *buys*. Where the corrected rule leaves two honest parties locked on opposite
outcomes **forever**, commit wins heals that disagreement to commit wherever the proof travels — but turns the
same cheat into a **late, cheater-timed flip** of a lift everyone had treated as cancelled.

## What was measured

From [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side and
[`../formal/findings/commit-wins.md`](../formal/findings/commit-wins.md) §§ 13.486, 13.487. Evidence strength
is **complete** on the kernel that defines the rule (the heal), bounded plus simulation on the larger
topologies; value/timing costs are reasoning, not measured (the model tracks signed faces, not balances).

- **Can an honest party end short?** Only parties the commit proof **cannot reach**. Everyone the proof
  reaches heals to commit — exhaustive on the two-party kernel (`CommitWinsConverge`, `ConvergesCommit`;
  commit never reverses, `CommitStable`). The permanent residue is exactly who the proof cannot reach: a
  **crashed** party (stays on the void side it crashed on) and a **segment cut off behind two breaks** in the
  route. One stopped node strands no one — a ring routes around it; stranding a segment needs two cuts.
- **Most a cheater gains:** the **timing** of a late flip — a lift treated as cancelled turns committed when
  the cheater reveals a withheld deciding vote. The flip costs the same as the corrected rule's permanent
  split (the same equivocation budget); the cheater only chooses *when* it lands, because there is no fairness
  forcing a byzantine signature out on time. **The monetary cost of that timing is reasoning, not measured** —
  this phase of the model has no value layer.
- **Evidence left behind:** the commit block proves itself.
- **What can stay stuck:** the same as [corrected majority](corrected-majority.md) — ties, silent voters,
  honest deadline stalemates. Commit wins privileges a commit proof that *forms*; where no deciding majority is
  ever cast, nothing settles, exactly as before.
- **Must be trusted / online:** a voter majority.

## Known flaws

- **A cheater can time a late flip.** The overturned void was never conjured from silence — it carried a
  genuine deciding void count — so the flip's precondition is an honest-looking cancellation that the cheater
  then reverses by revealing a withheld vote at the moment of its choosing.
- **The proof must reach you.** A party the commit proof cannot reach (crashed, or cut off behind two breaks)
  stays on the void side while the rest commit. That residue is the price commit wins pays for healing the
  split everywhere else.

## Open questions

- **Does `order` do real work here?** The pinned fixture keeps the corrected rule's quorum constraint
  (`commitNeed + voidNeed > |voter| + equivocators`), under which no view can support both outcomes while at
  most `equivocators` voters signed both ways, so the added `order` only breaks ties past that tolerance or
  *across* views that hold different facts — it is inert within one view inside the tolerance. The
  summary table's reading "a proven commit flips a provisional void" would instead drop that constraint. The
  fixture takes the literal appendix reading ("corrected rule + order") and reports the tension rather than
  resolving it; changing it would rename the rule set (a new CID). This is a developer choice, recorded not
  decided.
- **Healing beyond the proof's reach** is the subject of [recovery](recovery.md), which adds a reversal wave so
  that no honest party is left short even when a double voter is involved.
