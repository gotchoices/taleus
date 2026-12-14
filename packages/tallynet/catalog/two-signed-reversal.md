---
name: Two-signed reversal
slug: two-signed-reversal
status: unexplored
base: partition-unwind
short-name: tr0:djbr-cs9n
cid: bafyreihpu2ugk3emkbzzp7gltgmp4xyaxwjoplftwa7oylxks5wjpbtfgu
evidence: argued
profile:
  honest-short: "not modelled"
  stays-locked: "not modelled"
  needs-person: "not modelled"
  known-flaw: "not modelled (argued): both endpoints co-signing each reversal makes it liveness-hostage to a partner — a dark or refusing partner leaves the other short with no cure"
missing-terms: []
findings:
  - file: partition-unwind.md
    section: "The two expensive variants — argued, not built"
---

# Two-signed reversal

**Unexplored — an idea argued but never modelled.** A variant of [partition unwind](partition-unwind.md) whose
reversal is **co-signed by both endpoints** of each tally, rather than written by either one. The reversal
becomes **finality by agreement** — robust against any future ranking change, since both parties signed the
outcome — the secession supersession shape applied to the unwind.

**Expressible.** Short name **`tr0:22ea-zxht`** · CID
`bafyreiegnez7edmpbfgz6o7av3zluiajzutxlvzyl7p3r6xjpuijzl7whi`. The typed rule set is
`twoSignedReversalRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts) — no new
two-signed fact kind was needed: each partner signs its own `reverse(e)` (licence
`by: partners(e)`), and the rank keys on `all(reverse(e), partners(e))`, i.e. the reversal counts only
once **both** endpoints have signed. A fixture is a *name*, not a profile: the design stays
**unexplored** and the profile above stays "not modelled".

**What studying it would need.** It is argued to cost exactly what the [secession](secession.md) unanimity row
measured: **liveness hostage to the partner.** The one-signed form is load-bearing in two measured greens (a dark
giver never stalls the wave; a victim cures itself with its own one signature); under the two-signed form both
die — a dark or refusing partner leaves the other short, with attributable signatures but no protocol cure (the
human case). No fixture, no measured profile.

**Where the gap is tracked.** [`../formal/findings/partition-unwind.md`](../formal/findings/partition-unwind.md)
§ The two expensive variants (variant a). Cross-reference [partition unwind](partition-unwind.md); the measured
form of two-signed, needs-a-human machinery is the [human stall](human-stall.md).
