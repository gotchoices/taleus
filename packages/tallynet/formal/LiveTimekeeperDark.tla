--------------------------- MODULE LiveTimekeeperDark -------------------------
(***************************************************************************)
(* 13.93, Half 1: ONE SILENT TIMEKEEPER STOPS NOTHING.  The single-referee *)
(* design's silent-referee weakness (PayeeRefereeSilent: the design        *)
(* degrades to plain payee-decides) priced what one silent party costs     *)
(* when it is the only timekeeper.  Here the group absorbs it: 3 honest    *)
(* timekeepers + 1 dark (silent forever), Q = 3, and the lift must still   *)
(* always finish (Terminates).                                             *)
(*                                                                         *)
(* PROPOSER variant with the DARK timekeeper the scheduled proposer of     *)
(* ballot 1 (rotation <<D, A, B, C>>) — the hardest seat to give the       *)
(* silent party: a dark proposer is not live, so the live guards let the   *)
(* honest voters time out of its ballot (the LiveBallotLiarDark            *)
(* dark-proposer edge case, here within the liveness budget: Q = 3 live    *)
(* honest voters remain).  SyncFrom = 1, MaxBallot = 2, EvidenceMay =      *)
(* TRUE (the payee may commit — late, or never).  Leaderless twin:         *)
(* LiveBallotDark (complete, 13.92).  No flood, no symmetry, no            *)
(* constraint.                                                             *)
(*                                                                         *)
(* HonestNeverBreaksLock is deliberately NOT checked: the 13.92 record     *)
(* shows it is not a sound invariant of the proposer variant (an honest    *)
(* voter that re-locks can strand its older confirm as half a lock-break   *)
(* pair — scratch-LiveBallotProposerLockBreakBase).                        *)
(*                                                                         *)
(* Run:  ./bin/tlc LiveTimekeeperDark.tla   (model-checking mode only).    *)
(* Expected: Terminates HOLDS.                                             *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {}
DarkValue   == {D}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>   \* the dark timekeeper proposes ballot 1
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
