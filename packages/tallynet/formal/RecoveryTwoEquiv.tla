---------------------------- MODULE RecoveryTwoEquiv ---------------------------
(***************************************************************************)
(* TWO equivocators (13.4881): linear lift <<A, B, C, D, E>> (payer A,     *)
(* payee E), Voters = {A, B, D}, strict majority 2/3, Byzantine = {B, D}   *)
(* with vote equivocation on — the payer-side equivocator B at route       *)
(* position 2 and the nearest-to-payee equivocator D at position 4,        *)
(* deliberately NON-ADJACENT so every reversible tally has at least one    *)
(* honest endpoint to attach it ({B,C} is attached by its honest RECEIVER  *)
(* C — the giver B is byzantine; AttachRecovery's either-endpoint rule).   *)
(*                                                                         *)
(* THE CLAIM (the plan's "the one closest to the payee decides"): the      *)
(* result depends only on XStar.  Boundary values, pinned by               *)
(* GeometryInvTwo:                                                         *)
(*   ProducedEquivs = {}     -> ReversibleEdges = {}                       *)
(*   ProducedEquivs = {B}    -> {{A,B}}                 (boundary 2)       *)
(*   D \in ProducedEquivs    -> {{A,B}, {B,C}, {C,D}}   (boundary 4 —      *)
(*     whether or not B also double-voted: the payer-side equivocator      *)
(*     changes NOTHING once the payee-most one is produced)                *)
(* {D,E} (RIdx 5) is never reversible (PayeeSideNeverReversedTwo).         *)
(*                                                                         *)
(* DISCOVERY ORDER — the adversarial core.  Faces are never removed, so    *)
(* ProducedEquivs only grows and XStarPos is monotone payee-ward           *)
(* (BoundaryMonotone).  Both orders are reachable states of this one       *)
(* model and TLC explores both:                                            *)
(*   farthest-first: B's double vote lands first (boundary 2), the wave    *)
(*     reverses {A,B}; D's lands later — the boundary JUMPS to 4, {A,B}    *)
(*     STAYS reversed (RecoveryStable + ReversedStaysReversible: the       *)
(*     grown ReversibleEdges still contains it) and {B,C}, {C,D} become    *)
(*     newly reversible — nothing rolls back.  A model that recomputed     *)
(*     the boundary as a MIN, or off a shrinking set, would have to undo   *)
(*     {A,B}; BoundaryMonotone is the guard against exactly that bug.      *)
(*   nearest-first: D's lands first (boundary 4, all three reversible at   *)
(*     once); B's later changes nothing (max unchanged).                   *)
(* Either way the quiescent state is THE SAME, pinned exactly by           *)
(* FinalPinnedTwo: recov = {{A,B},{B,C},{C,D}} and balances A 0, B 0,      *)
(* C 0, D -1, E +1 — every honest party even or whole, the payee paid,     *)
(* the NEAREST-TO-PAYEE equivocator D bears the amount (XBearsAmount),     *)
(* and the payer-side equivocator B — sitting on the reversed payer side — *)
(* ends EVEN (UpstreamEquivEven): reversed on both its tallies, it gains   *)
(* and bears nothing; its own double vote neither shields D nor creates a  *)
(* second, conflicting boundary.                                           *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec): INVARIANTS TypeInvariantR,               *)
(* SettledNoHonestShort, XBearsAmount, GeometryInvTwo, WaveOrderedTwo,     *)
(* PayeeSideNeverReversedTwo, UpstreamEquivEven, FinalPinnedTwo,           *)
(* ReversedStaysReversible, VoidSafety; PROPERTIES RecoveryStable,         *)
(* CommitStable, BoundaryMonotone.  Expected: ALL HOLD.                    *)
(* Non-vacuity — FOUR deliberately-false probes, one scratch .cfg each,    *)
(* each violation a reachability witness:                                  *)
(*   ProbeNoFarFirst      (scratch-RecoveryTwoFarProbe.cfg)  — the         *)
(*     farthest-first order really happens: only B produced, {A,B}         *)
(*     already reversed under the small boundary;                          *)
(*   ProbeNoBoundaryJump  (scratch-RecoveryTwoJumpProbe.cfg) — the jump    *)
(*     state: both produced, the old reversal standing, the newly          *)
(*     exposed side not yet done;                                          *)
(*   ProbeNoNearFirstDone (scratch-RecoveryTwoNearProbe.cfg) — the         *)
(*     nearest-first order: the full wave ran while B never double-voted;  *)
(*   ProbeNoBothFull      (scratch-RecoveryTwoFullProbe.cfg) — the         *)
(*     FinalPinnedTwo antecedent is reachable: both produced, every chit   *)
(*     good, wave fully run.                                               *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryTwoEquiv.tla *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {A, B, D}
ByzantineValue == {B, D}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* both double votes are the proofs under test
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* The boundary as a function of WHICH equivocators are produced — the
   payee-most one decides, the payer-side one adds nothing (module comment). *)
GeometryInvTwo ==
    ReversibleEdges =
        CASE ProducedEquivs = {}     -> {}
          [] ProducedEquivs = {B}    -> {{A, B}}
          [] OTHER                   -> {{A, B}, {B, C}, {C, D}}

WaveOrderedTwo ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

PayeeSideNeverReversedTwo == ~recov[{D, E}]

(* The payer-side equivocator, lying wholly on the reversed payer side, ends
   even — its own cheating neither gains it anything nor shields XStar. *)
UpstreamEquivEven ==
    (ProducedEquivs = {B, D} /\ WaveDone) => Bal(B) = 0

(* The both-orders convergence check: every quiescent state with both
   equivocators produced has the SAME recov and the SAME balances —
   whichever discovery order led there. *)
FinalPinnedTwo ==
    (ProducedEquivs = {B, D} /\ WaveDone) =>
        /\ \A e \in TallyEdges :
               recov[e] <=> e \in {{A, B}, {B, C}, {C, D}}
        /\ Bal(A) = 0
        /\ Bal(B) = 0
        /\ Bal(C) = 0
        /\ Bal(D) = -1
        /\ Bal(E) = 1

(* Deliberately FALSE probes — violations are the discovery-order
   reachability witnesses (module comment; one scratch .cfg each). *)
ProbeNoFarFirst == ~(ProducedEquivs = {B} /\ recov[{A, B}])

ProbeNoBoundaryJump ==
    ~(ProducedEquivs = {B, D} /\ recov[{A, B}] /\ ~recov[{C, D}])

ProbeNoNearFirstDone ==
    ~(/\ ProducedEquivs = {D}
      /\ recov[{A, B}] /\ recov[{B, C}] /\ recov[{C, D}])

ProbeNoBothFull == ~(ProducedEquivs = {B, D} /\ WaveDone)

==============================================================================
