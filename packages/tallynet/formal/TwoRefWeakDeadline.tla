------------------------- MODULE TwoRefWeakDeadline -------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the TWO-REFEREE SUB-MAJORITY   *)
(* rule — V = 2, both voters off the route, CommitNeed = VoidNeed = 1 — and *)
(* the compelling two-referee case: a SPLIT with NO MALICE AT ALL, driven   *)
(* by an honest DEADLINE RACE.  Part of the 13.485 two-referee comparison.  *)
(*                                                                         *)
(* Ring A-B-C, all participants and both referees HONEST (Byzantine = {}),  *)
(* Voters = {R1, R2} (both off the route), CommitNeed = VoidNeed = 1,       *)
(* deadline LIVE (TimeLimit = 1, Expire = 1), no vote equivocation          *)
(* (AllowVoteEquiv = FALSE), no loss, no honest refusal.  RefusalRule =     *)
(* "corrected".                                                             *)
(*                                                                         *)
(* This is the N = 2 analogue of CorrectedSubMajority (bound 1 failing with *)
(* honest votes only): the sub-majority rule (CommitNeed + VoidNeed = 2 =   *)
(* N, NOT > N) is NOT exclusive, so one C and one NC — cast by two honest   *)
(* voters — settle OPPOSITE sides.  The split needs no byzantine node:      *)
(*   - R1 sees the complete promise set and Vote's C;                       *)
(*   - R2, its own view still short of the complete set at the deadline,    *)
(*     DeadlineVote's NC (now >= Expire, R22's expired path).               *)
(* With CommitNeed = 1 the participant holding R1's C locks COMMIT; with    *)
(* VoidNeed = 1 the participant holding R2's NC locks VOID.  Two honest     *)
(* participants (sharing tally edge {A,B}) lock opposite outcomes ->        *)
(* Atomicity VIOLATED, and EdgeAtomicity on the honest A-B edge.            *)
(*                                                                         *)
(* The REFUSAL-race variant gives the SAME 1 C / 1 NC honest split through  *)
(* a different mechanism: Byzantine = {C} promise-equivocation, deadline    *)
(* quiescent, one referee RefuseVote's NC (holds C's NP, promise set not    *)
(* yet complete — R20) while the other Vote's C.  One -simulate config is   *)
(* enough; the finding argues the refusal-race variant (see README.md).     *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED (and EdgeAtomicity).  Found in      *)
(* seconds by simulation (BFS is deep — a live clock enlarges the graph):   *)
(*   ./bin/tlc -simulate -depth 80 TwoRefWeakDeadline.tla                   *)
(* Probes ProbeNoCommit / ProbeNoVoid witness each lock reachable.          *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R1, R2

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R1, R2}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedSubMajority.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix.  (The checked run is a
   simulation; the constraint matters only if a BFS pass is attempted.) *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that both
   outcomes really settle participants, so the Atomicity violation is a real
   split and not a vacuous one-sided artefact. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
