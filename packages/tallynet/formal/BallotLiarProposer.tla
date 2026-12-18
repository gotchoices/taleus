-------------------------- MODULE BallotLiarProposer --------------------------
(***************************************************************************)
(* The proposer variant of the headline: 3 honest + 1 liar, Q = 3,         *)
(* MaxBallot = 2, UseProposer, the LIAR proposing ballot 1 (rotation       *)
(* <<D, A, B, C>>: ballot 1 -> D, ballot 2 -> A).  The liar's flooded menu *)
(* here is its FULL menu, proposals included — honest voters only follow a *)
(* justified proposal their lock permits, and fall back to their lock      *)
(* vote; a lying proposal (citing a quorum that does not exist, pol >= b,  *)
(* yes with pol = -1, or two proposals for one ballot) must not split the  *)
(* lift.                                                                   *)
(*                                                                         *)
(* NO symmetry: the rotation orders the voters.                            *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotLiarProposer.tla   *)
(* Expected: NO violation.  Non-vacuity: scratch-BallotProposer*.cfg (a    *)
(* proposal really followed; one really rejected over a lock).             *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>   \* the liar proposes ballot 1
ByzMenuValue  == FullMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

================================================================================
