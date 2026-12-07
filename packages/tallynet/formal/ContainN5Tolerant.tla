----------------------- MODULE ContainN5Tolerant ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the CONTAINMENT sweep's       *)
(* hardened cell — the same N = 5 ring and equivocating voter as           *)
(* ContainN5Equiv, with the threshold hardened to tolerate f = 1.          *)
(*                                                                         *)
(* Ring A-B-C-D-E, Voters = Participants = {A,B,C,D,E}, Byzantine = {C},   *)
(* CommitNeed = 4 / VoidNeed = 3, RefusalRule = "corrected",               *)
(* AllowVoteEquiv = TRUE (f = 1).                                          *)
(*                                                                         *)
(* ByzNbhd = {B, C, D}; the ONE remote edge is {E, A} (RemoteEdges is      *)
(* constantly {{E, A}} on this topology).                                  *)
(*                                                                         *)
(* Expected outcome: NO violation — the sum CommitNeed + VoidNeed = 7 =    *)
(* N + 2 forces a quorum overlap of 2 > f = 1 (the 13.41 bound 2), so the  *)
(* lone equivocating voter cannot complete both quorums: no split, and     *)
(* Containment holds with it.  The price is the 13.41 headline's +1 of     *)
(* slack spent on tolerance: with sum >= N + 2 a full honest turnout can   *)
(* leave BOTH sides short (bound 3) — an honest stalemate, which is        *)
(* PENDING state and therefore allowed by Containment (and is C6's "stall  *)
(* for every participant" shape, here reachable without any voter          *)
(* majority misbehaving).  ProbeStalemate witnesses it.                    *)
(*                                                                         *)
(*   ./bin/tlc ContainN5Tolerant.tla                   (bounded BFS chunk) *)
(*   ./bin/tlc -simulate -depth 80 ContainN5Tolerant.tla                   *)
(* See README.md § Findings → 13.45 containment sweep.                     *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 4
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

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs in -simulate; a violation
   witnesses that the REMOTE edge {E,A}'s endpoints really settle under the
   hardened rule — so the green Containment is not vacuously green. *)
ProbeRemoteCommit == ~(decision[A] = "commit" /\ decision[E] = "commit")
ProbeRemoteVoid   == ~(decision[A] = "void"   /\ decision[E] = "void")

(* Does node n hold a vote face from every honest voter? *)
NodeSeesAllHonestVotes(n) ==
    \A v \in (Voters \ Byzantine) :
        \E s \in held[n] : s.signer = v /\ s.face \in {"C", "NC"}

(* The C13 stalemate probe (as CorrectedAsymmetric.tla): a node holds the
   complete promise set and a vote from every honest voter, yet neither
   tally reaches its need — the documented price of hardening to
   CommitNeed + VoidNeed = N + 2 to tolerate f = 1. *)
ProbeStalemate ==
    \A n \in Nodes :
        ~( PromiseComplete(held[n])
           /\ NodeSeesAllHonestVotes(n)
           /\ CommitCount(held[n]) < CommitNeed
           /\ VoidCount(held[n])   < VoidNeed )

==============================================================================
