---------------------------- MODULE BallotDarkLiar ----------------------------
(***************************************************************************)
(* 2 honest active + 1 dark (honest, never acts) + 1 liar, Q = 3,          *)
(* MaxBallot = 2, leaderless, flood.  With the dark voter silent no        *)
(* quorum can form without BOTH active honest voters, so safety is         *)
(* expected to hold (whether the lift then finishes is the liveness        *)
(* ticket's question, not this one's).                                     *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotDarkLiar.tla       *)
(* Expected: NO violation.                                                 *)
(* Symmetry over the two active honest voters is sound (leaderless).       *)
(*                                                                         *)
(* 13.99: this is the cheap COMPLETE MaxBallot = 2 leaderless carrier, so   *)
(* it also checks HonestNeverRawLockBreak — no honest voter shows the raw   *)
(* (unamended) lock-break pair at the raised bound (dark voters never sign, *)
(* so are never faulted).                                                  *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {C}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == VoteConfirmMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B})

================================================================================
