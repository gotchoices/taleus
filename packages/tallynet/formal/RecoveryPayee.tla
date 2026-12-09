----------------------------- MODULE RecoveryPayee -----------------------------
(***************************************************************************)
(* Recovery with the equivocator as the PAYEE (13.4881): linear lift       *)
(* <<A, B, C, D>> (payer A, payee D), Voters = {A, B, D} (the payee is a   *)
(* voter here — it must be, to vote-equivocate), strict majority 2/3,      *)
(* Byzantine = {D} — X = D at route position 4, the payee end.             *)
(*                                                                         *)
(* GEOMETRY.  Everything lies on the payer's side of the payee: XStarPos   *)
(* = 4 once D's double vote exists, so ReversibleEdges = THE WHOLE ROUTE,  *)
(*   {{A,B}, {B,C}, {C,D}}   (RIdx 2, 3, 4 — all <= 4),                    *)
(* pinned both ways by GeometryInvPayee.  The wave runs the full chain:    *)
(* A reverses {A,B}, B passes it to {B,C}, C reverses {C,D} — C is the     *)
(* giver on the payee's own tally; D (byzantine) never attaches.  The      *)
(* lift fully unwinds.                                                     *)
(*                                                                         *)
(* Expected steady state after a committed lift + full recovery: EVERY     *)
(* party at Bal = 0 (FullUnwindEven).  The cheating payee ends having      *)
(* given nothing and received nothing — Bal(D) = 0, i.e. the payee that    *)
(* cheated GETS NO PAYMENT and harms no honest party (XPayeeGetsNothing).  *)
(* The payer A ends at 0 > Intended(A) = -1: its payment came back, so     *)
(* the payer — and only the payer — ends ABOVE its naive expectation,      *)
(* while the cheating payee is the only party BELOW its own (+1).          *)
(* XBearsAmount (Bal(XStar) = -1) is deliberately NOT checked: it states   *)
(* the INTERMEDIARY shape of "X bears the amount" (gave on a standing      *)
(* payee-side tally, receipt reversed); a payee has no payee-side tally    *)
(* to have given on, so the damage it bears is the forfeited receipt —    *)
(* Bal = 0 against an intended +1 — which XPayeeGetsNothing pins.          *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec): INVARIANTS TypeInvariantR,               *)
(* SettledNoHonestShort, XPayeeGetsNothing, FullUnwindEven,                *)
(* GeometryInvPayee, WaveOrderedPayee, ReversedStaysReversible,            *)
(* VoidSafety; PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.  *)
(* Expected: ALL HOLD.  Non-vacuity: ProbeNoFullRecovery (Recovery.tla)    *)
(* must be VIOLATED from scratch-RecoveryPayeeProbe.cfg — the full-unwind  *)
(* state (equivocation produced, every chit good, all three tallies        *)
(* reversed) is really reached.                                            *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryPayee.tla    *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, D}
ByzantineValue == {D}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* X's double vote is the proof under test
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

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
