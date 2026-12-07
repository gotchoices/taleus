--------------------- MODULE CorrectedSoleRefereeEquiv ----------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with a     *)
(* SINGLE REFEREE voter that is BYZANTINE and equivocates its vote —        *)
(* V = 1, f = 1.  Part of the 13.41 voting-rules sweep; the vote-          *)
(* equivocation counterpart of CorrectedSoleReferee.                       *)
(*                                                                         *)
(* Ring A-B-C (all three participants HONEST and promising), Voters = {R}  *)
(* with Byzantine = {R}: the lone referee is the equivocating voter        *)
(* (AllowVoteEquiv = TRUE).  CommitNeed = VoidNeed = 1.  No byzantine       *)
(* participant, so no promise equivocation — the split is driven by the    *)
(* lone voter's vote equivocation ALONE.  RefusalRule = "corrected".       *)
(*                                                                         *)
(* Why it splits (f = 1 exceeds the tolerance bound                        *)
(* CommitNeed + VoidNeed - V - 1 = 1 + 1 - 1 - 1 = 0): R signs both C and  *)
(* NC and injects them as separate messages.  A sees the complete promise  *)
(* set and R's C (not its NC) => CommitCount = 1 >= 1 => A locks COMMIT;    *)
(* B sees R's NC (not its C) => VoidCount = 1 >= 1 => B locks VOID.  One    *)
(* equivocating voter, which here is the ONLY voter, splits the two honest *)
(* participants on their shared tally edge.                                *)
(*                                                                         *)
(* This is the single-point-of-trust shape (lift-model C6/C7): the lone    *)
(* voter decides, and a lone byzantine voter splits.                       *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED (and EdgeAtomicity, on the honest  *)
(* A-B edge).  Found in seconds by simulation:                            *)
(*   ./bin/tlc -simulate -depth 60 CorrectedSoleRefereeEquiv.tla           *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {R}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix.  (The checked run is a
   simulation; the constraint matters only if a BFS pass is attempted.) *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that both
   outcomes really settle participants, so the Atomicity violation is a real
   split. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
