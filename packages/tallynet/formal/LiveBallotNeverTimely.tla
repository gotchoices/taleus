------------------------ MODULE LiveBallotNeverTimely -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 6: with no timely ballot at all, nothing   *)
(* is guaranteed to finish — 3 honest voters, Q = 3, leaderless,           *)
(* MaxBallot = 1, SyncFrom = MaxBallot + 1 = 2 ("never").  Every live      *)
(* guard is vacuous, so voters free-run: they may rush the ballots without *)
(* observing the quorums that exist, end divided at the last ballot, and   *)
(* stop.  Safety is untouched (lift-model C11: no clock agreement is       *)
(* assumed anywhere); the invariants must hold alongside.                  *)
(*                                                                         *)
(* SHRUNK TWICE (the README shrink-don't-constrain rule).  The ticket's    *)
(* nominal carrier (4 honest, MaxBallot = 2) free-runs past 1.9 M distinct *)
(* states at depth 18 with the queue still growing, and at MaxBallot = 1   *)
(* still past 2.3 M — both beyond a liveness search on this box.  The      *)
(* stall needs only one later ballot and three voters, so the carrier is   *)
(* 3 honest, MaxBallot = 1; the hypothesis is unchanged.  The timeliness   *)
(* pair is now LiveBallotThree (same voters and rules, SyncFrom = 1,       *)
(* where Terminates HOLDS complete): timeliness is the one difference.     *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotNeverTimely.tla                                   *)
(* Expected: Terminates VIOLATED — e.g. all three vote yes at ballot 0     *)
(* (a yes quorum exists) but one voter advances and votes (no, -1) at      *)
(* ballot 1 without ever observing it; nobody confirms; divided at the     *)
(* last ballot forever.                                                    *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C

VotersValue == {A, B, C}
ByzValue    == {}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == FALSE
VoterSeqValue == <<A>>
ByzMenuValue  == {}
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 2            \* MaxBallot + 1: no ballot is ever timely
EvidenceMayValue == TRUE

================================================================================
