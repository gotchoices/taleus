------------------------ MODULE BallotTwoLiarsChecked -------------------------
(***************************************************************************)
(* The twin of BallotTwoLiarsUnchecked with the citation CHECKED           *)
(* (CountUnjustified = FALSE): the same two liars, the same menu —         *)
(*   { vote(0, yes, -1), confirm(0, yes), vote(1, no, 0), confirm(1, no) } *)
(* — whose ballot-1 no vote cites a no quorum at ballot 0 that never       *)
(* exists.  Checked, that vote never counts, the no quorum at ballot 1     *)
(* never reaches Q, and no honest voter can confirm no: two liars that     *)
(* sign neither fault cannot split the lift.  Agreement HOLDS.             *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotTwoLiarsChecked.tla *)
(* Expected: NO violation.                                                 *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {C, D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  ==
    UNION { { VoteFact(w, 0, "yes", -1),
              ConfirmFact(w, 0, "yes"),
              VoteFact(w, 1, "no", 0),
              ConfirmFact(w, 1, "no") } : w \in ByzValue }
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B}) \cup Permutations({C, D})

================================================================================
