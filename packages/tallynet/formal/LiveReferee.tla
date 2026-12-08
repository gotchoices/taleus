------------------------------- MODULE LiveReferee ----------------------------
(***************************************************************************)
(* Liveness configuration (13.485, one-honest-referee family): the         *)
(* POSITIVE half for the SINGLE-REFEREE arrangement — one trusted third     *)
(* party, off the route, is the sole decider (Voters = {R},                *)
(* CommitNeed = VoidNeed = 1).  When every participant is honest, fairness  *)
(* drives the lift to a commit that reaches every participant.             *)
(*                                                                         *)
(* Ring A-B (one tally edge), Voters = {R} (a non-participant referee,      *)
(* reachable to and from every node via Settlement's broadcast Peers),      *)
(* Byzantine = {}, the degenerate count CommitNeed = VoidNeed = 1 (V = 1),  *)
(* corrected rule, deadline QUIESCENT (Expire = 1 beyond TimeLimit = 0):    *)
(* both participants honest, so fairness drives Promise(A), Promise(B) ->   *)
(* propagation -> R sees the complete promise set {P_A, P_B} -> Vote(R) (a  *)
(* single C_R, which SETTLES commit at V = 1) -> fair delivery + Finalize   *)
(* fairness carry C_R to both participants.  No deadline needed (it is      *)
(* quiescent); no NP or NC face ever exists, so commit is the only          *)
(* reachable outcome.                                                       *)
(*                                                                         *)
(* SHRINK (measured, not constrained — 13.46 rule).  The ticket's nominal   *)
(* A-B-C ring + referee was tried first: under LiveSpec it passes depth 17  *)
(* at 792,288 distinct states and ~330 K still queued and climbing (TLC     *)
(* 2026-12-07) — the off-route referee's broadcast Peers reach multiplies   *)
(* the message interleavings of the ~1.5x10^5 quiescent triangle (cf.       *)
(* LiveResolve, 155,355 distinct) well past the liveness budget.  A state   *)
(* CONSTRAINT would be unsound under a PROPERTY, so per the                 *)
(* shrink-don't-constrain rule the positive sole-referee case moves to the  *)
(* smallest carrier that holds it: this A-B ring + referee (3 nodes).  The  *)
(* three-participant all-honest commit is already covered (without a        *)
(* referee) by LiveResolve; what this config adds is a lone OFF-ROUTE       *)
(* voter driving every honest participant to finalise.                      *)
(*                                                                         *)
(* This is the LIVENESS complement of the 13.485 SAFETY configs             *)
(* (RefereeTwoByz / LinearReferee, which show a lone honest referee cannot  *)
(* be made to split anyone): the C6/C7 single-well-trusted-referee          *)
(* arrangement is not merely safe but LIVE — it finishes — when the referee *)
(* is honest and everyone promises.  Bears on R23 (an honest voter holding  *)
(* the complete promise set votes commit) and R27/R28 (the vote reaches     *)
(* every participant).                                                      *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec (Spec + Fairness) and PROPERTY       *)
(* Resolves.  Expected: Resolves HOLDS, exhaustively.  The four safety      *)
(* invariants are checked too (they still hold; LiveSpec refines Spec, and  *)
(* a lone honest voter cannot split — RefereeTwoByz's structural argument). *)
(*                                                                         *)
(* LIVENESS DISCIPLINE (13.46): model-checking mode only (-simulate cannot  *)
(* check temporal properties), and NO CONSTRAINT — a state constraint cuts  *)
(* the graph the liveness SCC search runs over and is unsound.  The space   *)
(* is bounded by the finite signature set + TimeLimit alone; NetGC = TRUE   *)
(* is sound here (it only collapses protocol-irrelevant lingering           *)
(* messages).  AllowLoss stays FALSE: no retransmit is modelled, so         *)
(* unbounded loss would fail Resolves for a modelling reason.               *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, R

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* The referee is a real non-participant voter, reachable to and from every
   node (Settlement's broadcast Peers feeds a referee automatically — this
   is NOT the tiered SettlementDelivery model, where a bare referee needs a
   contact point; that restriction is the sibling RefereeSilent config). *)
ASSUME Referees = {R}

(* Vacuity probe (see CorrectedSoleReferee.tla): a deliberately FALSE
   "invariant" checked from a scratch .cfg under Spec; its violation
   witnesses that EVERY participant really locks commit — the green
   Resolves verdict is not reached vacuously.  (Commit is the only
   reachable outcome: no byzantine node, no refusal, deadline quiescent,
   so no NC or NP face ever exists.) *)
ProbeNoAllCommit == ~(\A p \in Participants : decision[p] = "commit")

==============================================================================
