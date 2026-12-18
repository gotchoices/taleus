-------------------------- MODULE LocalConfirmRaceA ---------------------------
(***************************************************************************)
(* Local lift L2a, THE CLASH PRICED (13.48963): LocalConfirmPaid's exact   *)
(* constants with the CAPACITY PROBE LAYER ARMED (AllowLift2L <- TRUE) —   *)
(* the overlift question.  A release frees the giver's reserved capacity   *)
(* (H1); the freed room is reused by the abstract second lift (Promise2L / *)
(* Commit2L, SilenceOverlift's lift2 adapted — both promise arms carry     *)
(* the honest capacity-discipline guard, so nobody signs past BoundL       *)
(* against what it can see); then the confirmation arrives and the         *)
(* released chit RE-ASSERTS — the re-taken value stacks on the reused      *)
(* slot and the honest giver sits past its own per-partner limit:          *)
(* ReservedL = BoundL + 1, the in-model worst (Exposure1L <= 1 and         *)
(* Exposure2L <= 1, so BoundL + 1 is also the ceiling — argument, not      *)
(* just the witnessed trace).                                              *)
(*                                                                         *)
(* Expected (checked): the Paid holding set (minus ProbeNoLift2L, plus     *)
(* OverliftShapeL and Lift2MonotoneL) HOLDS — in particular               *)
(* OverliftShapeL: the ONLY road past BoundL is a re-assertion stacked on  *)
(* a reused slot, i.e. the overlift needs the clash, not mere honest       *)
(* over-promising.  NoOverliftL-equivalent ProbeNoOverliftL is             *)
(* deliberately OFF this holding set: scratch-LocalOverliftProbe violates  *)
(* it (the witness trace carries the worst excess).  Contrast              *)
(* LocalConfirmRaceB, where the same armed lift2 CANNOT overlift           *)
(* (ProbeNoOverliftL positive there): no reassert exists to re-take the    *)
(* freed room.                                                             *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConfirmRaceA.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire + Grace <= TimeLimit: window open
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

ConfirmRaceValue  == "L2a"
AllowLift2Value   == TRUE          \* the overlift probe layer, armed

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
