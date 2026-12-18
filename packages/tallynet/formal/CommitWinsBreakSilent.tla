--------------------------- MODULE CommitWinsBreakSilent ----------------------
(***************************************************************************)
(* Commit-wins on the silent-deciding-voter case (13.487, stays-stuck      *)
(* sweep, the second unchanged-liveness cell): LiveBreakSilent's exact     *)
(* constants — ring A-B, Voters = Participants = {A, B}, Byzantine = {B}   *)
(* (a voter that may simply NEVER vote — byzantine actions have no         *)
(* fairness), unanimity CommitNeed = VoidNeed = 2, deadline live — with    *)
(* RefusalRule = "commitwins".                                             *)
(*                                                                         *)
(* Expected: PROPERTY Resolves STILL VIOLATED — the silent voter blocks    *)
(* both quorums forever (CommitCountCW <= 1 < 2 and VoidCountCW <= 1 < 2   *)
(* with only A's ballot ever cast), so no proof of either outcome forms    *)
(* and commit-wins has nothing to flip.  Same lasso as LiveBreakSilent;    *)
(* C13's no-majority exclusion (and C6's voter-majority stall) hold under  *)
(* commit-wins verbatim.  The lasso is the WITNESS, not a bug.             *)
(*                                                                         *)
(* Liveness discipline: model-checking mode only, NO CONSTRAINT.  Run:     *)
(*   ./bin/tlc CommitWinsBreakSilent.tla                                   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {B}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

==============================================================================
