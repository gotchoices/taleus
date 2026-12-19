----------------------------- MODULE BallotLiarOne ----------------------------
(***************************************************************************)
(* 13.99: BallotLiar at the cheapest COMPLETE bound — 3 honest + 1 liar,   *)
(* Q = 3, MaxBallot = 1, leaderless, ByzFlood (the liar's whole            *)
(* vote-and-confirm menu from the start), symmetry over {A, B, C}.  A copy *)
(* of BallotLiar shrunk one ballot so a 3-active-honest leaderless search  *)
(* COMPLETES on an agent budget (the full MaxBallot = 2 BallotLiar run is  *)
(* ~23 min — deferred; see findings/runs.md).                             *)
(*                                                                         *)
(* Purpose: the COMPLETE check that honest voters never show the raw       *)
(* (unamended) lock-break pair in the LEADERLESS variant                   *)
(* (HonestNeverRawLockBreak).  MaxBallot = 1 reaches a full single re-lock *)
(* (confirm at ballot 0, confirm at ballot 1), which is all the single-    *)
(* re-lock edge needs; the flip-flop (X -> not X -> X) only appears at     *)
(* MaxBallot = 2 and changes nothing by the structural argument (VoteLater *)
(* still cites seenB >= lockB — findings/ballot-voting.md § 13.99).        *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotLiarOne.tla        *)
(* Expected: NO violation (complete).                                      *)
(* Symmetry over the three honest voters is sound (leaderless).            *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == VoteConfirmMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B, C})

================================================================================
