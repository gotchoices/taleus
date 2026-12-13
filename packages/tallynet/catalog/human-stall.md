---
name: Human stall
slug: human-stall
status: explored
base: release-as-written
evidence: bounded
profile:
  honest-short: "No at any decided outcome"
  stays-locked: "one unit per stalled tally, until healed or a person acts, possibly forever"
  needs-person: "a dark payee; a dark or refusing partner"
  known-flaw: "the refusal lock — a partner that won't co-sign leaves no stall, so no override is allowed"
missing-terms:
  - "A two-signed stall — a fact carrying both partners' signatures on one record (today's facts are single-signer)"
  - "A joint override — a payer + payee fact that ends a stuck tally"
  - "Key classes — the override is valid only under a named high (higher-security) key"
findings:
  - file: human-stall.md
    section: "The human stall measured (13.652)"
  - file: human-stall.md
    section: "Variant axes"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
---

# Human stall

At the deadline, instead of releasing a quiet tally, **both partners sign a `stall`** — a two-signed suspension
that moves no value and freezes the tally. A **late commit or the payee's vote heals it** by itself (the record
decides, no person involved). If nothing heals it, a **person overrides** with a higher-security key, signing
either commit or void for the stuck tally. Nobody is ever short at a decided outcome; the price is paid in
locked capacity and in finality, not in value.

## Expressibility

A design the draft language **cannot yet express** — it needs language terms that do not exist yet, so it shows **no short name or CID**
(the "—" in the index) and is not a pinned fixture. The terms, reported in
[`../formal/findings/human-stall.md`](../formal/findings/human-stall.md) and gathered in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix, item 6:

- **A two-signed `stall`** — a fact carrying both partners' signatures on one record; today's facts are
  single-signer.
- **A joint `override`** — a payer + payee fact (the two ends of the lift) that ends a stuck tally.
- **Key classes** — the override is valid only under a named **high** (higher-security) key; the draft language has no
  key level on a fact or a licence.

## The common base

Builds on [release as written](release-as-written.md) (payee decides, per-position deadlines), but at the
deadline the two partners sign a **stall** instead of a release, so no release leaves anyone short. It has no
seal. Where the seal reaches finality through an
**all-participants** signature, the human stall replaces that with a **two-partner** suspension at each tally
plus a **human override** when the record cannot heal the tally itself. It is the measured form of "suspend to a
person" rather than "release and eat the short."

## Variants — who may override

Two override rules were measured. They differ in **who** may sign the override, and the difference decides the
design's standing.

### Any-one override — ruled out

Under **any-one**, a single high-key signature from any participant decides the whole lift. This is **ruled
out**, for two shown reasons (both witnessed, `human-stall.md` § Key separation and the stolen high key, and
§ Variant axes):

- **One stolen high key decides the entire lift** — any face, any time, with no stall anywhere and even on a
  never-promised tally (`PreStallOvr` / `PrePromiseOvr` / `AnyOneStolen`, each a depth-4 witness). The key *is*
  the lift.
- **A conflict's winner is unreadable from the record.** Two honest people can sign opposite overrides
  (`HonestConflict`, depth 8); the effective outcome is whichever quorum completed first — a **temporal
  tiebreak** an offline verifier cannot reconstruct from the signatures alone.

### Joint override (payer + payee) — explored, not shortlisted

Under the **joint** rule this entry's profile is measured against, the override needs **both** the payer's and
the payee's high key. A lone stolen key then decides **nothing** (`OvrNeedsSoundKeyL` green), and forcing a
conflict requires one key on both faces — **self-proving equivocation**, attributable from the record alone.
This is the stronger rule, and it is why any-one is ruled out.

It is **explored but not shortlisted**: the [escalation ladder](escalation-ladder.md) (candidate B) **dominates
it** — on resolution (the ladder's fixed-count void needs no specific person and its refusal lock is gone) and
on stolen-key resistance (a stolen key reaches at most one null vote). The joint override is recorded here as the
measured sibling the ladder was compared against, not as a candidate to ship.

## What was measured

From [`../formal/findings/human-stall.md`](../formal/findings/human-stall.md) § The human stall measured (13.652)
and § Variant axes, and the "Human stall" row of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § Where we stand (row 4). Evidence strength is
**bounded** — the 4-party carrier and the ring are time-cut BFS plus simulation, 5 parties simulation only; only
the byte-identity legs and the 3-party witnesses are complete. The profile below is the **joint-override**
variant.

- **Can an honest party end short?** **No at any decided outcome** (containment green on every carrier,
  byzantine payee included): the late commit becomes a self-heal, not a loss. The price is locked capacity and
  finality, not value.
- **Most a cheater gains:** **silence only** — a routine-key cheat cannot forge, complete or end a stall alone;
  it can only refuse to co-sign (see the refusal lock).
- **Evidence left behind:** stall halves and overrides are signed; under the joint rule a conflict is
  self-proving equivocation. A refuser looks like an outage (C9).
- **What can stay stuck:** one unit per stalled tally, pinned at its giver, until the record heals it or a person
  overrides — **possibly forever** (the override is an untimed human licence; live iff a person acts).
- **Must be trusted / online:** the payee, and a person with a high key. The needs-a-person set: a **dark
  payee**, a **dark or refusing partner**, and (if self-heal is off) any stall at all.

## Known flaws

- **The refusal lock.** A partner that simply never co-signs leaves the other holding a half-stall — which can
  neither stall (two signatures needed), nor release (no release exists in this mode), **nor summon a person**
  (the override licence requires some stall to exist, and nothing is stalled; `RefusalLock`, depth 6). The stuck
  party's unit stays pinned with no unilateral cure. Compared with the release's walk-away exit, the stall trades
  self-service for repairability: the victim is never short, but it is **locked** with no way out of its own.
- **Self-heal off turns a mid-route split permanent.** With self-heal disabled, a stall formed at the deadline
  stays suspended forever even after the record late-commits around it — the cure sits unread in the record (the
  NoHeal lasso, reachable at 3 parties).

## Open questions

- **Override versus a fraud proof.** Whether a human override should outrank a proven fraud recovery
  (`OverrideBeatsProof`) or stay below it is the same open ranking question raised elsewhere; both arms are
  profiled, neither picked. Under override-wins the high key becomes the single point of failure and nothing is
  strictly final below it.
- **Cures and gaps left unmeasured** — a half-stall that arms the override (the refusal lock's candidate cure,
  [half-stall override](half-stall-override.md)); a cheater co-signing a stall to freeze a tally it is losing
  ([cheater co-signed stall](cheater-cosign-stall.md)); and the stall under kept duties ([stall and ladder under
  kept duties](stall-ladder-kept-duties.md)) — each an unexplored idea listed in this catalog.
