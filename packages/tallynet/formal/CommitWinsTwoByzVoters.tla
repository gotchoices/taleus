-------------------------- MODULE CommitWinsTwoByzVoters ----------------------
(***************************************************************************)
(* Commit-wins under a DISHONEST MAJORITY of voters (13.487, cost-of-flip  *)
(* deliverable): ring A-B-C-D, Voters = {A, B, C} (strict majority 2/3),   *)
(* Byzantine = {B, C} — two of the three voters equivocate BOTH their      *)
(* promise and their vote.  Two honest participants, A (a voter) and D (a  *)
(* non-voter), so forcing is shown on an honest voter overruled on its own *)
(* ballot AND on a bystander.  The byzantine pair are participants, so     *)
(* their ByzEquivocate P faces keep PromiseComplete satisfiable — a commit *)
(* quorum can actually form (the referee variant would need the same care: *)
(* PromiseComplete ranges over participants only).                         *)
(*                                                                         *)
(* What two equivocating voters of three can force, by rule:               *)
(* - commit-wins: their two C faces ARE a deciding commit quorum           *)
(*   (CommitCountCW counts an equivocator's C), so with the promises       *)
(*   complete EVERY honest node ends commit regardless of any honest vote  *)
(*   (ProbeNoByzQuorumCommit / ProbeNoOverruledVoter), and their two NC    *)
(*   faces alone are a deciding PROVISIONAL void (ProbeNoByzForcedVoid) —  *)
(*   which their withheld C faces can overturn at any later moment.  A     *)
(*   dishonest voter majority fully controls both the outcome and its      *)
(*   TIMING.  The containment claim does not survive a voter majority —    *)
(*   but that is lift-model C6 verbatim (voters are the exception), not a  *)
(*   commit-wins regression.                                               *)
(* - corrected (scratch run, same constants, RefusalRule = "corrected"):   *)
(*   the same pair SPLITS the two honest parties instead — C faces         *)
(*   delivered to one, NC faces to the other complete opposite quorums     *)
(*   (Atomicity VIOLATED), and each lock is final; with ALL four vote      *)
(*   faces delivered the "neither" counts erase both voters and nothing    *)
(*   ever settles.  So the choice under a dishonest voter majority is      *)
(*   between a forced-but-UNIFORM outcome (commit-wins) and a possible     *)
(*   permanent split or stall (corrected).                                 *)
(*                                                                         *)
(* Checked (Spec, safety): CommitStable, TypeInvariant, VoidSafety —       *)
(* simulation + bounded BFS chunk.  VoidSafety stays safe under forcing:   *)
(* the forced provisional void carries a genuine NC quorum (the byzantine  *)
(* pair really signed NC).  NO ExploreFrontier.  Run:                      *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsTwoByzVoters.tla              *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {B, C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
CorrectedRuleValue == "corrected" \* for the contrast scratch .cfg: RefusalRule <- CorrectedRuleValue
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate): each violation is a forcing witness.
   ProbeNoByzQuorumCommit — an honest node locks commit on a quorum made of
   byzantine C faces alone (no honest C vote in it).
   ProbeNoOverruledVoter — the honest VOTER ends commit although its own
   cast vote was NC: overruled on its own ballot.
   ProbeNoByzForcedVoid — an honest node locks (provisional) void on the
   byzantine pair's NC faces alone: the same two cheats can also force the
   void side first, then flip it with their withheld C faces. *)
ProbeNoByzQuorumCommit ==
    ~(\E n \in Honest : decision[n] = "commit" /\ Cset(held[n]) \subseteq Byzantine)
ProbeNoOverruledVoter ==
    ~(\E v \in Voters \ Byzantine : decision[v] = "commit" /\ Sig(v, "NC") \in held[v])
ProbeNoByzForcedVoid ==
    ~(\E n \in Honest : decision[n] = "void" /\ NCset(held[n]) \subseteq Byzantine)

(* For the corrected-rule contrast (scratch .cfg with
   RefusalRule = "corrected"): with all four byzantine vote faces in one
   held set the "neither" counts erase both voters, so settlement there
   needs the lone honest voter on both sides at once — impossible; the
   reachable outcomes are the split (opposite quorums from one-sided
   deliveries, Atomicity VIOLATED) and the stall.  AllPendingWithFullView
   is the stall's probe-style check: a node holding ALL FOUR byzantine vote
   faces plus the honest NC can settle nothing under "corrected"
   (classifies pending forever) — under commit-wins the same held set
   classifies commit. *)
ProbeNoFullViewStall ==
    ~(\E n \in Honest :
        /\ decision[n] = "pending"
        /\ {Sig(B, "C"), Sig(B, "NC"), Sig(C, "C"), Sig(C, "NC")} \subseteq held[n]
        /\ ClassifyCorrected(held[n]) = "pending"
        /\ ClassifyCommitWins(held[n]) = "commit")

==============================================================================
