---------------------------- MODULE LiveBallotDark ----------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 1 (silent half): 3 honest active + 1 dark  *)
(* (silent forever), Q = 3, leaderless, SyncFrom = 1, MaxBallot = 2.  One  *)
(* silent voter leaves exactly Q live honest voters, so every quorum needs *)
(* all three — and the lift must still always finish (where the one-vote   *)
(* rule's needed-voter silence stalled it forever, LiveBreakSilent).       *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotDark.tla       *)
(* Expected: Terminates HOLDS.  Non-vacuity:                               *)
(* scratch-LiveBallotDark{Yes,No,DivideNo}.cfg (a late YES after a divide  *)
(* is impossible here — a yes quorum needs all three actives at ballot 0,  *)
(* so a divided ballot 0 can only end void; arithmetic, not a run).        *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {}
DarkValue   == {D}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
