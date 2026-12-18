----------------------- MODULE ContainN5Equiv -------------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the CONTAINMENT sweep's       *)
(* headline — byzantine VOTE equivocation on the N = 5 ring under strict   *)
(* majority.                                                               *)
(*                                                                         *)
(* Ring A-B-C-D-E, Voters = Participants = {A,B,C,D,E}, Byzantine = {C},   *)
(* strict majority CommitNeed = VoidNeed = 3, RefusalRule = "corrected",   *)
(* AllowVoteEquiv = TRUE (the equivocating voter C — f = 1).               *)
(*                                                                         *)
(* ByzNbhd = {B, C, D}; the ONE remote edge is {E, A} (RemoteEdges is      *)
(* constantly {{E, A}} on this topology — see the vacuity trap at          *)
(* ByzNbhd).                                                               *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED and Containment VIOLATED.  The     *)
(* sum CommitNeed + VoidNeed = 6 = N + 1 gives a forced quorum overlap of  *)
(* 1 (the 13.41 bound 2), which tolerates f = 0 and splits at f = 1: when  *)
(* the refusal race splits the honest voters, C's two vote faces complete  *)
(* a commit quorum on one honest node and a void quorum on another.  The   *)
(* split's two endpoints are nondeterministic — ANY two honest nodes that  *)
(* assemble opposite quorums first — and a locking node can lie OUTSIDE    *)
(* ByzNbhd (a found witness: adjacent D locks commit on {C_D, C_E, C_C}    *)
(* while REMOTE A locks void on {NC_A, NC_B, NC_C}): one equivocating      *)
(* voter, a MINORITY of five, breaks containment at parties remote from    *)
(* it.                                                                     *)
(*                                                                         *)
(* The committed .cfg checks all six invariants, so a simulation stops at  *)
(* whichever of Atomicity/Containment its first bad trace trips (a         *)
(* byzantine-adjacent split trips Atomicity only).  To witness the         *)
(* Containment breach specifically, run a scratch .cfg whose INVARIANTS    *)
(* list is reduced to Containment (or EdgeContainment) so simulation       *)
(* searches past Atomicity-only splits.  BFS does not reach the split      *)
(* quickly at N = 5; run in simulation:                                    *)
(*   ./bin/tlc -simulate -depth 80 ContainN5Equiv.tla                      *)
(* See README.md § Findings → 13.45 containment sweep.                     *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 3
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Pin the containment topology (TLC checks ASSUMEs at startup): C's direct
   tally partners are B and D, and the ONE remote edge is {E, A}.  Guards
   against the N <= 4 vacuity trap noted at ByzNbhd in Settlement.tla. *)
ASSUME ByzNbhd = {B, C, D} /\ RemoteEdges = {{E, A}}

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla
   (matters only if a BFS pass is attempted; the checked run simulates). *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs in -simulate; a violation
   witnesses that the REMOTE edge {E,A}'s endpoints really settle. *)
ProbeRemoteCommit == ~(decision[A] = "commit" /\ decision[E] = "commit")
ProbeRemoteVoid   == ~(decision[A] = "void"   /\ decision[E] = "void")

==============================================================================
