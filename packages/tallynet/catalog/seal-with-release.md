---
name: Seal with release
slug: seal-with-release
status: explored
base: release-as-written
evidence: bounded
profile:
  honest-short: "No under the seal alone, at any rest; but with the release left active below it, the deadline releaser is short one unit even under a complete seal"
  stays-locked: "one unit per route tally at its giver until the seal completes; forever if any participant never seals"
  needs-person: "no in-protocol cure for a never-sealing participant — the gap the escalation ladder is built to fill"
  known-flaw: "under a complete seal the releaser can still end short: the seal makes the payee's ship signal safe, not the releaser"
missing-terms:
  - "A signed seal phase — a third phase each participant signs over the proof it holds (a multi-signed fact; today's facts are single-signer)"
  - "An all-participants quorum — every participant has sealed (the finality fact and the ship trigger)"
  - "A ship-gate node policy — what a node reads before acting on the outside world (node policy, not a rank rule)"
findings:
  - file: seal-phase.md
    section: "The seal measured (13.675)"
  - file: seal-phase.md
    section: "Base (ii): the release coexists with the complete seal — measured, real"
  - file: seal-phase.md
    section: "Side-by-side profile — the seal beside the earlier candidates"
---

# Seal with release

A **third signed phase** on top of [release as written](release-as-written.md). After the payee has voted
commit and every tally on the route holds the deciding proof, each participant signs a **seal** over the proof
it holds. When all participants have sealed — a **complete seal** — the lift is final and the payee may ship the
goods. The seal's job is to give the payee one safe signal to act on: do not ship until the whole loop is
provably committed.

The payee **ships on `holds(payee, complete-seal)`** — once it holds every participant's seal. That ship test
is a **node's own policy** for when to act on the outside world, **not a ranking rule**: the rank still decides
each tally's value; the seal adds a record fact the payee's app reads before releasing goods.

## Expressibility

This is a design the draft language **cannot yet express**: it needs language terms that do not exist yet, so it has **no short name or
CID** here (the "—" in the index) and is not a pinned fixture. The terms it needs, reported in
[`../formal/findings/seal-phase.md`](../formal/findings/seal-phase.md) § Vocabulary gaps and gathered in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix, item 6:

- **A signed seal phase** — a third phase each participant signs over the proof it holds; an accumulating,
  multi-signed record fact, where today's facts are single-signer.
- **An all-participants quorum** — "every participant has sealed" is both the finality fact and the ship
  trigger; the draft language has no all-N quorum term (only the single decider or a role).
- **A ship-gate node policy** — "ship on `holds(payee, complete-seal)`" is a per-node action gate, not a rank
  rule; the draft language has no place to state what a node reads before it acts on the outside world.

## The common base

Builds on [release as written](release-as-written.md) — the payee-decides base with a seek-first,
per-tally-deadline release — and adds the seal phase and the payee's ship gate on top. The seal does **not**
change who votes or what outranks what; it adds a safe moment for the payee to ship.

Two below-seal stances were measured. **Base (i)** keeps nothing below the seal final and admits no release:
no honest party is ever short, at the price of reserved capacity. **Base (ii)** — the stance this entry is
named for — keeps the [release as written](release-as-written.md) active below the seal, so a relay can still
release at its deadline.

## What was measured

From [`../formal/findings/seal-phase.md`](../formal/findings/seal-phase.md) § The seal measured (13.675) and
§ Base (ii): the release coexists with the complete seal, and the seal column of its side-by-side profile.
Evidence strength is **bounded** — the honest and byzantine carriers at 4–5 parties and the ring are time-cut
(checkpointed) BFS plus simulation; only the 3-party witnesses and the byte-identity legs are complete. Stated
as the findings state it; not strengthened.

- **Can an honest party end short?** Under the seal with **no release below it** (base i), **no** — at any
  committed-but-unsealed rest nobody honest is short. Under the seal **with the release below it** (base ii),
  **yes**: a relay that released its receive at its deadline, against a commit proof that arrived late, is
  short one unit — and that short can sit **under a complete seal** (the coexistence witness, exact at depth
  17). The seal makes the payee's ship signal safe; it does **not** protect the releaser.
- **Most a cheater gains:** nothing by value — a routine-key cheat can only refuse to seal (go dark). The
  ungrounded byzantine seal (signing without holding the proof) is unmodelled, noted as the lever for later
  work.
- **Evidence left behind:** the seal is per-participant signatures over a held proof; a sealed-then-reversed
  lift names its own cheat (the sole-voter payee's own double signature).
- **What can stay stuck:** one unit of credit per route tally, pinned at its giver, from the promise until the
  seal completes — and **forever** if any participant never seals (a never-sealer is indistinguishable from an
  outage, C9).
- **Must be trusted / online:** every participant, to seal; the payee, online, to assemble the seal and ship.

## Known flaws

- **Ruled out by the under-seal short.** The reason the seal is parked rather than shipped on its own: with the
  release left active below it (base ii), the deadline releaser ends one unit short exactly as in the leading
  mix, and that short is reachable at an all-committed, fully-sealed rest (`SealExcludesReleaseL` violated,
  § Base (ii), exact counterexample at depth 17). The seal protects the ship signal, not the releaser — so it
  does not by itself close the late-commit short. (Base (i), which admits no release, avoids the short but then
  pins a unit of capacity until the seal completes.)
- **A never-sealing participant is a permanent hostage.** Requiring *all* participants to seal means one absent
  or refusing participant blocks the complete seal forever, with no in-protocol cure — the C9 cost, and the
  exact hole the [escalation ladder](escalation-ladder.md) adds human rungs to fill.

## Open questions

- **Which below-seal stance.** Base (i) (no release, pay in locked capacity) versus base (ii) (release active,
  pay in the releaser's short) is a design choice the findings price, not decide. `SignSeal` has no "nothing
  released under me" guard by design; adding one is a named design change.
- **Seal-wins versus proof-wins.** Whether a complete seal should be final even against a genuine fraud proof
  (seal-wins) or stay below it (proof-wins) is the same open ranking question raised elsewhere; both faces are
  profiled, neither picked.
