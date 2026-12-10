----------------------------- MODULE SecessionVoid -----------------------------
(***************************************************************************)
(* Model D, VOID BRANCH, on the containment-capable N = 5 ring (13.633):   *)
(* ring A-B-C-D-E, flow A -> B -> C -> D -> E -> A (wrap {E,A}).  The      *)
(* DEADBEAT is D: sole voter (CommitNeed = VoidNeed = 1), honest, no       *)
(* fairness — silent past the deadline = the stuck lift; late C = the      *)
(* "deadbeats later commit" leg; deadline NC = the clean protocol void;    *)
(* Crashed = {D} makes the permanent outage reachable too.  The INNOCENT   *)
(* ARC is <<E, A, B, C>> (contiguous, in route order, wrapping the         *)
(* originator):                                                            *)
(*   internal edges  {E,A}, {A,B}, {B,C}   (superseded by the arc)         *)
(*   boundary edges  {C,D}, {D,E}          (keep their pending chits)      *)
(*   WinnerEnd = C (gives to D), LoserEnd = E (receives from D)            *)
(*   RemoteParties = {A, B} — NON-EMPTY (the ContainN5 non-vacuity rule:   *)
(*     N = 5 is the smallest ring carrying a party remote from a single    *)
(*     deadbeat; on N <= 4 RemoteSquare would pass vacuously).             *)
(*                                                                         *)
(* Steady states expected (BalancePinN5): secession landed + boundary      *)
(* committed late -> A = B = D = 0, C = -1, E = +1 (equal and opposite,    *)
(* owed between the two end nodes); secession landed + no outside commit   *)
(* -> everyone 0.                                                          *)
(*                                                                         *)
(* Checked (SPECIFICATION SSpec): INVARIANTS TypeInvariantS,               *)
(* SupOnlyInternal, SecessionNeedsUnanimity, InteriorSquare,               *)
(* EndsEqualOpposite, SecededArcSquare, RemoteSquare, UnitRangeS,          *)
(* ShortSitsAtOwnEdge, BalancePinN5, Atomicity, EdgeAtomicity, VoidSafety, *)
(* ProbeNoRecovery (HOLDS here: RecoveryEnabled = FALSE pins recov);       *)
(* PROPERTIES SupStable, HealStable, CommitStable.  Expected: ALL HOLD.    *)
(* NOTE Atomicity is NEAR-TRIVIAL on this carrier: the sole voter signs at *)
(* most one vote face, so opposing deciding counts can never coexist — a   *)
(* green is reported at that strength, not as a finding.                   *)
(*                                                                         *)
(* Non-vacuity (scratch cfgs on this module): ProbeNoSecessionDone,        *)
(* ProbeNoLateSettle, ProbeNoPartialSecede, ProbeNoCommitStrand,           *)
(* ProbeNoSupOnCommitted, ProbeNoCleanVoid — each expected VIOLATED.       *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base).  Run (stream + checkpoint; local *)
(* -metadir — the NFS throughput trap):                                    *)
(*   ./bin/tlc -checkpoint 4 -fpmem 0.5 -metadir /var/tmp/tlc/secv \       *)
(*       SecessionVoid.tla 2>&1 | tee /tmp/secv.log                        *)
(* plus a simulation leg: ./bin/tlc -simulate -depth 60 SecessionVoid.tla  *)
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
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE  \* recovery layer pinned off (no equivocator)
SecessionModeValue == "void"
ArcValue == <<E, A, B, C>>

(* Pin the ring's five tally edges including the wrap {E,A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* Pin the secession geometry: the deadbeat, the internal/boundary edge
   split, the two end nodes, and — the ContainN5 non-vacuity rule — that
   the remote set is NON-EMPTY, so RemoteSquare is not vacuous. *)
ASSUME /\ Deadbeats = {D}
       /\ InternalEdges = {{E, A}, {A, B}, {B, C}}
       /\ NonArcEdges = {{C, D}, {D, E}}
       /\ WinnerEnd = C /\ LoserEnd = E
       /\ RemoteParties = {A, B}

(* The exact steady-state balances on this carrier, both quiescent legs
   (the RecoveryContainN5 RemoteBalances pattern). *)
BalancePinN5 ==
    /\ (SecessionDone /\ BoundaryCommitted) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = -1
            /\ BalS(D) = 0 /\ BalS(E) = 1)
    /\ (SecessionDone /\ NoOldCommitOutside) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = 0
            /\ BalS(D) = 0 /\ BalS(E) = 0)

================================================================================
