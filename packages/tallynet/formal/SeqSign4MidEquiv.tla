---------------------------- MODULE SeqSign4MidEquiv ---------------------------
(***************************************************************************)
(* Model B, a NON-LAST slot equivocates: ring <<A, B, C, D>>, Byzantine =  *)
(* {B} (slot 2).  B may sign two content-distinct slot-2 links; the honest *)
(* successor C extends exactly ONE of them (SignLink: at most one link     *)
(* ever), so at most one chain can ever ground a slot-4 head — THE HONEST  *)
(* SUCCESSOR IS THE FIREWALL, and NoTwoChains is expected to HOLD here,    *)
(* with the equivocator's double really produced                           *)
(* (scratch-SeqSign4MidDouble.cfg witnesses HasDouble at slot 2, so the    *)
(* green is not vacuous).                                                  *)
(*                                                                         *)
(* Byzantine-carrier budget: bounded + simulation (stream + checkpoint).   *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -fpmem 0.4 -metadir /var/tmp/tlc/ss4me -checkpoint 4 \      *)
(*       SeqSign4MidEquiv.tla 2>&1 | tee /tmp/ss4me.log                    *)
(*   ./bin/tlc -simulate -depth 60 SeqSign4MidEquiv.tla    (second leg)    *)
(* Expected: NO violation (bounded + simulation).                          *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A}          \* dummy; no vote can occur (Expire > TimeLimit)
ByzantineValue == {B}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ChainWinsValue == FALSE

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, A}}

================================================================================
