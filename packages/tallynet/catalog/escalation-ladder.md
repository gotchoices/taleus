---
name: Escalation ladder
slug: escalation-ladder
status: shortlist
base: payee-decides
evidence: bounded
profile:
  honest-short: "No at any rest for anyone who did not sign a void; the one short is the secession boundary — the two partners of a bilaterally voided tally, ±1 and opposite, both signers of that void"
  stays-locked: "one unit per unsealed tally at its giver until a rung fires; forever if the dark-or-refusing count exceeds N − VoidNeed, or until someone acts"
  needs-person: "attention, not permission: any one participant convenes, then any strict majority of live participants decides; a court only for a tally whose own partner is dark or refusing"
  known-flaw: "a stolen high key can block the victim's own seal forever and, via a forged bilateral-void half, impose the one-unit short on the theft victim (argued; witness kept out-of-band)"
missing-terms:
  - "Key classes in licences — a licence names the key level (high) its fact must be signed under"
  - "Stronger keys bound into the lift — each participant names its high public key in its promise"
  - "Declared conflicting pairs — a seal and a void vote by the same signer must count as equivocation"
  - "A participant-count term — VoidNeed, a fixed strict majority over participants (2 × VoidNeed > count(participant))"
  - "A human-action marker on licences — which steps an app offers a person"
  - "A shared ranking tag — agreed finality (a decided void) versus a later double-signature proof"
findings:
  - file: escalation-ladder.md
    section: "The ladder measured (13.681)"
  - file: escalation-ladder.md
    section: "The ladder attacked (13.682)"
  - file: escalation-ladder.md
    section: "Side-by-side profile — seal + ladder beside the earlier candidates"
  - file: summary.md
    section: "Where we stand (2026-12-11)"
---

# Escalation ladder

**Human rungs above the sealed lift.** When a lift gets stuck — a participant has gone dark or will not seal —
any one participant may convene a **roll call**, and people climb a ladder of ways out: the seal still completes
if the missing facts arrive (rung 1); any **strict majority** of participants signs a **void** that ends the
whole lift at the null outcome (rung 2); or the two partners of a single tally sign a **bilateral void** of just
that tally (rung 3). Each rung is a **human licence with no clock** — the machines never force it; it is there
for a person to use.

This is the shortlist's **candidate B**, built in two stages on top of simpler designs:

- **Candidate A** is [payee decides](payee-decides.md): the payee is the only voter and settles the loop.
- **+ seal** is the seal with **no release below it** (base (i) in
  [`../formal/findings/seal-phase.md`](../formal/findings/seal-phase.md)): a third signed phase closes the commit
  and gives the payee a safe moment to ship. It has no entry of its own: alone it only waits. Do not confuse it
  with [seal with release](seal-with-release.md) (base (ii)), which is ruled out.
- **+ rungs** is **this design**: the human ladder above the sealed lift, so a stuck lift has a way out that
  does not wait forever on a silent participant.

So **B is A plus the seal plus the human rungs.** Read A and B as two points on one build, simplest first, not
as rival designs.

## Expressibility

A design the draft language **cannot yet express** — it needs language terms that do not exist yet, so it shows **no short name or CID**
(the "—" in the index) and is not a pinned fixture. The terms, reported in
[`../formal/findings/escalation-ladder.md`](../formal/findings/escalation-ladder.md) § Vocabulary gaps and
gathered in [`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix, item 6:

- **Key classes in licences** — a licence names the key level (a stronger "high" key) its fact must carry;
  today's licence has only `by`.
- **Stronger keys bound into the lift** — to check a remote participant's high-key signature, each participant
  names its high public key in its `promise`.
- **Declared conflicting pairs** — a seal and a void vote by the same signer must count as equivocation; a rule
  set declares which fact pairs conflict.
- **A participant-count term** — **`VoidNeed`**, a fixed strict-majority count over the lift's participants,
  with the constraint `2 × VoidNeed > count(participant)`; it needs the count as a term and the domain pinned to
  participants only (off-role signatures must not count).
- **A human-action marker on licences** — which licences an app should offer a person, separate from the key
  class (not every human step needs the stronger key).
- **A shared ranking tag** — agreed finality (a decided void) versus a later double-signature proof: one tag,
  not a per-design switch.

The ladder also inherits the seal's **all-participants quorum** and adds **high-key multi-signed facts** (the
void and bilateral-void halves) and a **cross-lift reference** from the void licences to the roll call.

## The common base

Builds on [seal with release](seal-with-release.md) in its no-release (base i) stance — so nothing below the
complete seal is final, and no release leaves anyone short — and adds the human rungs above it. The seal
inherited from the base turns a stuck lift into a hostage (a never-sealing participant blocks it forever); the
ladder exists to give people a way out of exactly that.

**`VoidNeed` is fixed at the lift's creation** as a strict majority of its participants. **Finality below the
seal** is narrow by design: only a **decided void** (with the seal stably blocked), a **complete seal**, or a
**reverse proof** is ever final — an undecided roll call keeps everything below provisional forever, the price
of letting people, not a clock, judge when a lift is dead.

## What was measured

From [`../formal/findings/escalation-ladder.md`](../formal/findings/escalation-ladder.md) § The ladder measured
(13.681), § The ladder attacked (13.682), and its § Side-by-side profile (the "seal + ladder" column), read
alongside [`../formal/findings/summary.md`](../formal/findings/summary.md) § Where we stand. Evidence strength
is **bounded** — the 4-party honest and byzantine carriers and the ring are time-cut (checkpointed) BFS plus
simulation; 5 parties is simulation only; only the byte-identity legs and the 3-/4-party witnesses are
complete. Stated as the findings state it.

- **Can an honest party end short?** **No** at any rest, for anyone who did not sign a void
  (`NoHonestShortLadderRestA` green on every carrier, byzantine payee and stolen key included): a late commit
  self-heals (the seal completes) or the lift voids to the null outcome. The **one** short shape is the
  **secession boundary** — the two partners of a bilaterally voided tally are ±1 and opposite, and **both signed
  that void**; every remote party is exactly even.
- **Most a cheater gains:** a routine-key cheat gains only **silence** — it can sign no rung fact, so it can
  refuse to seal (the lift exits past it via a majority void) and refuse its own bilateral half (killing rung 3
  at its own tallies). A **majority void moves no value** — it is the null outcome — so, unlike multi-voter
  settlement, even a cheap or padded majority can only *fail a sale* (the payer is refunded by the same fact),
  not move money.
- **Evidence left behind:** every rung outcome is a count of signatures over monotone facts; any forced conflict
  manufactures at least `VoidNeed` self-proving double-signers. Two record-blind spots: a padded majority looks
  like a genuine one (seats, not people), and a stolen key's signature looks like its owner's.
- **What can stay stuck:** one unit per unsealed tally, pinned at its giver, until a rung fires — and
  **forever** if the dark-or-refusing count exceeds `N − VoidNeed`, or until someone acts (the rungs are
  untimed; liveness is "live iff people act").
- **Must be trusted / online:** no specific person — **attention, not permission**: any one participant
  convenes alone (the refusal lock is gone, witnessed at 3 and 4 parties), then any `VoidNeed` live participants
  decide.

## Known flaws

- **A stolen high key reaches one unit of value — and frames the victim.** The fixed count caps a lone stolen
  key at **one void vote toward the null outcome** (it cannot decide the lift alone). But at rung 3 the thief can
  forge the victim's bilateral-void half; completed by the honest partner, that void imposes the secession
  boundary's **−1 on the theft victim**, at the victim's own tally, and the record shows the victim
  "equivocating" (sealed and voided). This worst case is **argued, not witnessed** — the deep
  committed-then-sealed prefix sits past what the bounded search reached; the witness is kept for an out-of-band
  run.
- **Dark or refusing partners still need a court.** Rung 3 needs the partner's own key, so an honest party whose
  **own partner** is dark or refusing has no rung left — its only recourse is rung 4, the tally contract, which
  is deliberately unmodelled. A refusing partner and a dark one are identical on the record (C9).
- **People, not a clock, decide liveness.** The rungs are untimed human licences; the model proves they are
  *available* and *safe*, not that anyone acts. If nobody acts, the lift stays provisional and the capacity stays
  locked indefinitely. A liveness lasso was deferred out-of-band (TLC liveness cannot checkpoint-chain at this
  size).

## Open questions

- **The timely (kept-duties) leg is not yet run.** Whether a lift whose participants all stay live and keep
  their duties seals itself by rung 1 so the human rungs are never needed is argued, not measured — tracked in
  `backlog/debt-tallynet-formal-ladder-timely-leg.md` (see [stall and ladder under kept
  duties](stall-ladder-kept-duties.md)).
- **What the fixed count costs when many participants are dark.** `VoidNeed` is pinned at creation; at
  `VoidNeed = N` the void inherits the seal's all-N liveness hole. The dark tolerance is `N − VoidNeed`,
  one-for-one against the exclusivity margin — a tuning question the runs leave open.
- **Seal-wins versus proof-wins, and the shared finality tag** — the same open ranking question the seal and the
  human stall raise; profiled, not decided.
