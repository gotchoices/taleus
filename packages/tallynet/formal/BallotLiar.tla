------------------------------ MODULE BallotLiar ------------------------------
(***************************************************************************)
(* THE HEADLINE: 3 honest voters + 1 liar, Q = 3, MaxBallot = 2,           *)
(* leaderless, ByzFlood (the maximal adversary — the liar's whole          *)
(* vote-and-confirm menu, every pol included, exists from the start; see   *)
(* the flood soundness argument in Ballot.tla).  The hypothesis under      *)
(* test: with ballots, one lying voter can no longer split the lift even   *)
(* when the honest voters are divided by the deadline race — where the     *)
(* one-vote strict-majority rule splits (voting-rules bound 2:             *)
(* 2Q - N = 2 > f = 1 here, plus the lock/citation machinery across        *)
(* ballots, which the bounds do not cover).                                *)
(*                                                                         *)
(* Menu note: leaderless, so propose facts are omitted from the menu —     *)
(* they are inert here (no leaderless guard or counting rule reads them;   *)
(* see the MENU NOTE in Ballot.tla).                                       *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotLiar.tla           *)
(* Expected: NO violation.  Non-vacuity: scratch-BallotLiar*.cfg (the liar *)
(* counted in quorums on both sides; its citing votes left out, then       *)
(* counting once the cited quorum appears).                                *)
(* Symmetry over the three honest voters is sound (leaderless).            *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == VoteConfirmMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B, C})

================================================================================
