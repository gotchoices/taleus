---
name: Payer-signed release request
slug: payer-release-request
status: unexplored
base: partition-unwind
short-name: tr0:kv1p-ccf5
cid: bafyreid2mizg6o6oxbxvldyf2ulcfrfztv43iebonsw3bw67ccpmgzrr4u
evidence: argued
profile:
  honest-short: "not modelled"
  stays-locked: "not modelled"
  needs-person: "not modelled"
  known-flaw: "not modelled (argued): gating every release on the payer's signature means a silent payer leaves every relay locked past its deadline, with nothing attributable (the stall returns)"
missing-terms: []
findings:
  - file: partition-unwind.md
    section: "The two expensive variants — argued, not built"
---

# Payer-signed release request

**Unexplored — an idea argued but never modelled.** A variant of [partition unwind](partition-unwind.md) that
honours a release **only when backed by a `release-request` fact signed by the payer**, so every unwind seeds at
the payer's give. This generalises the 3-party geometry that made the complete searches hold — "the payer's give
is the only releasable tally, so every chain starts at the bottom" — to any route length, which would close both
the 4+ mid-route hole and the ship-gate break by construction.

**Expressible.** Short name **`tr0:kv1p-ccf5`** · CID
`bafyreid2mizg6o6oxbxvldyf2ulcfrfztv43iebonsw3bw67ccpmgzrr4u`. The typed rule set is
`payerReleaseRequestRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts) — the
payer-signed, lift-scoped `release-request` fact landed with the vocabulary encoding, and every
`release(e)` licence now also requires it to be present. A fixture is a *name*, not a profile: the
design stays **unexplored** and the profile above stays "not modelled".

**What studying it would need.** The argued cost: a relay can **no longer shed its exposure on its own clock** —
a silent payer leaves every relay locked past its deadline, with nothing attributable (a dark payer and a
refusing payer leave the identical record). The late-commit loss does not return, but **the stall does** — and a
stall only the payer can end is the human case again. Safety also needs one new rank fact (the requested release
staying final against the late commit it races). No fixture, no measured profile.

**Where the gap is tracked.** [`../formal/findings/partition-unwind.md`](../formal/findings/partition-unwind.md)
§ The two expensive variants (variant b). Cross-reference [partition unwind](partition-unwind.md).
