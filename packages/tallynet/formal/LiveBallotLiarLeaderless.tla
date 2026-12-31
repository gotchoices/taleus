---------------------- MODULE LiveBallotLiarLeaderless ------------------------
(***************************************************************************)
(* Liveness (13.92), hypothesis 2: in the LEADERLESS variant one lying     *)
(* voter can keep the lift undecided to the last ballot without ever       *)
(* signing two conflicting facts, with every vote it signs properly        *)
(* justified.  3 honest + 1 liar, Q = 3, SyncFrom = 1, MaxBallot = 2.      *)
(*                                                                         *)
(* The liar's menu is the NAMED STRATEGY the hypothesis describes — one    *)
(* vote per ballot, alternating values, each always-counting, no confirm:  *)
(*   vote(0, yes, -1), vote(1, no, -1)                                     *)
(* revealed through ByzSign (no fairness) at moments of its choosing.  The *)
(* expected shape: honest voters divide at ballot 0 (2 yes / 1 no); in     *)
(* each later ballot two honest voters vote the value of the quorum they   *)
(* hold, the liar then reveals the vote that completes a quorum for the    *)
(* OTHER value in the PREVIOUS ballot — too late for anyone to confirm it  *)
(* (everyone has left that ballot) — and the third honest voter, now       *)
(* obliged to see that newer quorum, votes the other value.  No ballot     *)
(* ever holds Q same-value votes, no confirm is ever signed, no            *)
(* certificate forms.                                                      *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc LiveBallotLiarLeaderless.tla                                *)
(* Expected: Terminates VIOLATED — undecided at the last ballot (MaxBallot *)
(* is a model bound, so TLC reports a terminal stutter, not an infinite    *)
(* run; LiveBallotLiarLeaderless3 shows the same pattern one ballot        *)
(* longer, and the unbounded case is argued from the repeating step).      *)
(* The invariants must all HOLD alongside: LiarNoFault (no same-slot       *)
(* double, no lock-break pair — the stall is unattributable, lift-model    *)
(* C9) and AllLiarVotesCount (sound as an invariant here: both menu votes  *)
(* always count).                                                          *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == FALSE
VoterSeqValue == <<A>>
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   VoteFact(D, 1, "no", -1) }
ByzFloodValue == FALSE        \* flood is UNSOUND under the live guards
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == TRUE

================================================================================
