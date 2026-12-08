--------------------------- MODULE TwoRefAsymEquiv --------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the TWO-REFEREE ASYMMETRIC     *)
(* rule — V = 2, both voters off the route, CommitNeed = 2 / VoidNeed = 1 — *)
(* with ONE EQUIVOCATING REFEREE (f = 1).  Part of the 13.485 two-referee   *)
(* comparison; the vote-equivocation counterpart of the two-referee cells.  *)
(*                                                                         *)
(* Ring A-B-C, all three participants HONEST (so Atomicity is non-vacuous   *)
(* — two honest participants genuinely can lock opposite outcomes),         *)
(* Voters = {R1, R2} (both off the route), Byzantine = {R2} (the           *)
(* equivocating referee), AllowVoteEquiv = TRUE (f = 1), CommitNeed = 2,    *)
(* VoidNeed = 1, deadline quiescent (TimeLimit = 0 < Expire = 1), no loss.  *)
(* RefusalRule = "corrected".                                              *)
(*                                                                         *)
(* Why it splits (13.41 bound 2, CommitNeed + VoidNeed - N - 1 = 2+1-2-1 =  *)
(* 0, tolerates f = 0 and splits at f = 1): R1 votes C; R2 equivocates,     *)
(* signing both C and NC and injecting them as separate messages.           *)
(*   - the node holding C_R1 AND C_R2 (but NOT NC_R2) reaches CommitCount = *)
(*     2 >= CommitNeed -> locks COMMIT (the equivocator R2 is counted here   *)
(*     because this node holds only its C face, so Equiv = {});             *)
(*   - the node holding only NC_R2 reaches VoidCount = 1 >= VoidNeed ->      *)
(*     locks VOID.                                                          *)
(* Two honest participants lock opposite outcomes -> Atomicity VIOLATED     *)
(* (and EdgeAtomicity on the honest edge they share).                      *)
(*                                                                         *)
(* The split depends on R2's two faces reaching DIFFERENT nodes as separate *)
(* messages (per-node Equiv accounting): a single node holding both C_R2    *)
(* and NC_R2 would move R2 into Equiv and count it in NEITHER tally.  The   *)
(* trace shows the two faces at different nodes, not one node holding both. *)
(*                                                                         *)
(* Contrast: the two-referee (2, 2) unanimity cell (TwoRefUnanimity) does   *)
(* NOT split under one equivocating voter (bound 2 tolerates f = 1 there —  *)
(* a pure stall).  This asymmetric (2, 1) cell is exclusive when honest     *)
(* (bound 1: sum 3 > N = 2) but splits the moment a referee equivocates.    *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED (and EdgeAtomicity).  Found in      *)
(* seconds by simulation:                                                   *)
(*   ./bin/tlc -simulate -depth 60 TwoRefAsymEquiv.tla                      *)
(* Probes ProbeNoCommit / ProbeNoVoid witness each lock reachable.          *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R1, R2

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R1, R2}
ByzantineValue == {R2}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedSoleRefereeEquiv.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix.  (The checked run is a
   simulation; the constraint matters only if a BFS pass is attempted.) *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that both
   outcomes really settle participants, so the Atomicity violation is a real
   split. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
