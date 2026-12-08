---------------------------- MODULE CommitWinsContainN5 -----------------------
(***************************************************************************)
(* Commit-wins on the containment topology (13.486): the exact             *)
(* ContainN5Equiv constants — ring A-B-C-D-E, Voters = Participants,       *)
(* Byzantine = {C}, strict majority 3/5, AllowVoteEquiv = TRUE (f = 1) —   *)
(* with RefusalRule = "commitwins".  Under the corrected rule this config  *)
(* VIOLATES Containment: the equivocation-driven split reaches parties     *)
(* REMOTE from the cheat (the {E,A} edge).  Under commit-wins the split    *)
(* still arises (remote parties included), but the void side is            *)
(* provisional; the claim checked here is CommitStable — no commit,        *)
(* anywhere on the ring, ever reverses.                                    *)
(*                                                                         *)
(* Checked: PROPERTY CommitStable (action property — valid under           *)
(* -simulate), INVARIANTS TypeInvariant, VoidSafety.  Atomicity and        *)
(* Containment are NOT checked: the transient (remote) split is the state  *)
(* commit-wins admits and heals.  Convergence-to-commit on this topology   *)
(* is argued from the kernel-checked mechanism (CommitWinsConverge) and    *)
(* confirmed by the ProbeNoFlip witness; the N = 5 equivocation graph is   *)
(* far past an exhaustive liveness run.                                    *)
(*                                                                         *)
(* NO ExploreFrontier (unsound under commit-wins — a void-decided node     *)
(* still has a live Refinalize).  Run:                                     *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsContainN5.tla                 *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 3
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Pin the containment topology (TLC checks ASSUMEs at startup), exactly as
   ContainN5Equiv does: C's direct tally partners are B and D, and the ONE
   remote edge is {E, A}. *)
ASSUME ByzNbhd = {B, C, D} /\ RemoteEdges = {{E, A}}

(* Vacuity witness: ProbeNoFlip (Settlement.tla) from a scratch .cfg under
   Spec in -simulate — an honest node locked void on this ring while its
   held set classifies commit, so Refinalize really fires here and the
   green CommitStable verdict is not vacuous. *)

==============================================================================
