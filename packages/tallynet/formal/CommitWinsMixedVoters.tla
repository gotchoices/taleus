--------------------------- MODULE CommitWinsMixedVoters ----------------------
(***************************************************************************)
(* Commit-wins where NO flip is possible (13.487, stays-stuck sweep, V = 2 *)
(* participant-plus-referee cell): CorrectedMixedVoters' exact constants — *)
(* ring A-B-C, Voters = {A, R} (one participant-voter, one referee),       *)
(* Byzantine = {C} equivocating its PROMISE only (AllowVoteEquiv = FALSE), *)
(* unanimity-by-majority CommitNeed = VoidNeed = 2 — with RefusalRule =    *)
(* "commitwins".                                                           *)
(*                                                                         *)
(* The arithmetic (13.487 cost-of-flip law, the f-side): a void->commit    *)
(* flip needs a void quorum formed WITHOUT the commit quorum's C faces and *)
(* a commit quorum later — over honest single-faced voters the two quorums *)
(* need CommitNeed + VoidNeed <= V + f_voters distinct ballots, and here   *)
(* 2 + 2 = 4 > 2 + 0 (no VOTER is byzantine; C holds no vote).  So         *)
(* Refinalize can never fire: commit-wins and corrected have the SAME      *)
(* reachable graph on this cell — CommitCountCW = CommitCount and          *)
(* VoidCountCW = VoidCount whenever no voter equivocates — and the         *)
(* corrected cell's verdicts carry over, including its stuck case: the     *)
(* honest 1-1 vote tie settles neither side and stays pending forever      *)
(* (ProbeNoTie witnesses it under commit-wins).  Commit-wins only changes  *)
(* what happens once a commit proof EXISTS; a tie means none ever does.    *)
(*                                                                         *)
(* Because no flip is possible, checking Atomicity/EdgeAtomicity here is   *)
(* sound (no transient disagreement can arise to trip them spuriously) —   *)
(* the one commit-wins config where the corrected rule's full invariant    *)
(* list is kept.  Checked (Spec): TypeInvariant, Atomicity, EdgeAtomicity, *)
(* VoidSafety + CommitStable — simulation + bounded BFS chunk.  NO         *)
(* ExploreFrontier (commit-wins discipline, though vacuously sound here).  *)
(* Run:                                                                    *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsMixedVoters.tla               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, R}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate): ProbeNoTie — the 1-1 honest vote tie is reachable
   under commit-wins and settles nothing (the unchanged stuck case);
   ProbeNoFlip (Settlement.tla) is expected to stay UNVIOLATED here — the
   bounded searches finding no flip state corroborate the arithmetic above
   (a negative probe result is evidence, not proof; the arithmetic is the
   proof). *)
ProbeNoTie ==
    ~(\E n \in Honest :
        /\ decision[n] = "pending"
        /\ Cardinality(Cset(held[n])) = 1
        /\ Cardinality(NCset(held[n])) = 1)

==============================================================================
