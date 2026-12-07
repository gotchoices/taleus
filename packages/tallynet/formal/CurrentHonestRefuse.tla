------------------------ MODULE CurrentHonestRefuse -------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the refusal-split topology    *)
(* under the CURRENT rule with HONEST REFUSAL enabled (lift-model R21 /    *)
(* the originator abort) — more NPs in flight, more interleavings.         *)
(*                                                                         *)
(* Ring A-B-C, every participant a voter, C byzantine, plain strict        *)
(* majority (1/2), no crashes, no message loss, deadline beyond the tick   *)
(* horizon.  RefusalRule = "current", AllowHonestRefuse = TRUE.            *)
(*                                                                         *)
(* Expected outcome: VIOLATIONS — the equivocation split still exists      *)
(* (Atomicity), and the current rule voids on a lone NP with no NC cast,   *)
(* so VoidSafety is violated by construction.  TLC stops at whichever it   *)
(* reaches first; see README.md § Findings for the recorded trace.         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "current"
AllowHonestRefuseValue == TRUE
NetGCValue == FALSE            \* current-rule configs keep 13.1 semantics

==============================================================================
