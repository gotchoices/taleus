---------------------------- MODULE CommitWinsStalemate -----------------------
(***************************************************************************)
(* Commit-wins on the honest deadline-race stalemate (13.487, stays-stuck  *)
(* sweep, the unchanged-liveness cell): LiveStalemate's exact constants —  *)
(* ring A-B, Voters = Participants = {A, B}, NO byzantine node, unanimity  *)
(* CommitNeed = VoidNeed = 2 (sum N + 2, hardened past the 13.41 sweet     *)
(* spot), deadline live — with RefusalRule = "commitwins".                 *)
(*                                                                         *)
(* Expected: PROPERTY Resolves STILL VIOLATED, with the SAME lasso as      *)
(* under the corrected rule — A votes C on the complete promise set, B     *)
(* deadline-votes NC; full honest turnout, CommitCountCW = 1 < 2,          *)
(* VoidCountCW = 1 < 2; pending forever.  Commit-wins changes what happens *)
(* once a deciding commit quorum EXISTS; in a genuine honest tie no quorum *)
(* ever forms on either side, so there is nothing to privilege and nothing *)
(* to flip.  The lasso is the WITNESS (C13's stalemate exclusion holds     *)
(* under commit-wins verbatim), not a bug — exactly as in LiveStalemate.   *)
(* Together with CommitWinsConverge (same topology and race, rule at the   *)
(* non-exclusive (1,1)) this pins the boundary: commit-wins un-sticks      *)
(* SPLITS, never TIES.                                                     *)
(*                                                                         *)
(* Liveness discipline: model-checking mode only, NO CONSTRAINT.  The four *)
(* safety invariants are sound to keep here (no voter equivocates and the  *)
(* rule is exclusive, so no flip and no transient split can arise:         *)
(* 2 + 2 = 4 > 2 + 0).  Run:                                               *)
(*   ./bin/tlc CommitWinsStalemate.tla                                     *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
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
