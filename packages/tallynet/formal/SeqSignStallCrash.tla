---------------------------- MODULE SeqSignStallCrash --------------------------
(***************************************************************************)
(* Model B, the last signer CRASHES instead of withholding: honest ring    *)
(* <<A, B, C, D>>, Crashed = {D}.  The record this leaves — slots 1..3     *)
(* signed, no slot-4 link anywhere, lift pending forever — is the SAME     *)
(* record the byzantine withhold leaves (scratch-SeqSign4Stall on          *)
(* SeqSign4LastEquiv): no held set anywhere distinguishes a dark D from a  *)
(* silent D (lift-model C9).  The structural argument: a byzantine D that  *)
(* never fires ByzSignLink takes exactly the actions an honest-but-        *)
(* never-signing D takes (Push of what it holds, or nothing), and a        *)
(* crashed D stops Push too — but Push only re-offers facts others         *)
(* already produced, so the reachable HELD projections at the stall are    *)
(* identical; only liveness (which pure Model B does not claim) would      *)
(* separate them.  scratch-SeqSignCrashStall.cfg witnesses the stall on    *)
(* this carrier.                                                           *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -fpmem 0.4 -metadir /var/tmp/tlc/sssc SeqSignStallCrash.tla *)
(* Expected: NO violation.                                                 *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A}          \* dummy; no vote can occur (Expire > TimeLimit)
ByzantineValue == {}
CrashedValue   == {D}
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
