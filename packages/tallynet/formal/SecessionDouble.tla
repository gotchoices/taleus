---------------------------- MODULE SecessionDouble ----------------------------
(***************************************************************************)
(* Model D armed with a DOUBLE SIGNER (13.66, gap 1 of the 13.633 study):  *)
(* the same N = 5 ring and arc as SecessionVoid — ring A-B-C-D-E, flow     *)
(* A -> B -> C -> D -> E -> A, innocent arc <<E, A, B, C>>, VOID branch —  *)
(* but the stuck party D is now BYZANTINE: its only vote action is         *)
(* ByzVoteEquivocate (both C and NC at once, each injected separately), so *)
(* D can look stuck past the deadline (its votes withheld = undelivered),  *)
(* let the arc secede, and then surface its two conflicting votes — "the   *)
(* stuck party double-voted".  D is the sole voter, so EVERY commit proof  *)
(* on this carrier carries the fraud proof (as on Model C's ClosedFinal    *)
(* carrier; an ordinary-proof leg does not exist here and is argued from   *)
(* the SupActive formula, as Model C argued it from FlipAllowed).          *)
(* Crashed = {} — the double vote, not the outage, is the subject.  The    *)
(* arc stays all-honest: D is not a member, so Secession.tla's             *)
(* ArcMembers \cap Byzantine = {} ASSUME holds unchanged.                  *)
(*                                                                         *)
(* THE TWO SWITCHES (set per config; four main cfgs = 2 x 2):              *)
(*   SupOutranksDouble — TRUE: an agreed supersession stays final against  *)
(*     the fraud proof; FALSE: the proof re-opens every seceded edge's     *)
(*     value (the ranking switch, Secession.tla header).                   *)
(*   RecoveryEnabled — TRUE arms the 13.488 recovery wave.  With D the     *)
(*     positioned equivocator, XStarPos = Pos(D) = 4 and ReversibleEdges   *)
(*     = {{A,B}, {B,C}, {C,D}}: the wave reaches TWO superseded internal   *)
(*     edges and the boundary edge {C,D}; {D,E} (RIdx 5) and the wrap      *)
(*     {E,A} (RIdx 6) stay beyond it (pinned by the ASSUMEs below).        *)
(*                                                                         *)
(*   | cfg                           | RecoveryEnabled | SupOutranksDouble *)
(*   | SecessionDoubleSupWins        | TRUE            | TRUE              *)
(*   | SecessionDoubleProofWins      | TRUE            | FALSE             *)
(*   | SecessionDoubleSupWinsNoRec   | FALSE           | TRUE              *)
(*   | SecessionDoubleProofWinsNoRec | FALSE           | FALSE             *)
(*                                                                         *)
(* EXPECTED (quantify, do not decide — the report is the findings "Model   *)
(* D gaps" subsection):                                                    *)
(*   sup-wins — the 13.633 holding set stands (InteriorSquare,             *)
(*     RemoteSquare, SecededArcSquare, ShortSitsAtOwnEdge) and             *)
(*     SecessionValueStable holds; the fraud proof changes NO balance.     *)
(*     Without the wave, BalancePinSDNoRec = 13.633's BalancePinN5         *)
(*     verbatim (EndsEqualOpposite checked there too).  With the wave      *)
(*     armed, once recov reaches {C,D} the boundary loss MOVES to the      *)
(*     cheat — BalancePinSD pins C = 0, D = -1 there — so                  *)
(*     EndsEqualOpposite is deliberately NOT checked on the recovery-      *)
(*     armed cfgs: the wave repairing C is what is being measured.         *)
(*   proof-wins — InteriorSquare / RemoteSquare / SecededArcSquare /       *)
(*     ShortSitsAtOwnEdge / EndsEqualOpposite / SecessionValueStable are   *)
(*     expected VIOLATED (a re-asserted late commit on a seceded edge      *)
(*     pushes an interior = remote member off square — the measured cost   *)
(*     of the ranking, surfaced by the scratch-SecessionDouble*PW          *)
(*     witnesses, kept out of the mains so the holds-set gets its full     *)
(*     search).                                                            *)
(*   both rankings — UnitRangeS (structural on a ring in the void branch:  *)
(*     two incident edges, one give one receive), VoidSafety,              *)
(*     SupOnlyInternal, SecessionNeedsUnanimity, SupStable, HealStable,    *)
(*     CommitStable; and with the wave armed SettledNoHonestShortSD +      *)
(*     XBearsAmountSD — once every chit stands and the wave has fully      *)
(*     run, no honest party is short and D bears the amount under EITHER   *)
(*     ranking (who ends +1 AHEAD differs: sup-wins E, proof-wins the      *)
(*     originator A — the wrap {E,A} is beyond the wave, so its re-opened  *)
(*     value stands).  Atomicity/EdgeAtomicity are NOT checked: the        *)
(*     transient commit/void split under commit-wins + an equivocating     *)
(*     voter is the admitted behaviour (the CommitWinsVoteEquiv            *)
(*     convention), not this study's subject.                              *)
(*                                                                         *)
(* Non-vacuity / witnesses (scratch cfgs on this module; each VIOLATION    *)
(* is the witness): scratch-SecessionDoubleDuringSecede (D's two faces     *)
(* exist while the arc has seceded), scratch-SecessionDoubleReopen         *)
(* (proof-wins: a superseded edge reads value again),                      *)
(* scratch-SecessionDoubleWaveOnSeceded (the wave attaches recov to a      *)
(* superseded internal edge), scratch-SecessionDoubleOffSquarePW /         *)
(* -ArcShortPW / -EndsResiduePW / -ValueStablePW (the proof-wins costs,    *)
(* with balances in the traces).                                           *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base).  Run (stream + checkpoint,       *)
(* local -metadir — the NFS throughput trap):                              *)
(*   ./bin/tlc -checkpoint 4 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       -config SecessionDoubleSupWins.cfg SecessionDouble.tla            *)
(* plus a simulation leg each: ./bin/tlc -simulate -depth 60 -config ...   *)
(***************************************************************************)

EXTENDS Secession, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {D}
ByzantineValue == {D}          \* the stuck party IS the double signer
CrashedValue   == {}           \* it equivocates rather than crashing
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* the double vote is the subject
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue == "equiv-any"
SecessionModeValue == "void"
ArcValue == <<E, A, B, C>>

(* RecoveryEnabled and SupOutranksDouble vary per cfg; a TLC cfg overrides
   a definition only with another defined name, hence these two. *)
TrueValue  == TRUE
FalseValue == FALSE

(* Pin the ring's five tally edges including the wrap {E,A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* The SecessionVoid geometry, carried over verbatim: deadbeat, internal/
   boundary split, end nodes, and the non-empty remote set (the ContainN5
   non-vacuity rule). *)
ASSUME /\ Deadbeats = {D}
       /\ InternalEdges = {{E, A}, {A, B}, {B, C}}
       /\ NonArcEdges = {{C, D}, {D, E}}
       /\ WinnerEnd = C /\ LoserEnd = E
       /\ RemoteParties = {A, B}

(* The wave geometry: D sits at route position 4, so once its double vote
   exists the repair boundary is XStarPos = 4 and exactly the edges
   delivering at RIdx <= 4 are reversible — two superseded internal edges
   plus the boundary edge {C,D}; {D,E} and the wrap {E,A} stay beyond the
   wave (where the ranking-vs-wave overlap bites). *)
ASSUME /\ Pos(D) = 4
       /\ RIdx({A, B}) = 2 /\ RIdx({B, C}) = 3 /\ RIdx({C, D}) = 4
       /\ RIdx({D, E}) = 5 /\ RIdx({E, A}) = 6

--------------------------------------------------------------------------------
(* Per-carrier invariants.                                                   *)
--------------------------------------------------------------------------------

(* ReversibleEdges as a state invariant (the RecoveryContainN5 GeometryInv
   shape): D is the only possible equivocator, so the set is empty until
   its double exists and then exactly the three RIdx <= 4 edges. *)
GeometryInvSD ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {}
                      ELSE {{A, B}, {B, C}, {C, D}}

WaveOrderedSD == /\ recov[{B, C}] => recov[{A, B}]
                 /\ recov[{C, D}] => recov[{B, C}]

PayeeSideNeverReversedSD == ~recov[{D, E}] /\ ~recov[{E, A}]

(* Once every chit stands and the wave has fully run (Recovery's WaveDone),
   no honest party is short at the SECESSION value layer (Intended = 0 on a
   cycle) and the equivocator D bears the amount — the SettledNoHonestShort
   / XBearsAmount pair restated over BalS.  Checked on the two recovery-
   armed cfgs under BOTH rankings.  On the NoRec cfgs the pair would be
   VACUOUS, so it is not checked there: all-commit needs D's C, D's only
   vote action is the double, the double makes three edges reversible, and
   with recovery off none is ever reversed — WaveDone is unreachable. *)
SettledNoHonestShortSD == WaveDone => \A n \in Honest : BalS(n) >= 0

XBearsAmountSD == (ProducedEquivs # {} /\ WaveDone) => BalS(D) = -1

(* Sup-wins + wave armed, the exact quiescent pin: secession landed and
   both boundary edges committed late.  While the wave has not reached the
   boundary edge {C,D}, the 13.633 residue stands (C = -1, E = +1, owed
   between the two ends); once recov[{C,D}] attaches, the wave hands C's
   loss to the CHEAT: C = 0, D = -1, E stays +1 (E's receive edge {D,E} is
   beyond the wave and stands).  The internal edges are superseded and
   sup-wins keeps them value-none throughout, recov or not. *)
BalancePinSD ==
    (SecessionDone /\ BoundaryCommitted) =>
        IF recov[{C, D}]
        THEN BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = 0
             /\ BalS(D) = -1 /\ BalS(E) = 1
        ELSE BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = -1
             /\ BalS(D) = 0 /\ BalS(E) = 1

(* Sup-wins without the wave: 13.633's BalancePinN5, verbatim — the fraud
   proof alone changes no balance under sup-wins. *)
BalancePinSDNoRec ==
    /\ (SecessionDone /\ BoundaryCommitted) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = -1
            /\ BalS(D) = 0 /\ BalS(E) = 1)
    /\ (SecessionDone /\ NoOldCommitOutside) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = 0
            /\ BalS(D) = 0 /\ BalS(E) = 0)

--------------------------------------------------------------------------------
(* Vacuity / reachability probes (deliberately FALSE "invariants", checked  *)
(* from scratch .cfgs; each VIOLATION is a witness).                         *)
--------------------------------------------------------------------------------

(* The double-signer-during-secession state is reachable: D's two vote
   faces both exist while the arc has fully seceded. *)
ProbeNoDoubleDuringSecede == ~(HasDoubleSig(AllHeld) /\ SecessionDone)

(* Proof-wins: a superseded internal edge really reads value again — the
   fraud proof re-opened a seceded edge. *)
ProbeNoSupReopen == ~(\E e \in InternalEdges : sup[e] /\ OldEdgeValue(e))

(* Recovery-armed: the wave really attaches recov to a superseded internal
   edge (harmless under sup-wins — the value is none both ways; witnessed
   so the overlap is not an untested corner). *)
ProbeNoWaveOnSeceded == ~(\E e \in InternalEdges : sup[e] /\ recov[e])

================================================================================
