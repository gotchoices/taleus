----------------------------- MODULE BallotHonest -----------------------------
(***************************************************************************)
(* Ballot voting, all honest: 4 voters, Q = 3, MaxBallot = 2, leaderless.  *)
(* The honest baseline: the deadline race alone (voters divided at ballot  *)
(* 0 by GiveUp timing) must never split the lift.  Aim: COMPLETE search.   *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotHonest.tla         *)
(* Expected: NO violation.  Non-vacuity: scratch-BallotHonest*.cfg          *)
(* (division then a late decision, the fast path, decided-but-unseen,      *)
(* MaxBallot undecided, yes-then-unlocked-no).                             *)
(* Symmetry over all four voters is sound: leaderless (VoterSeq unread),   *)
(* all voters interchangeable.                                             *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE

SymValue == Permutations(VotersValue)

================================================================================
