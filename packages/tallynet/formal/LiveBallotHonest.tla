--------------------------- MODULE LiveBallotHonest ---------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 1: 4 honest voters, Q = 3, leaderless,     *)
(* MaxBallot = 2, SyncFrom = 1 (every ballot from 1 up is timely).  The    *)
(* honest baseline: a divided ballot 0 — the deadline race that stalls the *)
(* hardened one-vote rule forever (LiveStalemate) — must always be         *)
(* resolved by a later ballot.                                             *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotHonest.tla     *)
(* Expected: Terminates HOLDS (complete — liveness needs the full graph).  *)
(* Non-vacuity: scratch-LiveBallotHonest{Yes,No,DivideYes,DivideNo}.cfg.   *)
(* NO symmetry (unsound under TLC liveness checking), NO flood, NO         *)
(* constraint.                                                             *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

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
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
