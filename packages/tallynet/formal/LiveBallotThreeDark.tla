-------------------------- MODULE LiveBallotThreeDark -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 7 (the price): the three-participant lift  *)
(* with one silent participant — 2 honest + 1 dark, Q = 3 (unanimity),     *)
(* leaderless, SyncFrom = 1, MaxBallot = 2.  A quorum can never form, so   *)
(* one silent participant stalls the lift for everyone.  Together with     *)
(* LiveBallotThree this separates what later ballots buy: ending the       *)
(* honest deadline stalemate needs no outside voter; surviving a silence   *)
(* (or a liar) needs at least four voters — and trust in them.             *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotThreeDark.tla  *)
(* Expected: Terminates VIOLATED (the silent-participant lasso; the stall  *)
(* is genuine — live guards wait only on live voters).                     *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C

VotersValue == {A, B, C}
ByzValue    == {}
DarkValue   == {C}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
