--------------------------- MODULE BallotThinQuorum ---------------------------
(***************************************************************************)
(* Control: 2 honest + 1 liar, Q = 2 over N = 3, MaxBallot = 1,            *)
(* leaderless, flood.  Yes and no quorums of 2 over 3 voters overlap in    *)
(* exactly one voter — the liar — so Agreement must FAIL (the ballots and  *)
(* the citation cannot repair a quorum rule below the intersection bound;  *)
(* voting-rules bound 2: 2Q - N = 1, tolerates f = 0).                     *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotThinQuorum.tla     *)
(* Expected: Agreement VIOLATED.                                           *)
(* Symmetry over the two honest voters is sound (leaderless).              *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C

VotersValue == {A, B, C}
ByzValue    == {C}
DarkValue   == {}
QValue      == 2
MaxBallotValue == 1
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == VoteConfirmMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B})

================================================================================
