---------------------------- MODULE VoidWinsConverge --------------------------
(***************************************************************************)
(* Void-wins mirror kernel (13.487): CommitWinsConverge with the rule      *)
(* mirrored — the one confirming run behind the duality argument (swap     *)
(* C <-> NC, commit <-> void, CommitNeed <-> VoidNeed; see                 *)
(* ClassifyVoidWins in Settlement.tla for where the duality is NOT total:  *)
(* PromiseComplete stays on the commit side in both rules).                *)
(*                                                                         *)
(* Identical constants to CommitWinsConverge: ring A-B, Voters =           *)
(* Participants = {A, B}, both HONEST, CommitNeed = VoidNeed = 1, deadline *)
(* LIVE (Expire = TimeLimit = 1), no loss — only RefusalRule differs       *)
(* ("voidwins").  The (1,1) rule is non-exclusive (sum 2 = N), so the      *)
(* honest deadline race alone makes the two parties disagree; under        *)
(* commit-wins that heals to COMMIT (CommitWinsConverge, exhaustive).      *)
(* Here the mirror must heal the same race to VOID: one party sees the     *)
(* complete promise set, votes C and locks commit — PROVISIONALLY; the     *)
(* other deadline-votes NC and locks void — PERMANENTLY; when the NC       *)
(* (a self-proving deciding void count) reaches the commit-locked party,   *)
(* RefinalizeVoid re-locks it void.                                        *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec, PROPERTY ConvergesVoid +           *)
(* VoidStable + EdgeNoClobberVoid, INVARIANTS TypeInvariant, CommitSafety  *)
(* (VoidSafety's dual: a commit lock carries a deciding C count).          *)
(* Expected: ALL HOLD, exhaustively.  CommitStable is expected to FAIL     *)
(* here (a commit reverses — the rule's point); witness it from a scratch  *)
(* .cfg, it is deliberately NOT in the committed property list.            *)
(*                                                                         *)
(* Liveness discipline (13.46): model-checking mode only, NO CONSTRAINT    *)
(* (ExploreFrontier is unsound under void-wins for the mirrored reason: a  *)
(* commit-decided node still has a live RefinalizeVoid).  Run:             *)
(*   ./bin/tlc -lncheck final VoidWinsConverge.tla                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "voidwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* EdgeNoClobber's dual: once the shared tally record reads void, nothing
   re-writes it under void-wins — Finalize writes pending edges only,
   RefinalizeVoid's edge update guards edge[e] # "void", and Refinalize
   (the commit-wins un-freeze) is disabled by its RefusalRule guard. *)
EdgeNoClobberVoid == [][\A e \in TallyEdges : edge[e] = "void" => edge'[e] = "void"]_vars

(* Vacuity probe (deliberately FALSE "invariant", scratch .cfg under Spec):
   ProbeNoVoidFlip (Settlement.tla) is the generic one — its violation
   witnesses a commit-locked node whose held set classifies void, i.e.
   RefinalizeVoid enabled, so the green verdicts are not vacuous. *)

==============================================================================
