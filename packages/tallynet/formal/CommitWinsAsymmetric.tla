--------------------------- MODULE CommitWinsAsymmetric -----------------------
(***************************************************************************)
(* Commit-wins on the hardened asymmetric rule (13.487, stays-stuck sweep, *)
(* the healed-stall witness): CorrectedAsymmetric's exact constants — ring *)
(* A-B-C, Voters = {A, B, C}, Byzantine = {C} equivocating its vote        *)
(* (f = 1), CommitNeed = 3 (unanimous commit) / VoidNeed = 2, refusal race *)
(* — with RefusalRule = "commitwins".                                      *)
(*                                                                         *)
(* Two cells of the stuck-comparison meet in this one config:              *)
(* - The HONEST stalemate is UNCHANGED (ProbeStalemateCW): honest voters   *)
(*   split 1-1 by the race, the equivocator's faces complete NEITHER       *)
(*   quorum (commit needs all three C; an honest NC voter can never also   *)
(*   be in Cset) — no commit proof ever exists, so commit-wins has nothing *)
(*   to flip.  Commit-wins only changes what happens once a proof EXISTS.  *)
(* - The EQUIVOCATION stall HEALS (ProbeNoHealedStall): when both honest   *)
(*   voters vote C and the equivocator signs both faces, the full-         *)
(*   information held set has Cset = {A,B,C} — ClassifyCommitWins says     *)
(*   commit (the equivocator's C counts) where ClassifyCorrected says      *)
(*   pending FOREVER (the "neither" counts erase C: 2 < 3).  The probe     *)
(*   compares both classifiers on the SAME held set inside the witness     *)
(*   state, so the healed cell is exhibited directly.                      *)
(*                                                                         *)
(* NO FLIP is possible here despite f = 1 (the flip law needs              *)
(* CommitNeed + VoidNeed <= V + f: 3 + 2 = 5 > 3 + 1): a void lock needs   *)
(* two NC ballots of which at least one is honest, and that honest voter   *)
(* can then never appear in the unanimous Cset.  So, as in                 *)
(* CommitWinsMixedVoters, Refinalize never fires, checking the full        *)
(* corrected invariant list is sound, and ProbeNoFlip is expected          *)
(* UNVIOLATED (the arithmetic is the proof; the bounded no-find            *)
(* corroborates).                                                          *)
(*                                                                         *)
(* Checked (Spec): TypeInvariant, Atomicity, EdgeAtomicity, VoidSafety +   *)
(* CommitStable — simulation + bounded BFS chunk.  NO ExploreFrontier.     *)
(* Run:                                                                    *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsAsymmetric.tla                *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate). *)
(* The C13 honest stalemate survives commit-wins: a node holds the complete
   promise set, a vote from EVERY honest voter and both of the
   equivocator's faces, yet classifies pending — under commit-wins' own
   counts (CommitCountCW = 2 < 3, VoidCountCW = 1 < 2). *)
ProbeStalemateCW ==
    ~(\E n \in Honest :
        /\ PromiseComplete(held[n])
        /\ \A v \in Voters \ Byzantine :
               \E s \in held[n] : s.signer = v /\ s.face \in {"C", "NC"}
        /\ {Sig(C, "C"), Sig(C, "NC")} \subseteq held[n]
        /\ Classify(held[n]) = "pending")
(* The equivocation stall heals: a node LOCKS commit on a held set that the
   corrected rule classifies pending (and would forever — held sets only
   grow and the erased equivocator never un-erases). *)
ProbeNoHealedStall ==
    ~(\E n \in Honest :
        /\ decision[n] = "commit"
        /\ ClassifyCorrected(held[n]) = "pending")

==============================================================================
