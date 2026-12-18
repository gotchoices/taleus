----------------------- MODULE ContainN5Promise -----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the CONTAINMENT sweep's       *)
(* baseline — promise equivocation only, on the smallest ring where        *)
(* containment is a property of its own.                                   *)
(*                                                                         *)
(* Ring A-B-C-D-E, Voters = Participants = {A,B,C,D,E}, Byzantine = {C},   *)
(* strict majority CommitNeed = VoidNeed = 3, RefusalRule = "corrected",   *)
(* AllowVoteEquiv = FALSE — ByzVoteEquivocate is gated OFF, so C (although *)
(* a voter) never signs any vote face: C equivocates its PROMISE only      *)
(* (ByzEquivocate, P and NP as separate messages).                         *)
(*                                                                         *)
(* Why N = 5: at N <= 4 every honest tally edge touches the byzantine node *)
(* or one of its two direct tally partners, so Containment collapses into  *)
(* Atomicity (RemoteEdges = {} — the vacuity trap noted at ByzNbhd).  Here *)
(* ByzNbhd = {B, C, D} and the ONE remote edge is {E, A}: TLC evaluates    *)
(* RemoteEdges per state, and on this topology it is constantly {{E, A}}.  *)
(*                                                                         *)
(* Expected outcome: NO violation — all six invariants hold (bounded BFS   *)
(* chunk + -simulate; the N = 5 ring is state-space heavy, exhaustive runs *)
(* deferred like the 13.22 sweep's).  Promise equivocation leaves pending/ *)
(* one-sided state only on C's own edges ({B,C}, {C,D}), never the remote  *)
(* {E,A}: the quorum-intersection bound CommitNeed + VoidNeed - N =        *)
(* 3 + 3 - 5 = 1 > f = 0 blocks any split at all, so Containment holds     *)
(* a fortiori.  Bears on C5 (held) and R20 (a refusal at worst stalls).    *)
(*                                                                         *)
(*   ./bin/tlc ContainN5Promise.tla                    (bounded BFS chunk) *)
(*   ./bin/tlc -simulate -depth 80 ContainN5Promise.tla                    *)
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
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Pin the containment topology (TLC checks ASSUMEs at startup): C's direct
   tally partners are B and D, and the ONE remote edge is {E, A}.  Guards
   against the N <= 4 vacuity trap noted at ByzNbhd in Settlement.tla. *)
ASSUME ByzNbhd = {B, C, D} /\ RemoteEdges = {{E, A}}

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the checked
   invariants can newly fail in a pruned suffix.  (Containment and
   EdgeContainment read only decision/edge, so the argument covers them
   unchanged.) *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs in -simulate; a violation
   witnesses that the REMOTE edge {E,A}'s endpoints really settle — so a
   green Containment is not vacuously green because nothing ever reaches
   E or A. *)
ProbeRemoteCommit == ~(decision[A] = "commit" /\ decision[E] = "commit")
ProbeRemoteVoid   == ~(decision[A] = "void"   /\ decision[E] = "void")

==============================================================================
