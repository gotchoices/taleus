---------------------------- MODULE RefereeTwoByz ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with a     *)
(* SINGLE HONEST REFEREE voter (V = 1, off the route) and TWO byzantine    *)
(* PARTICIPANTS equivocating their promises — the safety half of the       *)
(* 13.485 trusted-referees work (one trusted third party is the lone       *)
(* decider).  It extends CorrectedSoleReferee (one honest referee + ONE    *)
(* byzantine participant) to MORE than one promise-equivocator, and turns  *)
(* the faults up: message loss on, the deadline live.                      *)
(*                                                                         *)
(* Ring A-B-C, Voters = {R} (a non-participant referee, honest, reachable  *)
(* to and from every node via Peers), Byzantine = {B, C} (two of the three *)
(* participants equivocate their promise P/NP — nothing is forged, both    *)
(* faces bear the signer's own id).  CommitNeed = VoidNeed = 1 (forced at  *)
(* V = 1).  AllowLoss = TRUE (any in-flight message may drop), deadline    *)
(* LIVE (TimeLimit = Expire = 1, so the clock can reach the deadline and R *)
(* may deadline-vote NC), AllowHonestRefuse = FALSE, NetGC = TRUE.         *)
(* RefusalRule = "corrected".                                              *)
(*                                                                         *)
(* THE Atomicity-VACUITY CAVEAT (stated plainly, not hidden).  With two of *)
(* three participants byzantine, only A is an HONEST participant, so        *)
(* Atomicity's "two honest participants disagree" clause is THIN here — it  *)
(* needs two honest participants to even be falsifiable, and this topology  *)
(* has one.  So Atomicity passing on THIS config is near-vacuous; the       *)
(* non-vacuous honest-split result is RefereeTwoByzN4 (two honest           *)
(* participants on the four-party ring).  What THIS config substantively    *)
(* carries is: (1) VoidSafety and EdgeAtomicity hold under TWO promise-     *)
(* equivocators + message loss + a live deadline, and (2) a vote split is   *)
(* structurally impossible with a lone honest voter — R signs at most one   *)
(* vote face (Vote->C, or RefuseVote/DeadlineVote->NC), so CommitCount and  *)
(* VoidCount can never both reach 1 from the single voter.  Promise         *)
(* equivocation by any number of PARTICIPANTS cannot manufacture a vote     *)
(* split, because a split needs a VOTER to supply opposite votes to two     *)
(* nodes, and the only voter here is honest (the 13.41 quorum-intersection  *)
(* bound: f = 0 byzantine voters < CommitNeed + VoidNeed - V = 1).          *)
(*                                                                         *)
(* The degenerate-majority edge (as in CorrectedSoleReferee): at V = 1 the  *)
(* counts are forced to 1, so SettlesVoid(0) is FALSE (no "majority of      *)
(* zero" void) — a void lock requires R's signed NC, never silence or a     *)
(* dropped message.  A locked commit/void survives any later arrival        *)
(* (Finalize writes from "pending" only), so a dropped-then-redelivered     *)
(* message cannot flip a decision.  The expected effect of two             *)
(* equivocators + loss + a live deadline is therefore AT MOST a stall       *)
(* (more pending end states), never a commit/void split.                   *)
(*                                                                         *)
(* Expected outcome: NO violation.  The full loss + live-deadline space is  *)
(* large (cf. CorrectedLoss), so the committed .cfg runs BOUNDED BFS +      *)
(* -simulate; the exhaustive finish is deferred out-of-band, and the        *)
(* exhaustive verdict for the one-referee family lives on the small         *)
(* directional carriers of the sibling liveness/delivery ticket.  See       *)
(* README.md § Findings "13.485 trusted referees — one honest referee,      *)
(* safety".                                                                 *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {B, C}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == TRUE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla
   (and NetGC + Drop as in CorrectedLoss.tla): once every honest node has
   decided, decision and edge are frozen, held only grows, SettlesVoid is
   upward-closed, and Drop only shrinks net, so none of the four checked
   invariants can newly fail in a pruned suffix.  Used only on the BFS pass;
   a -simulate pass does not rely on it. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from a scratch .cfg under -simulate, whose violation
   WITNESSES that the outcome is reachable, so the four checked invariants
   are not green merely because nothing settles.  With Voters = {R}, V = 1:
   R's single C commits the honest participant, R's single NC voids it, and
   SettlesVoid(0) is false. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
