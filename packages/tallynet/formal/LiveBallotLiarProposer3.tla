---------------------- MODULE LiveBallotLiarProposer3 -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 3 AMENDED: one wasted honest-proposer      *)
(* ballot is the most this liar strategy buys — the NEXT timely ballot     *)
(* with an honest live proposer decides.  Same carrier as                  *)
(* LiveBallotLiarProposer (which shows the waste reaching the bound at     *)
(* MaxBallot = 2) one ballot longer: MaxBallot = 3, rotation               *)
(* <<D, A, B, C>> — the liar proposes ballot 1, honest A ballot 2 (the     *)
(* wasted one), honest B ballot 3.  Wasting ballot b needs the liar to     *)
(* complete a quorum for the value OPPOSITE the proposal, citable above    *)
(* the proposal's citation, between the proposal and the followers' votes; *)
(* after the ballot-2 waste the honest votes sit one yes against two no,   *)
(* so no such opposite quorum can ever complete again, and B's ballot-3    *)
(* proposal is followable by every lock.                                   *)
(*                                                                         *)
(* Checked as the invariant QuiescentDecided (the DAG + weak-fairness      *)
(* equivalence in LiveBallot.tla): the temporal search of the smaller      *)
(* MaxBallot = 2 graph already took an hour; the plain BFS completes.      *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotLiarProposer3.tla                                 *)
(* Expected: NO violation (Terminates HOLDS via the equivalence) —         *)
(* against this named-strategy menu.  HonestNeverBreaksLock deliberately   *)
(* absent (refuted on this carrier, see LiveBallotLiarProposer.tla).       *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 3
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   VoteFact(D, 1, "no", -1),
                   VoteFact(D, 2, "no", 1),
                   ProposeFact(D, 1, "yes", 0),
                   ProposeFact(D, 1, "no", -1) }
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
