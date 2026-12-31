------------------------- MODULE LiveBallotDarkQuorum -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 4: more silent voters than the budget      *)
(* allows stall the lift for everyone — lift-model C6 unchanged.  2 honest *)
(* + 2 dark, Q = 3, leaderless, SyncFrom = 1, MaxBallot = 2: no vote       *)
(* quorum can ever form (at most 2 votes per value per ballot), so no      *)
(* ballot ever decides and the two live voters walk the ballots to the     *)
(* bound and stop.                                                         *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotDarkQuorum.tla                                    *)
(* Expected: Terminates VIOLATED (the stall is genuine: every live guard   *)
(* waits only on live voters, so the dark pair blocks quorums, not the     *)
(* machinery).  Safety invariants must HOLD alongside.                     *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {}
DarkValue   == {C, D}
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
