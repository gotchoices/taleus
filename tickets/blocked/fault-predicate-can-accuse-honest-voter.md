description: The rule meant to catch a voter who cheats by breaking a lock can also flag an honest voter who followed every rule, so a design decision is needed on how (or whether) that evidence is allowed to name a cheater.
files: docs/lift-model.md (developer-owned — A20, C9; the "names the cheater" reading), packages/tallynet/formal/Ballot.tla (LockBreak, SplitAttributable, HonestNeverBreaksLock), packages/tallynet/formal/findings/ballot-voting.md (§ liveness, "Correction to the 13.91 record")
----

# Decision needed: a "provable fault" can point at an honest voter

## Why this is in the human's inbox

This is a design judgment about the lift protocol's accountability rules, which live in the
developer-owned `docs/lift-model.md`. A tess agent should not change those rules or the formal
model's fault predicates on its own. The 13.92 liveness study (now in `complete/`) turned up a
concrete case the current design does not handle, and the implementer flagged it for a decision.
Nothing is broken in today's checked results — this is about what a fault signature is allowed to
*mean*.

## Plain-language summary

The lift design wants misbehaviour to be **provable**: if two honest parties ever end up settling
the same lift opposite ways, some voter's own signatures should prove that voter cheated (lift-model
A20 "bad behavior … documentable"; C9). One of the two fault shapes the model checks for is a
**"lock break"**: a voter signs "I have locked in value X at ballot b" and later signs a vote for the
*other* value at a higher ballot, citing something older than b — on the face of it, a voter going
back on a commitment it made.

The study found that an **honest** voter, following every rule, can produce exactly that pair of
signatures:

1. It sees enough votes for "yes" in an early ballot, confirms it, and locks on "yes".
2. A later ballot gathers enough votes for "no" (the lying voter completes that tally late). The same
   honest voter, still in that later ballot, sees the "no" tally and confirms it too — the lock rule
   lets a new confirmation replace the old lock, which is intended behaviour.
3. It then legitimately votes "no" at a still-later ballot.

The result is the honest voter now holds a "locked yes" signature beside a later "no" vote — the
exact shape the design reads as a cheating proof — without having cheated.

This was witnessed in the formal model and **reproduced on the base (non-timeliness) model**, so it is
a property of the protocol as modelled, not of the liveness layer added in 13.92. Full trace and
analysis: `packages/tallynet/formal/findings/ballot-voting.md`, section "Correction to the 13.91
record: `HonestNeverBreaksLock` is false in the proposer variant."

## What is and is not affected

- **Not affected:** the safety guarantee that *some* voter always shows *a* fault when a split
  happens still holds in every run (the model's `SplitAttributable`). Agreement/validity results are
  untouched. No previously recorded model run is invalidated.
- **Affected:** the stronger reading that a lock-break signature **names the cheater** is unsound — a
  bare lock-break pair is not, by itself, proof that its signer misbehaved.

## The decision to make

How should the design treat the lock-break fault so it cannot accuse an honest voter? Options the
study surfaced (not exhaustive, and the choice is the developer's):

- Add an **exculpation clause**: a lock-break pair is void as evidence if the same voter also signed a
  confirmation, for the later vote's value, at some ballot between the two (which the honest voter in
  the scenario did). The implementer sketched this in the findings but did not design or implement it.
- Weaken the claim in lift-model A20/C9 so a provable fault means "a split is attributable to *some*
  voter" rather than "this signature names the cheater."
- Something else — e.g. a different fault definition, or accepting the limitation explicitly.

Once decided, the follow-on work (updating `docs/lift-model.md`, and if wanted the `LockBreak` /
`SplitAttributable` predicates and a formal check of the exculpation clause) can be written as a normal
ticket. That work is blocked only on this design decision, not on any sibling ticket.
