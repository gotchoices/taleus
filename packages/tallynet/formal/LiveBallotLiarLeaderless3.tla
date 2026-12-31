---------------------- MODULE LiveBallotLiarLeaderless3 -----------------------
(***************************************************************************)
(* LiveBallotLiarLeaderless one ballot longer: MaxBallot = 3, the liar's   *)
(* alternating menu extended by one vote — vote(2, yes, 0), which counts   *)
(* once the ballot-0 yes quorum exists (a justified citation; still no     *)
(* same-slot double, still no confirm).  Shows the hypothesis-2 pattern    *)
(* repeats at the next ballot: the bound, not the protocol, is what ends   *)
(* the trace.  The unbounded case is ARGUED from the repeating step (see   *)
(* findings/ballot-voting.md § liveness).                                  *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotLiarLeaderless3.tla                               *)
(* Expected: Terminates VIOLATED, same shape, one ballot longer.           *)
(* AllLiarVotesCount is NOT checked here: vote(2, yes, 0) may legally be   *)
(* signed before its cited quorum exists (it counts later) — the           *)
(* every-liar-vote-counts claim is read off the stall trace instead.       *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 3
UseProposerValue == FALSE
VoterSeqValue == <<A>>
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   VoteFact(D, 1, "no", -1),
                   VoteFact(D, 2, "yes", 0) }
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
