---------------------------- MODULE CommitWinsVoteEquiv -----------------------
(***************************************************************************)
(* Commit-wins on the vote-equivocation topology (13.486): the exact       *)
(* CorrectedVoteEquiv constants — ring A-B-C, Voters = {A,B,C},            *)
(* Byzantine = {C}, strict majority 2/3, AllowVoteEquiv = TRUE (f = 1) —   *)
(* with RefusalRule = "commitwins".  Under the corrected rule this config  *)
(* VIOLATES Atomicity (C's two vote faces complete opposite quorums on the *)
(* two honest parties — see README § Findings).  Under commit-wins that    *)
(* same split still ARISES, but the void side is provisional: the claim    *)
(* checked here is that COMMIT NEVER REVERSES (CommitStable), for any      *)
(* number of equivocators — the equivocator's C counts for commit even     *)
(* beside its NC, so no late signature can un-classify a commit, and       *)
(* Refinalize only moves void -> commit.                                   *)
(*                                                                         *)
(* Checked: PROPERTY CommitStable (an action property — valid under        *)
(* -simulate, no SCC search needed), INVARIANTS TypeInvariant, VoidSafety. *)
(* Atomicity is NOT checked: the transient split is the state commit-wins  *)
(* admits and heals.  Convergence-to-commit on THIS topology is argued     *)
(* from the mechanism checked exhaustively on the CommitWinsConverge       *)
(* kernel (held sets only grow, fair Push/DeliverTo spread the proof, fair *)
(* Finalize/Refinalize lock it) and confirmed by the ProbeNoFlip witness — *)
(* the full graph with ByzVoteEquivocate is >10^7 states, past an          *)
(* exhaustive liveness run (13.46 scope limit #2).                         *)
(*                                                                         *)
(* NO ExploreFrontier: its soundness argument assumes decisions freeze     *)
(* once made, and under commit-wins a void-decided node still has a live   *)
(* Refinalize — the frontier would prune the graph BEFORE the flip.  Bound *)
(* the space by the finite signature set + TimeLimit alone.  Run:          *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsVoteEquiv.tla                 *)
(* (BFS is exhaustible in principle but large; see README § Findings.)     *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity witness: ProbeNoFlip (Settlement.tla) checked from a scratch
   .cfg under Spec in -simulate; its violation shows an honest node locked
   void here while its held set classifies commit — Refinalize really has
   work to do on this topology, so the green CommitStable verdict is not
   vacuous. *)

==============================================================================
