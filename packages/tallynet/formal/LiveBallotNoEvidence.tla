------------------------- MODULE LiveBallotNoEvidence -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 5: if the promise set never completes, the *)
(* lift ends VOID with no person involved.  3 honest + 1 liar, Q = 3,      *)
(* proposer variant (liar proposes ballot 1, honest A ballot 2),           *)
(* SyncFrom = 1, MaxBallot = 2, EvidenceMay = FALSE: the EvidenceAppears   *)
(* action is removed, so no honest voter can ever vote yes at ballot 0,    *)
(* no yes quorum can ever exist (the liar's lone yes vote is short of Q),  *)
(* and the only reachable decision is a no certificate — which fairness    *)
(* must actually deliver.                                                  *)
(*                                                                         *)
(* The liar's menu: its ballot-0 yes vote and both ballot-1 proposals (the *)
(* yes one cites a quorum that can never exist, so it is never justified   *)
(* and never followed).                                                    *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc LiveBallotNoEvidence.tla *)
(* Expected: EventuallyVoid (<>Decided("no")) HOLDS — and therefore        *)
(* Terminates too (checked alongside).                                     *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   ProposeFact(D, 1, "yes", 0),
                   ProposeFact(D, 1, "no", -1) }
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == FALSE     \* the promise set never completes

================================================================================
