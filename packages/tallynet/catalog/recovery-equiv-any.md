---
name: Recovery (equiv-any)
slug: recovery-equiv-any
status: explored
base: recovery
short-name: tr0:s33k-2yqy
cid: bafyreigw2st7vw5qavbi4caayg6dvke7vvzbjz2vgqamjbjvfdemoml27y
evidence: bounded
profile:
  honest-short: "No, once the reversals run (bounded; audit complete at 4–5 parties); except whoever nominated a cheating referee"
  stays-locked: "the same as commit wins"
  needs-person: "no"
  known-flaw: "the sound-undo: a late double vote can reverse a lift whose commit quorum stood on honest votes alone — self-punishing for a participant offender, honest-nominator-punishing for a referee"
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

# Recovery (equiv-any)

The [recovery](recovery.md) family's **any-one-proof** member: any **one** double vote — by a participant
or by a nominated referee — licenses the reversal wave on the payer side of that voter. Read
[recovery](recovery.md) first for the family's shared mechanics (the wave, the boundary, the audit's two
preconditions); this file records only what this variant chooses.

## Expressible

Short name **`tr0:s33k-2yqy`** · CID `bafyreigw2st7vw5qavbi4caayg6dvke7vvzbjz2vgqamjbjvfdemoml27y`.
Expressible in today's draft language; the typed rule set is
`recoveryEquivAnyRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The reversal
licence is the family's shared core with no extra conjunct: *some voter `x` provably double-signed, and
this tally's giver sits on the payer side of the boundary `x` sets* —
`exists x in voter: and(holds(giver(e), double(x, vote)), seat(giver(e)) > anchor(x))`.

## What this variant trades

**Maximal repair.** The licence is **monotone** — once the wave starts it always finishes — and one proof
repairs everything on the payer side. `equiv-any` with exclusive vote counts is the only combination in
which every checked attack lands its bill on the cheat — except the referee, whose bill the anchoring rule
hands to its nominator under every variant.

**The cost: a sound-undo licence.** A late double vote can license a reversal even of a lift whose commit
quorum stood on honest votes alone. That is *self-punishing* when the offender is a **participant** (the
unwind re-lands the amount on the cheater), but **honest-nominator-punishing** when it is a **referee** —
the party that nominated the cheating referee eats the amount of an otherwise-sound lift.

## What was measured

The family profile in [recovery](recovery.md) § What was measured is this variant's — the main model's
sweep and the independent audit ran on the any-double-vote-is-proof reading (the audit's `pivotal4`
failure is precisely the warning against narrowing it). Evidence strength is **bounded** on the main
model, **complete at 4–5 parties** on the independent audit's core cases.
