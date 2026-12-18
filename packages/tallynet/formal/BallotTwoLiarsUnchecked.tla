----------------------- MODULE BallotTwoLiarsUnchecked ------------------------
(***************************************************************************)
(* Control — what the citation check buys: 2 honest + 2 liars, Q = 3,      *)
(* MaxBallot = 1, leaderless, flood, CountUnjustified = TRUE (every vote   *)
(* and confirm counts whatever it cites).  The liar menu holds NEITHER a   *)
(* same-slot double NOR a lock-break pair:                                 *)
(*   { vote(0, yes, -1), confirm(0, yes), vote(1, no, 0), confirm(1, no) } *)
(* — the ballot-1 no vote cites pol = 0, a NO quorum at ballot 0 that      *)
(* NEVER EXISTS (it is not < 0, so beside confirm(0, yes) it is not fault  *)
(* (b); and one vote per slot, so no fault (a)).  With the citation        *)
(* unchecked those votes count anyway: Agreement FAILS and the split       *)
(* leaves NO pair of signatures that proves a fault — SplitAttributable    *)
(* FAILS too.  The same menu with the citation checked is                  *)
(* BallotTwoLiarsChecked, where Agreement HOLDS.                           *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotTwoLiarsUnchecked.tla*)
(* Expected: SplitAttributable VIOLATED (and Agreement VIOLATED, from      *)
(* scratch-BallotUncheckedSplit.cfg).                                      *)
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
CountUnjustifiedValue == TRUE

SymValue == Permutations({A, B}) \cup Permutations({C, D})

================================================================================
