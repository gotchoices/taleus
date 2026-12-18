----------------------- MODULE LiveBallotLiarProposer -------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 3 — REFUTED AS STATED: the ticket expected *)
(* the first timely ballot with an honest live proposer to decide.  It     *)
(* does not: the liar can WASTE it.  3 honest + 1 liar, Q = 3,             *)
(* SyncFrom = 1, MaxBallot = 2, rotation <<D, A, B, C>>: the LIAR proposes *)
(* ballot 1, an honest voter (A) proposes ballot 2.  The waste: the liar   *)
(* lets A propose from the then-highest quorum (the ballot-0 yes quorum    *)
(* the liar completed early), then immediately completes a no quorum at    *)
(* ballot 1 from the two honest timeout votes there; the other two voters  *)
(* confirm it and lock ABOVE the proposal's citation, so they cannot       *)
(* follow A's proposal and fall back to their lock votes — ballot 2 ends   *)
(* one yes against two no, no quorum, and the bound is reached undecided.  *)
(* The NEXT honest-proposer ballot proposes from the new highest quorum    *)
(* and decides — checked at MaxBallot = 3 in LiveBallotLiarProposer3 (the  *)
(* amended hypothesis-3 carrier).                                          *)
(*                                                                         *)
(* The liar's menu is a NAMED STRATEGY (staged reveal, no flood): the two  *)
(* alternating leaderless-attack votes, a citing ballot-2 vote, and TWO    *)
(* ballot-1 proposals (a same-slot double — one justified-when-revealed-   *)
(* late, one honestly shaped), covering the liar-proposer edge cases: sign *)
(* nothing, sign an unjustified proposal, sign two proposals.              *)
(*   vote(0, yes, -1), vote(1, no, -1), vote(2, no, 1),                    *)
(*   propose(1, yes, 0), propose(1, no, -1)                                *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotLiarProposer.tla                                  *)
(* Expected: Terminates VIOLATED — the wasted honest-proposer ballot       *)
(* reaches the bound undecided (a bound artifact plus a real one-ballot    *)
(* delay; the decide is at ballot 3, out of this config's reach).          *)
(* Non-vacuity:                                                            *)
(* scratch-LiveBallotProposer{Yes,No,DivideNo,LiarLock}.cfg — the last     *)
(* witnesses an honest lock formed in the liar-led ballot 1 while nothing  *)
(* is decided, so the Terminates verdict covers deciding PAST such a lock. *)
(*                                                                         *)
(* SIDE FINDING (13.92): this carrier REFUTES the 13.91 argued invariant   *)
(* HonestNeverBreaksLock — an honest voter that confirms two successive    *)
(* quorums (Confirm re-locks without a lock guard) and then follows a      *)
(* justified (no, -1) proposal admitted by the lock guard's lockV = x      *)
(* disjunct holds confirm(0, yes) beside vote(1, no, -1), the lock-break   *)
(* fault pair, while acting honestly.  Every step is a base-model action,  *)
(* so the witness is a reachable 13.91 state (the 13.91 proposer search    *)
(* checked SafetyAll, which never contained this invariant).  Agreement    *)
(* and the rest of SafetyAll are unaffected.  See                          *)
(* findings/ballot-voting.md § liveness, correction to the 13.91 record.   *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>   \* liar proposes ballot 1, honest A ballot 2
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
