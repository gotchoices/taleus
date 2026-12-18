-------------------------- MODULE LiveBallotLiarDark --------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 4 (mixed): 2 honest + 1 dark + 1 liar,     *)
(* Q = 3, PROPOSER variant, SyncFrom = 1, MaxBallot = 2.  One dark voter   *)
(* plus one liar is SAFE (the 13.91 BallotDarkLiar verdict carries over:   *)
(* the liar alone cannot complete anything) but over budget for FINISHING: *)
(* a quorum needs both honest voters AND the liar, and the liar owes       *)
(* nothing — the behaviour in which it stays silent stalls the lift.       *)
(*                                                                         *)
(* The rotation <<C, A, D, B>> makes the DARK voter the scheduled proposer *)
(* of ballot 1 (the edge case: a dark proposer is not live, so voters can  *)
(* time out of its ballot — the wait-for-proposal rule never deadlocks on  *)
(* it) and honest A the proposer of ballot 2.                              *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotLiarDark.tla   *)
(* Expected: Terminates VIOLATED (silent-liar lasso), safety invariants    *)
(* HOLD alongside — "safe" and "finishes" come apart exactly here.         *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {C}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<C, A, D, B>>   \* dark C proposes ballot 1, honest A ballot 2
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   VoteFact(D, 1, "no", -1) }
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
