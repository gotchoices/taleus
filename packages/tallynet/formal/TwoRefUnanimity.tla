------------------------- MODULE TwoRefUnanimity ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the TWO-REFEREE unanimity     *)
(* rule — V = 2, both voters off the route (pure referees), CommitNeed =   *)
(* VoidNeed = 2.  Part of the 13.485 two-referee comparison (the parent    *)
(* 13.485 trusted-referees work, now at N = 2).                            *)
(*                                                                         *)
(* Ring A-B-C, Voters = {R1, R2} (both referees, neither on the route),    *)
(* C byzantine (equivocates its PROMISE, P and NP as separate messages, to *)
(* create the refusal race), no vote equivocation (AllowVoteEquiv =        *)
(* FALSE), deadline quiescent (TimeLimit = 0 < Expire = 1), no crashes, no *)
(* loss, no honest refusal.  RefusalRule = "corrected".                    *)
(*                                                                         *)
(* This is the N = 2 "unanimity" shape — exactly CorrectedMixedVoters      *)
(* (V = 2 stall) with BOTH voters moved off the route.  The 13.41 bounds   *)
(* for (CommitNeed, VoidNeed) = (2, 2) over N = 2 give the whole answer    *)
(* and this run confirms the headline cells:                              *)
(*   - EXCLUSIVE (bound 1: sum 4 > N = 2) -> no commit/void SPLIT.          *)
(*   - the f = 1 "tolerance" (bound 2: 2+2-2-1 = 1) is a PURE STALL, not    *)
(*     progress: with one of two voters gone/equivocating only one honest   *)
(*     voter remains, which can never reach a need of 2 (the 13.41 N = 2    *)
(*     footnote — "no split" (safety) is not "makes progress" (liveness)).  *)
(*   - STALEMATE possible (bound 3: sum 4 >= N + 2 = 4): a 1-commit /       *)
(*     1-void referee split settles NEITHER side (SettlesCommit(1) and      *)
(*     SettlesVoid(1) are both FALSE, 1 < 2), so the lift hangs pending —   *)
(*     who is affected: EVERYONE (lift-model C6).                           *)
(*                                                                         *)
(* The checked run proving the four invariants over the (bounded) graph     *)
(* covers every such 1-1 state; ProbeNoMixedVotes below witnesses a 1-1     *)
(* split is actually reached (two honest voters each sign at most one vote  *)
(* face, so a node holding both a C and an NC is exactly the 1-1 stall).    *)
(*                                                                         *)
(* Expected outcome: NO violation; commit, void and a 1-1 stall all         *)
(* reachable (the three Probe* witnesses).  Run from                        *)
(* packages/tallynet/formal/:                                               *)
(*   ./bin/tlc TwoRefUnanimity.tla                 (bounded BFS)            *)
(*   ./bin/tlc -simulate -depth 60 TwoRefUnanimity.tla                      *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R1, R2

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R1, R2}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedMixedVoters.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation trace witnesses the
   outcome is reachable.  ProbeNoMixedVotes' violation witnesses a reachable
   state where some node holds both a C and an NC — with two honest voters
   each signing at most one vote face, that is exactly the 1-1 split (the
   stall). *)
ProbeNoCommit     == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid       == \A n \in Participants : decision[n] # "void"
ProbeNoMixedVotes == \A n \in Nodes : Cset(held[n]) = {} \/ NCset(held[n]) = {}

==============================================================================
