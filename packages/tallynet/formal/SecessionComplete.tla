--------------------------- MODULE SecessionComplete ---------------------------
(***************************************************************************)
(* Model D, COMPLETE BRANCH, on the same N = 5 carrier as SecessionVoid    *)
(* (see that module's header for the geometry): the arc <<E, A, B, C>>     *)
(* secedes and COMPLETES via the abstract healing lift (CompleteHeal, one  *)
(* atomic step standing in for the winner -> loser repair lift — the       *)
(* cross-lift reference A10 marks NEW; the repair lift's own failure modes *)
(* are NOT modelled, reported as a gap).  While heal: each internal edge   *)
(* carries its giver -> receiver unit under the NEW lift, and the          *)
(* abstract repair leg carries one unit C -> E.                            *)
(*                                                                         *)
(* Steady states expected (BalancePinN5C — identical to the void branch's: *)
(* the healing leg cancels against the internal edges' new-lift value):    *)
(* heal + boundary committed late -> A = B = D = 0, C = -1, E = +1;        *)
(* heal + no outside commit -> everyone 0 (the arc is square and has       *)
(* seceded).                                                               *)
(*                                                                         *)
(* Checked (SPECIFICATION SSpec): the same invariant/property set as       *)
(* SecessionVoid (module comment there), with BalancePinN5C in place of    *)
(* BalancePinN5.  Expected: ALL HOLD.  Non-vacuity: ProbeNoHeal and        *)
(* ProbeNoLateSettle expected VIOLATED from the scratch cfgs.              *)
(*                                                                         *)
(* NO ExploreFrontier.  Run as SecessionVoid (stream + checkpoint, local   *)
(* -metadir), e.g.:                                                        *)
(*   ./bin/tlc -checkpoint 4 -fpmem 0.5 -metadir /var/tmp/tlc/secc \       *)
(*       SecessionComplete.tla 2>&1 | tee /tmp/secc.log                    *)
(***************************************************************************)

EXTENDS Secession, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE
SecessionModeValue == "complete"
ArcValue == <<E, A, B, C>>

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

ASSUME /\ Deadbeats = {D}
       /\ InternalEdges = {{E, A}, {A, B}, {B, C}}
       /\ NonArcEdges = {{C, D}, {D, E}}
       /\ WinnerEnd = C /\ LoserEnd = E
       /\ RemoteParties = {A, B}

(* Steady-state balances, complete branch — same residue as the void
   branch: the boundary imbalance is a property of what the arc could not
   speak for, not of which branch it took. *)
BalancePinN5C ==
    /\ (SecessionDone /\ BoundaryCommitted) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = -1
            /\ BalS(D) = 0 /\ BalS(E) = 1)
    /\ (SecessionDone /\ NoOldCommitOutside) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = 0
            /\ BalS(D) = 0 /\ BalS(E) = 0)

================================================================================
