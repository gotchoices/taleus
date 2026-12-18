---------------------------- MODULE LiveBallotThree ---------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 7: the voters are only the lift's own      *)
(* three participants and all three must agree — 3 honest, Q = 3           *)
(* (unanimity), leaderless, SyncFrom = 1, MaxBallot = 2.  Voting again in  *)
(* later ballots must still end the honest deadline stalemate that the     *)
(* one-vote unanimity rule stalls on forever (LiveStalemate): a yes needs  *)
(* all three at ballot 0, so a divided ballot 0 can only end void — but it *)
(* must END.                                                               *)
(*                                                                         *)
(* No 13.91 safety config has this shape (3 voters, Q = 3), so the safety  *)
(* set (Agreement, Validity, VoidHasCause inside SafetyAll, plus TypeOK    *)
(* and HonestNeverBreaksLock) is checked here as well, not only carried    *)
(* over.                                                                   *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotThree.tla      *)
(* Expected: Terminates HOLDS.  Non-vacuity:                               *)
(* scratch-LiveBallotThree{FastYes,DivideNo}.cfg — ballot 0 unanimous and  *)
(* deciding commit at once; ballot 0 divided and a later ballot deciding   *)
(* void.  (A late YES after a divide is impossible by arithmetic: a yes    *)
(* quorum needs all three at ballot 0.)                                    *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C

VotersValue == {A, B, C}
ByzValue    == {}
DarkValue   == {}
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
