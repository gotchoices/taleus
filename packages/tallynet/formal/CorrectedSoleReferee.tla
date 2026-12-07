------------------------ MODULE CorrectedSoleReferee ------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with a     *)
(* SINGLE REFEREE voter — V = 1, and the voter is NOT on the route         *)
(* (Referees == Voters \ Participants).  Part of the 13.22 breadth sweep.  *)
(*                                                                         *)
(* Ring A-B-C, Voters = {R} (a non-participant referee, reachable to and   *)
(* from every node via Peers), C byzantine, plain strict majority (1/2),   *)
(* no crashes, no message loss, no honest refusal, deadline beyond the     *)
(* tick horizon.  RefusalRule = "corrected".                               *)
(*                                                                         *)
(* The degenerate-majority edge: with Cardinality(Voters) = 1 the counts   *)
(* are CommitNeed = VoidNeed = 1, so SettlesCommit(count) and              *)
(* SettlesVoid(count) are both count >= 1.  The referee's lone C commits   *)
(* and its lone NC voids; there is no "majority of zero" (SettlesVoid(0)   *)
(* is FALSE since VoidNeed >= 1).  An honest referee signs at most one     *)
(* vote face, so commit and void can never coexist — Atomicity is expected *)
(* to hold with a single decision-maker.                                   *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).  *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes — each is a deliberately FALSE "invariant", checked from a
   scratch .cfg (not this config's own .cfg), whose violation trace WITNESSES
   that the outcome is reachable: the referee really receives the promises
   and its vote really reaches and settles participants.  A probe that
   PASSES means the config is vacuously safe (nothing settles) — itself a
   finding.  They gate nothing in the checked run. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
