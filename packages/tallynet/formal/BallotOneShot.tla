---------------------------- MODULE BallotOneShot -----------------------------
(***************************************************************************)
(* Control: 4 honest voters, Q = 3, MaxBallot = 0, leaderless.  With one   *)
(* ballot the rule collapses to the hardened one-vote rule of the          *)
(* voting-rules study: CommitNeed = VoidNeed = 3 over N = 4, sum 6 =       *)
(* N + 2, so by voting-rules bound 3 a full honest turnout can stalemate   *)
(* (2 yes / 2 no, neither side at 3, and with MaxBallot = 0 no later       *)
(* ballot exists to resolve it) — the probe exhibits the stalemate state.  *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotOneShot.tla        *)
(* Expected: NO violation (complete).  Non-vacuity:                        *)
(* scratch-BallotOneShotStalemate.cfg (ProbeNoOneShotStalemate VIOLATED).  *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 0
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE

SymValue == Permutations(VotersValue)

================================================================================
