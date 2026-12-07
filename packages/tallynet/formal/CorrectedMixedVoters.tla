------------------------ MODULE CorrectedMixedVoters -------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with a     *)
(* MIXED voter set — V = 2: one participant-voter (A, on the route) and    *)
(* one referee (R, off the route).  Part of the 13.22 breadth sweep.       *)
(*                                                                         *)
(* Ring A-B-C, Voters = {A, R}, C byzantine, plain strict majority (1/2),  *)
(* no crashes, no message loss, no honest refusal, deadline beyond the     *)
(* tick horizon.  RefusalRule = "corrected".                               *)
(*                                                                         *)
(* The V = 2 edge: the symmetric majority counts are CommitNeed =          *)
(* VoidNeed = 2 — unanimity.  A 1-commit / 1-void vote split settles       *)
(* NEITHER way: SettlesCommit(1) and SettlesVoid(1) are FALSE (1 < 2), so  *)
(* the lift stays pending — a stall, not a safety violation.  The checked  *)
(* run proving all four invariants over the full graph covers every such   *)
(* 1-1 state; ProbeNoMixedVotes below witnesses that 1-1 states are        *)
(* actually reached.                                                       *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).  *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, R}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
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

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation trace witnesses the
   outcome is reachable.  ProbeNoMixedVotes' violation witnesses a reachable
   state where some node holds both a C and an NC — with two honest voters
   each signing at most one vote face, that is exactly the 1-1 split. *)
ProbeNoCommit     == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid       == \A n \in Participants : decision[n] # "void"
ProbeNoMixedVotes == \A n \in Nodes : Cset(held[n]) = {} \/ NCset(held[n]) = {}

==============================================================================
