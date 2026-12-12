---
name: Local lift, seek-first release (L0+SF)
slug: local-lift-l0-seek-first
status: explored
base: local-lift-l0
short-name: tr0:r0zf-tbeb
cid: bafyreicer6pjf2zvogka7f4c4df3hcl22wo2zrk66sawxqhdptad57jnzm
evidence: bounded
profile:
  honest-short: "No once the release is sought toward the payee first and schedules are timely (containment restored)"
  stays-locked: "a tally with a silent receiver still never releases"
  needs-person: "no"
  known-flaw: "a silent receiver still blocks the two-party release; safety needs timely schedules"
missing-terms: []
findings:
  - file: local-lift.md
    section: "13.48961 local lift — L0 (two-party release): release outranks commit, the race, and who hangs on a silent receiver"
  - file: local-lift.md
    section: "13.62 local lift — release spacing as a formula: the safe gap by position and route length"
---

# Local lift, seek-first release (L0+SF)

[Free release (L0)](local-lift-l0.md) with one extra condition on the release: before a receiver signs a
release on its own tally, it first **seeks the same release toward the payee** — it waits until its own give
is itself released or committed. Only then does it sign away its receipt. This is the tightening that repairs
the containment break free release exhibits.

Short name **`tr0:r0zf-tbeb`** · CID `bafyreicer6pjf2zvogka7f4c4df3hcl22wo2zrk66sawxqhdptad57jnzm`.
This is vocabulary 0 (expressible in today's rule language); the typed rule set is
`localLiftL0SeekFirstRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The only
difference from [L0](local-lift-l0.md) is the added `expects` clause on the release — a single clause changes
the rule set's content hash, which is why it is a separate entry with its own name.

## The common base

Builds directly on [free release (L0)](local-lift-l0.md). Same two-party release, same flat
`expiry + grace` deadline; the only addition is the seek-first `expects` clause ("my own give is released or
committed"). Appendix A7 in [`../docs/lift-rules.md`](../docs/lift-rules.md) records it as "L0 with
SeekFirst".

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48961 (the seek-first
behaviour against free release) and § 13.62 (the safe spacing). Evidence strength is **bounded** (time-cut
searches plus simulation), stated as the findings state it.

- **Can an honest party end short?** **No** — once a party seeks the release toward the payee before signing,
  and messages arrive within a known bound with the release spacing kept wider than that bound (§ 13.62),
  the containment that [free release](local-lift-l0.md) broke is restored.
- **Most a cheater gains:** no more than walking away from one tally.
- **Evidence left behind:** releases are signed and attributable; a refusal looks like an outage (C9).
- **What can stay stuck:** a tally whose receiver is silent still never releases (the two-party rule is
  unchanged).
- **Must be trusted / online:** the payee, and each tally's receiver, plus timely delivery.

## Known flaws

- **A silent receiver still blocks release.** Seeking first repairs the all-honest containment break, but it
  does not change the two-party rule: a receiver that goes dark still leaves its giver's credit reserved.
- **Safety is conditional on timely schedules.** The restored containment holds under a delivery bound and
  adequate release spacing; under free (unbounded) schedules a short is still reachable.

## Open questions

- The exact spacing a party must use, given only its own position and the route length, is the subject of
  § 13.62's formula; whether to promise that spacing in practice is a design choice.
