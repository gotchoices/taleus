----------------------------- MODULE TimekeeperLiar ---------------------------
(***************************************************************************)
(* A GROUP OF TIMEKEEPERS in place of the single timekeeper referee        *)
(* (13.93, Half 1): Ballot.tla read as timekeeping.  The voters are four   *)
(* TIMEKEEPERS for one lift whose payee alone commits (the payee-decides   *)
(* candidate, findings/payee-decides.md § 13.4891); the ballot machinery   *)
(* produces the receipt or the expired BY QUORUM instead of by one         *)
(* referee's signature:                                                    *)
(*                                                                         *)
(*   evidence            = the payee's commit exists                       *)
(*   hasEvidence[w]      = timekeeper w has seen the payee's commit        *)
(*   gaveUp[w]           = w's own deadline passed without seeing it       *)
(*   vote yes / no       = "I saw the commit in time" / "my deadline       *)
(*                         passed" — the receipt side / the expired side   *)
(*   yes certificate     = the RECEIPT (Q counted confirms)                *)
(*   no certificate      = the EXPIRED (Q counted confirms)                *)
(*                                                                         *)
(* Under this reading the three invariants checked here say exactly what   *)
(* the single-referee design could not deliver (its measured weaknesses,   *)
(* § 13.4891/13.4892):                                                     *)
(*   Agreement    — receipt and expired never both exist (the frozen-      *)
(*                  unwind theft's precondition is unreachable);           *)
(*   Validity     — a receipt exists only if the payee committed (no       *)
(*                  blind receipt);                                        *)
(*   VoidHasCause — an expired needs at least Q - |Byz| = 2 honest         *)
(*                  timekeepers' own deadlines to have passed (one liar    *)
(*                  cannot sign a bogus expired alone — the                *)
(*                  PayeeRefereeAbuse attack gone).                        *)
(*                                                                         *)
(* Carrier: 3 honest + 1 liar, Q = 3, PROPOSER variant (the variant 13.92  *)
(* showed bounds a liar's stalling, so the one a deployment would run),    *)
(* the liar proposing ballot 1, ByzFlood over the liar's FULL menu         *)
(* (proposals included) — the maximal adversary at this size.              *)
(* MaxBallot = 1 so the search COMPLETES on an agent budget; the same      *)
(* carrier at MaxBallot = 2 is BallotLiarProposer (bounded + simulation,   *)
(* SafetyAll — a superset of the three invariants here), and the           *)
(* leaderless MaxBallot = 2 headline BallotLiar is COMPLETE.  NO symmetry  *)
(* (the rotation orders the voters).                                       *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc TimekeeperLiar.tla       *)
(* Expected: NO violation.                                                 *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>   \* the liar proposes ballot 1
ByzMenuValue  == FullMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

================================================================================
