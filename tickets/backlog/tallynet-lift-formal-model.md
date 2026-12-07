description: Build a separate formal model of the lift protocol's settlement phase and prove, by exhaustive model checking, that a lift can only stay unresolved when a voter majority neither commits nor voids — then model secession by a cooperative minority (void or complete) and the end nodes' later obligation if the original lift commits.
prereq:
files: packages/tallynet/formal/ (new: lift.tla, lift.cfg, README.md), docs/lift-model.md, packages/tallynet/docs/design.md, tickets/backlog/feat-lift-timeout-release.md
difficulty: hard
----

## Staging

Phase 1 runs as tess tickets 13.1–13.5 (`tickets/plan/`): current-rule model + refusal-split counterexample;
corrected rule; liveness and containment; voting rules; findings to docs and code tickets. This file stays the
reference they cite, and holds phase 2 (secession) afterwards.

## Why

`feat-lift-timeout-release` rests on a claim we have argued but not proven: the only way a lift can break
(stay unresolved for an innocent party, or settle inconsistently) is a voter majority that refuses or is unable
to either commit or void. Tests and the simulator sample executions; a model checker explores every
interleaving of a small configuration. If the claim holds, the secession remedies can be designed on top of
it with confidence. The engine is its own effort, separate from tallysim; the simulator UI may later
visualise counterexample traces.

**Informal spec.** `docs/lift-model.md` states the assumptions, rules and claims in prose (reviewed with the
developer). Once numbered, each TLA+ property cites the claim it checks and the assumptions it
needs; the formal README keeps that mapping.

## Tool

**TLA+ with the TLC model checker** (Apalache as an optional second checker). It is built for exactly this:
distributed-protocol safety and liveness under arbitrary message interleaving, loss and crash. It is
widely used for consensus protocols, and its counterexamples are readable step traces.

- SPIN/Promela would also fit (message channels, LTL), but expresses the voter-set and signature abstractions
  less directly.
- Coq (or TLAPS) gives proofs for all N but costs far more. Use it later, if at all, for one general lemma
  (strict-majority exclusivity: a commit majority and a no-commit majority cannot both exist). That lemma is
  short on paper, and the model checker covers the rest for small N.

Dev-only tooling (Java); not part of `yarn test`. A `formal/README.md` gives the one command to run TLC.

## Prior art (MyCHIPs `test/analysis/`)

- **`dsr/phase-1/`** (TLA+ `Lifts.tla`, ~1k lines, single-referee MyCHIPs; `results.md`). It found real issues,
  notably *overlift* when a non-originator cancels a timed-out lift on its own: the same lesson as "expiry does
  not invalidate a cast commit". Reuse its explicit **assumption list** (originator honest, non-originators
  honest, every node eventually available, partial synchrony) as the checklist our model must state and
  weaken. Its issues 3–6 are regression targets: the voter design should show each as impossible, or show
  which assumption it still needs.
- **`byu/`** (SPIN base case + Coq). A 2-entity + referee lift verified in SPIN, extended to any N by a Coq
  proof of trace-theory conformance (Dill) between the larger system and the base case. This is the
  established route if we later want "for all N". `byu/tla/krs/RefereeLifts.tla` is a working TLA+ skeleton
  of tallies, lifts and messages worth borrowing structure from.
- **`byzantine/modeling/`** (most recent). `ChipNetBasic.tla` extends RefereeLifts to a voter set with majority,
  but its STATUS still lists "fix syntax errors": it never ran. Start from RefereeLifts' structure rather
  than this file. `bin/tlc` and `bin/sany` are command-line wrappers to reuse.
- **`byzantine/scenarios/minority-recovery-{1,2,3}.md`** and `attacks/deadbeat.md`: the **insurance chit**
  protocol. An honest minority neutralises stuck promised chits with bilateral insurance chits, then
  resolution chits complete the lift if the majority later commits. This is close kin to the repair lift and
  to Remedy 1 in `feat-lift-timeout-release`. Reconcile the three in phase 2 rather than modelling them
  separately.

## What to model

Abstract the settlement phase of tallynet design.md § Protocol design (promise, vote, settle, deadline void,
record push/pull), at the level of messages and signed facts — no real cryptography: a signature is an
unforgeable record of who signed what.

- A circular route of N participants (N = 3..5), a voter set V (|V| = 3 or 5), deadline as a discrete event.
- Both lift shapes: circular, and linear as a circuit whose closing link is a message from payee to payer
  rather than a tally.
- Each node is honest, crashed (stops at any point), or byzantine within limits: it may refuse, go silent,
  equivocate. It cannot forge another's signature.
- The network may delay, reorder, drop, or partition messages.
- Each tally edge has a chit state: pending, committed, voided.
- Voting rules as vote **counts** per outcome, not percentages. Explore: symmetric vs asymmetric thresholds
  (e.g. commit needs more than *t*, void at least 1−*t*, so a full vote always decides); how the rules read for
  very small voter sets (N = 1, 2, 3, 5); and which rules let honest voters, split by the deadline race, reach
  a stalemate. Keep only rules under which a commit majority and a void majority cannot both exist.

## Properties

1. **Atomicity (safety):** no reachable state has one edge committed and another voided.
2. **Void safety:** a void is reached only via a pre-completion no-promise or a no-commit majority.
3. **Breakage only by silent majority (liveness, under fairness):** if a strict majority of voters stays honest
   and is eventually connected, every honest participant's chit eventually resolves. Equivalently, every
   counterexample in which an honest chit stays pending forever has a voter majority that never votes.
4. **Containment:** a byzantine node's misbehaviour leaves pending/one-sided state only on its own edges or
   its direct partners' (design.md principle 5).

## Known counterexample to reproduce first

Today tallynet voids on **any** refusal (`participant.ts` `getRecordState` checks `NP` before any majority). A
participant that signs both `P` and `NP` can then split a lift: nodes holding a commit majority without the `NP`
finalise commit, nodes that see the `NP` first finalise void. Model the current rule first; TLC should find this
split (validating the model). Then model the corrected rule from `docs/lift-model.md` (a refusal is grounds
for voters to void; only a deciding majority settles) and show atomicity holds. The code fix follows the model,
covering the originator's abort (which signs `NP`) and the deadline path together, as one ticket.

## Phase 2: secession

Add the repair actions from `feat-lift-timeout-release`: a contiguous innocent arc whose members (including its
end nodes) unanimously agree to secede, then either void their internal edges by mutual supersession or
complete via an abstract linear completion path from winner to loser. Check:

- atomicity still holds for every edge the deadbeats can still affect;
- if the original lift later commits, exactly the arc's two end nodes hold a one-sided imbalance, equal and
  opposite, owed between them (their obligation to complete the healing lift);
- no remote party (not a deadbeat, not a deadbeat's direct partner) is left worse off.

## Done when

TLC runs green on the stated configurations, with the configuration sizes and state counts recorded in
`formal/README.md`. Any counterexample becomes a tallynet bug ticket. design.md § Protocol design cites the
proven properties. `feat-lift-timeout-release` is updated with what phase 2 showed.
