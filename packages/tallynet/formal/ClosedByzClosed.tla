----------------------------- MODULE ClosedByzClosed --------------------------
(***************************************************************************)
(* Model C ungrounded-closed probe (A10's edge case): a closed signed when  *)
(* the signer's own set does NOT classify void.  The licence "requires:     *)
(* lift outcome = void" must reject it — confirm no honest validator        *)
(* accepts an ungrounded closed, i.e. a byzantine closed signature cannot   *)
(* manufacture finality on its own.                                         *)
(*                                                                         *)
(* Carrier: ring A-B, A BYZANTINE participant, Voters = {B} honest, (1,1),  *)
(* deadline live.  A signs closed via ByzSignClosed with no void basis      *)
(* (its held classifies pending) and injects it to B.  B deadline-votes NC, *)
(* locks void, signs closed grounded.                                       *)
(*                                                                         *)
(* What the probe shows (scratch-ClosedByzClosed, ProbeNoByzClosed          *)
(* violated): A's ungrounded closed really exists in honest B's view.  What *)
(* the safety set shows: an honest validator's VoidFinal requires the void  *)
(* BASIS (VoidBasis = a deciding NC count), so the ungrounded CL_A alone    *)
(* cannot freeze anything — VoidFinal holds here only because B's genuine   *)
(* NC supplies the basis (NoUngroundedFinality holds), i.e. the ungrounded  *)
(* closed can at most AGREE with a void the honest side already established, *)
(* never create one.  HonestClosedGrounded holds (it ranges over honest     *)
(* signers only; A's ungrounded closed does not violate it).                *)
(*                                                                         *)
(* ClosureOutranksDouble irrelevant (no vote equivocation); set TRUE.       *)
(* Small carrier, aim exhaustive.  Run:                                     *)
(*   ./bin/tlc ClosedByzClosed.tla                                          *)
(*   ./bin/tlc -config scratch-ClosedByzClosed.cfg ClosedByzClosed.tla      *)
(***************************************************************************)

EXTENDS ClosedStep, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {B}
ByzantineValue == {A}
CrashedValue   == {}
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
