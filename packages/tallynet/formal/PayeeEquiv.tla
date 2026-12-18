------------------------------ MODULE PayeeEquiv -------------------------------
(***************************************************************************)
(* "Payee decides" (13.489), equivocation leg: the payee is the SOLE       *)
(* decider AND it cheats.  Linear lift <<A, B, C, D>> (payer A, payee D),  *)
(* Voters = {D}, CommitNeed = VoidNeed = 1, Byzantine = {D}, vote          *)
(* equivocation on, recovery layer on ("equiv-any").  D's double vote      *)
(* commits the lift (CommitCountCW counts its C — the chits are GOOD       *)
(* before any reversal; the wave reverses already-good chits, it never     *)
(* manufactures one: Contribution is 0 on a non-committed edge) and the    *)
(* same double vote is the proof that licenses the full unwind.            *)
(*                                                                         *)
(* GEOMETRY: identical to RecoveryPayee (13.4881) — XStarPos = Pos(D) = 4  *)
(* once D's double vote exists, ReversibleEdges = the whole route          *)
(* {{A,B},{B,C},{C,D}}, the wave runs the full chain and the lift fully    *)
(* unwinds.  The invariants are RecoveryPayee's verbatim; the DELTA is the *)
(* voter set: there, D was one voter of three under 2/3 and its lone NC    *)
(* could never void anything; HERE the sole voter's NC face ALONE          *)
(* transiently voids any holder that sees the NC before the C              *)
(* (VoidCountCW = 1 >= VoidNeed = 1) — commit-wins' Refinalize heals that  *)
(* to commit when the C arrives, and VoidSafety holds at the lock (NCset = *)
(* {D}, count 1 >= 1).  So "the lift never void-settles" is true only of   *)
(* the QUIESCENT state (WaveDone requires every edge committed), not of    *)
(* every holder transient — recorded honestly in README § 13.489.          *)
(*                                                                         *)
(* Expected steady state (checked): every party at Bal = 0                 *)
(* (FullUnwindEven) — the cheating payee forfeits its payment (Bal(D) = 0  *)
(* against intended +1, XPayeeGetsNothing) and NO honest party is left     *)
(* short (SettledNoHonestShort), including D's own partner C, which        *)
(* reverses {C,D} and gets its value back.  Unlike the referee case        *)
(* (13.4883, the nominator pays), there is no third party to absorb the    *)
(* loss: the sole decider that cheats pays itself.  Proof carriage:        *)
(* ByzVoteEquivocate(D) pushes both faces to Peers(D) ∋ C, so an honest    *)
(* holder (C) comes to hold Equiv = {D}; the wave is gated on HasProof, so *)
(* WaveDone is reachable only through an honest proof-holder.              *)
(*                                                                         *)
(* Containment is VACUOUS on this N = 4 route (every node is in ByzNbhd of *)
(* D) — no containment claim is made here; RecoveryContainN5 owns the      *)
(* remote-edge separation.                                                 *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec): INVARIANTS TypeInvariantR,               *)
(* SettledNoHonestShort, XPayeeGetsNothing, FullUnwindEven,                *)
(* GeometryInvPayee, WaveOrderedPayee, ReversedStaysReversible,            *)
(* VoidSafety; PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.  *)
(* Expected: ALL HOLD.  Non-vacuity: ProbeNoFullRecovery (Recovery.tla)    *)
(* must be VIOLATED from scratch-PayeeEquivProbe.cfg (run with -simulate:  *)
(* the full-unwind state is deep) — the full-unwind state (equivocation    *)
(* produced, every chit good, all three tallies reversed) is really        *)
(* reached under the sole-voter rule.                                      *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base + live AttachRecovery).  Run from  *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> PayeeEquiv.tla       *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter
ByzantineValue == {D}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1                \* Expire > TimeLimit: no clock void, ever
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE        \* X's double vote is the proof under test
RefusalRuleValue == "commitwins"
\* NOTE: under the sole-voter rule (VoidNeed = 1) a holder that sees D's NC
\* before its C transiently locks void (VoidCountCW = 1); commit-wins'
\* Refinalize heals that to commit when the C arrives.  BENIGN here, but a
\* base WITHOUT Refinalize ("corrected"/"current") would leave that void
\* lock standing — do not port these constants off "commitwins" without
\* re-checking VoidSafety and Atomicity at that transient.
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* RecoveryPayee's invariants, verbatim (the geometry is the same payee
   boundary; only the voter set changed). *)

(* ReversibleEdges is the WHOLE route once X's double vote exists, empty
   before — the payee boundary exposes every tally. *)
GeometryInvPayee ==
    ReversibleEdges =
        IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}, {C, D}}

(* The wave order on the full chain: each tally reversed only after the one
   on its payer side (recov is monotone, so the implications are stable). *)
WaveOrderedPayee ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

(* The payee-shaped "X bears the amount": the cheating payee ends with
   nothing — its receipt was reversed and it had no payee-side tally to
   give on. *)
XPayeeGetsNothing == (ProducedEquivs # {} /\ WaveDone) => Bal(XStar) = 0

(* The full unwind: in the recovered steady state nobody moved any value —
   every party, honest or not, ends even. *)
FullUnwindEven ==
    (ProducedEquivs # {} /\ WaveDone) => \A n \in Nodes : Bal(n) = 0

==============================================================================
