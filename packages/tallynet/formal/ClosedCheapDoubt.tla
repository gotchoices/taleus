---------------------------- MODULE ClosedCheapDoubt --------------------------
(***************************************************************************)
(* Model C "cheap doubt": the closed step is OPTIONAL, so a single withheld *)
(* closed leaves the void PROVISIONAL FOREVER — AllSignedClosed can never   *)
(* complete, so no node's view ever reaches VoidFinal and the void can      *)
(* never be declared final.  The cost to the bad actor is one withheld      *)
(* signature (doing nothing); who can cause it is any single participant.   *)
(*                                                                         *)
(* Carrier: ring A-B, Voters = {A, B}, both honest, CommitNeed = VoidNeed   *)
(* = 1, deadline live, B CRASHABLE (Crashed = {B}).  The race that strands  *)
(* the lift: both deadline-vote NC and lock void; A signs closed; B crashes *)
(* before signing closed.  AllSignedClosed needs CL_B, which never comes —  *)
(* A's closed is a promise of a finality that never arrives.                *)
(* ProbeNoProvForever (scratch-ClosedCheapDoubt) witnesses the stranded     *)
(* state; terminality is structural (B in down takes no further action).    *)
(*                                                                         *)
(* C9 (silence vs refusal indistinguishable): a crashed B and a byzantine B *)
(* that simply never signs closed leave the IDENTICAL record — there is no  *)
(* attributable cause of the provisional state (no signed proof of a        *)
(* withhold), argued, the SeqSign.tla crash/withhold duality.               *)
(*                                                                         *)
(* The safety set still holds here (nothing is wrongly flipped or closed).  *)
(* ClosureOutranksDouble irrelevant (no equivocation); set TRUE.  Small     *)
(* carrier, aim exhaustive.  Run:                                           *)
(*   ./bin/tlc ClosedCheapDoubt.tla                                         *)
(*   ./bin/tlc -config scratch-ClosedCheapDoubt.cfg ClosedCheapDoubt.tla    *)
(***************************************************************************)

EXTENDS ClosedStep, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {B}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ClosureOutranksDoubleValue == TRUE

ASSUME TallyEdges = {{A, B}}

===============================================================================
