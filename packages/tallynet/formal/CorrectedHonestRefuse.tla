----------------------- MODULE CorrectedHonestRefuse ------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the refusal-split topology    *)
(* under the CORRECTED rule with HONEST REFUSAL enabled — the corrected    *)
(* rule must hold with more NPs in flight and more interleavings.          *)
(*                                                                         *)
(* Ring A-B-C, every participant a voter, C byzantine, plain strict        *)
(* majority (1/2), no crashes, no message loss, deadline beyond the tick   *)
(* horizon.  RefusalRule = "corrected", AllowHonestRefuse = TRUE.          *)
(*                                                                         *)
(* Expected outcome: NO violation.  The exhaustive run is a multi-hour     *)
(* batch job; a deep bounded run (424 M distinct states, all of depth<=20) *)
(* found none, and the exhaustive finish is deferred out-of-band — see     *)
(* README.md § Findings for the result and the exact resume command.       *)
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
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == TRUE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen (only
   Finalize writes them and it needs a pending honest decision), held only
   grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix.  TLC still checks the
   invariants on every generated state, including the frontier itself. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

==============================================================================
