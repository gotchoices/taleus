------------------------------- MODULE SeqSign4 -------------------------------
(***************************************************************************)
(* Model B on the honest 4-ring <<A, B, C, D>> — the zero-equivocator      *)
(* safety claim one size up from SeqSign3 (same pure-Model-B wiring: dummy *)
(* voter, Expire > TimeLimit, no void path).  Budgeted as a bounded run    *)
(* (stream + checkpoint); SeqSign3 is the complete-search leg.             *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -fpmem 0.4 -metadir /var/tmp/tlc/seqsign4 -checkpoint 4 \   *)
(*       SeqSign4.tla 2>&1 | tee /tmp/seqsign4.log                         *)
(* Expected: NO violation (bounded unless it finishes).                    *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A}          \* dummy; no vote can occur (Expire > TimeLimit)
ByzantineValue == {}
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
