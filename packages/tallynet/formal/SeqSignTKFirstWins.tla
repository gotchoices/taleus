--------------------------- MODULE SeqSignTKFirstWins --------------------------
(***************************************************************************)
(* Model B + A2 WITHOUT a reconciliation rule: identical to                *)
(* SeqSignTimekeeper except ChainWins = FALSE — every lock is first-wins   *)
(* and RefinalizeS never fires.  EXPECTED TO FAIL Atomicity: the withheld  *)
(* complete chain and the timekeeper's deadline NC race, one honest party  *)
(* locks void, another locks commit off the late chain, and nothing can    *)
(* ever reconcile them — the split is PERMANENT.  The violation trace is   *)
(* the finding (the cost of bounding the wait without making void          *)
(* provisional), mirroring how the current-rule configs record their       *)
(* expected splits.                                                        *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc SeqSignTKFirstWins.tla   *)
(* Expected: Atomicity VIOLATED (the witness trace is the record).         *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {R}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 0
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ChainWinsValue == FALSE

ASSUME TallyEdges = {{A, B}, {B, C}}

================================================================================
