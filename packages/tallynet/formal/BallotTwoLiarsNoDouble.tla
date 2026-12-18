------------------------ MODULE BallotTwoLiarsNoDouble ------------------------
(***************************************************************************)
(* Over budget, no double signatures: 2 honest + 2 liars, Q = 3,           *)
(* MaxBallot = 1, leaderless, flood — but the ByzMenu holds NO same-slot   *)
(* double: each liar's menu is one vote and one confirm per ballot          *)
(*   { vote(0, yes, -1), confirm(0, yes), vote(1, no, -1), confirm(1, no) } *)
(* — the LOCK-BREAK strategy: confirm yes in ballot 0, then vote no in     *)
(* ballot 1 citing -1 (< 0).  Agreement must still FAIL (a split with no   *)
(* double signature anywhere — unlike the one-vote designs, where every    *)
(* split left one), and SplitAttributable must hold THROUGH FAULT (b)      *)
(* ONLY: the confirm/vote pair is the proof.                               *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotTwoLiarsNoDouble.tla*)
(* Expected: NO violation (SplitAttributable holds; Agreement's expected   *)
(* violation is scratch-BallotTwoLiarsNoDoubleSplit.cfg; the fault-(b)     *)
(* pair's reachability is scratch-BallotNoDoubleLockBreak.cfg).            *)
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
              VoteFact(w, 1, "no", -1),
              ConfirmFact(w, 1, "no") } : w \in ByzValue }
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B}) \cup Permutations({C, D})

================================================================================
