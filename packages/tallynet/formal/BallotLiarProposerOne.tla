------------------------- MODULE BallotLiarProposerOne ------------------------
(***************************************************************************)
(* The proposer carrier at MaxBallot = 1 (13.96): 3 honest + 1 liar,       *)
(* Q = 3, UseProposer, the LIAR proposing ballot 1 (rotation               *)
(* <<D, A, B, C>>), flooded FULL menu, proposals included — exactly        *)
(* BallotLiarProposer shrunk one ballot so the search COMPLETES on an      *)
(* agent budget (the same shrink TimekeeperLiar uses).                     *)
(*                                                                         *)
(* Purpose: the COMPLETE check of the 13.96 exculpation clause on the      *)
(* variant where an honest voter reaches the raw lock-break pair.  One     *)
(* ballot is enough: the honest witness confirms yes at ballot 0, re-locks *)
(* on a real no quorum at ballot 1 and follows the liar's justified        *)
(* (no, -1) proposal there — the raw pair, exculpated by the re-lock       *)
(* confirm (non-vacuity: scratch-BallotProposerExculpated.cfg).            *)
(*                                                                         *)
(* NO symmetry: the rotation orders the voters.                            *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotLiarProposerOne.tla *)
(* Expected: NO violation (TypeOK, SafetyAll, HonestNeverFaulted,          *)
(* SplitAttributableToLiar).                                               *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>   \* the liar proposes ballot 1
ByzMenuValue  == FullMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

================================================================================
