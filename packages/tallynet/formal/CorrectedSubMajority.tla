----------------------- MODULE CorrectedSubMajority -------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule under a    *)
(* SUB-MAJORITY voting rule — CommitNeed = VoidNeed = 2 over V = 4 voters. *)
(* Part of the 13.41 voting-rules sweep.  This is the rule that FAILS the  *)
(* exclusivity bound, and it is NOT expressible through tallynet's         *)
(* settlesUnder (which imposes a strict-majority floor of 3 over 4); it    *)
(* needs the floor-free CommitNeed/VoidNeed counts (the 13.40 prereq).     *)
(*                                                                         *)
(* Ring A-B-C with C byzantine (equivocates its PROMISE, P and NP as       *)
(* separate messages), plus two referee voters R1, R2 — Voters =           *)
(* {A, B, R1, R2}, V = 4.  No vote equivocation (f = 0, AllowVoteEquiv =    *)
(* FALSE): the honest refusal race ALONE produces the split.               *)
(* RefusalRule = "corrected".                                              *)
(*                                                                         *)
(* Why it splits (exclusivity bound CommitNeed + VoidNeed > V FAILS:       *)
(* 2 + 2 = 4, not > 4):                                                     *)
(*   - A and R1 see the complete promise set (including C's P) and vote C; *)
(*     CommitCount reaches 2 => honest participant A locks COMMIT.          *)
(*   - B and R2 see C's NP before the complete promise set and RefuseVote  *)
(*     NC (R20's honest-voter behaviour); VoidCount reaches 2 => honest     *)
(*     participant B locks VOID.                                            *)
(* Two honest commit votes and two honest void votes coexist over four     *)
(* distinct voters — both quorums exist at once, and the honest            *)
(* participants A and B (sharing tally edge {A,B}) lock opposite outcomes. *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED (and EdgeAtomicity, on the honest  *)
(* A-B edge).  BFS is deep; found in seconds by simulation:                *)
(*   ./bin/tlc -simulate -depth 80 CorrectedSubMajority.tla                *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R1, R2

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, R1, R2}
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
   invariants can newly fail in a pruned suffix.  (The checked run is a
   simulation; the constraint matters only if a BFS pass is attempted.) *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that both
   outcomes really settle participants, so the Atomicity violation is a real
   split and not a vacuous one-sided artefact. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
