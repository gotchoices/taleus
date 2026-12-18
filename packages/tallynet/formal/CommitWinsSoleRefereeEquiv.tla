------------------------ MODULE CommitWinsSoleRefereeEquiv --------------------
(***************************************************************************)
(* Commit-wins with a single BYZANTINE referee voter (13.487, stays-stuck  *)
(* sweep, V = 1 cell): CorrectedSoleRefereeEquiv's exact constants — ring  *)
(* A-B-C all honest, Voters = {R}, Byzantine = {R} equivocating its vote,  *)
(* CommitNeed = VoidNeed = 1 — with RefusalRule = "commitwins".            *)
(*                                                                         *)
(* Under the corrected rule this is the single-point-of-trust SPLIT        *)
(* (Atomicity VIOLATED, f = 1 over V = 1): one participant locks commit on *)
(* R's C face, another locks void on R's NC face, both final.  Under       *)
(* commit-wins the void lock is provisional: R's C face (with the complete *)
(* promise set) is a deciding commit quorum wherever it lands, so the      *)
(* void-locked party flips when it arrives — the split becomes a           *)
(* TRANSIENT disagreement healing to commit (ProbeNoFlip witnesses the     *)
(* flip state).  The sobering cost reading: the healing quorum consists    *)
(* ENTIRELY of the cheater's signature (ProbeNoByzOnlyQuorum) — with       *)
(* V = 1, "commit wins" means the equivocating referee's C face decides    *)
(* and times the outcome for everyone (C6/C7: a voter set you don't trust  *)
(* is the harm, not the settlement rule).                                  *)
(*                                                                         *)
(* Checked (Spec, safety): CommitStable, TypeInvariant, VoidSafety —       *)
(* simulation + bounded BFS chunk.  Atomicity deliberately NOT checked     *)
(* (the transient split is admitted and heals).  NO ExploreFrontier.  Run: *)
(*   ./bin/tlc -simulate -depth 60 CommitWinsSoleRefereeEquiv.tla          *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {R}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate): ProbeNoFlip (Settlement.tla) — the corrected-rule
   split state really arises here and is flip-enabled; ProbeNoByzOnlyQuorum
   — the quorum that heals it is the cheater's lone C face. *)
ProbeNoByzOnlyQuorum ==
    ~(\E n \in Honest : decision[n] = "commit" /\ Cset(held[n]) \subseteq Byzantine)

==============================================================================
