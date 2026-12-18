----------------------- MODULE SettlementRefusalSplit -----------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the REFUSAL SPLIT witness.    *)
(*                                                                         *)
(* Ring A-B-C, every participant a voter, C byzantine, plain strict        *)
(* majority (1/2), no crashes, no message loss, deadline beyond the tick   *)
(* horizon so deadline voids stay quiescent — the refusal split is a       *)
(* pre-deadline safety violation, so keeping timeouts quiescent bounds the *)
(* state space without hiding the bug.                                     *)
(*                                                                         *)
(* TLC configs cannot express tuples, so the route constants are defined   *)
(* here and substituted via <- in SettlementRefusalSplit.cfg (the pattern  *)
(* of DSR's LiftsExample.tla).                                             *)
(*                                                                         *)
(* Expected outcome: TLC FINDS an Atomicity violation (see README.md).     *)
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
AllowHonestRefuseValue == FALSE
NetGCValue == FALSE            \* exact 13.1 semantics: no message GC

==============================================================================
