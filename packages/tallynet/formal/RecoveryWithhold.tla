---------------------------- MODULE RecoveryWithhold ---------------------------
(***************************************************************************)
(* ABUSE CASE 2 (13.4882): WITHHOLD-THEN-REVEAL.  Linear lift              *)
(* <<A, B, C, D>> (payer A, payee D), Voters = {A, B, C}, strict majority  *)
(* 2/3, Byzantine = {B} — the equivocator X sits at route position 2, so   *)
(* its payee-side DIRECT partner is Y = C and Y's OTHER partner is the     *)
(* remote payee D (the cascade question needs that extra hop; the base     *)
(* RecoveryVoteEquiv config put X at position 3 for the wave probes and    *)
(* has no honest party beyond Y).                                          *)
(*                                                                         *)
(* THE ATTACK: X signs both vote faces, lets the lift look committed       *)
(* (partners release reserved capacity — H1; CAPACITY IS OUTSIDE THE       *)
(* MODEL, the README marks that claim reasoning), and reveals the second   *)
(* face long afterward.  THE WITHHOLD NEEDS NO NEW ACTION:                 *)
(* ByzVoteEquivocate already injects each face as its own message, X's own *)
(* Push is never forced (byzantine nodes get no fairness), and delivery is *)
(* nondeterministic — "reveals it long afterward" is TLC choosing to       *)
(* deliver the second face after every chit went good.  The late reveal is *)
(* a LATE DELIVERY OF AN OLD SIGNATURE, not a new one, exactly as the      *)
(* ticket requires; HasProof reads held, so no honest holder can act       *)
(* before the late face actually arrives.                                  *)
(*                                                                         *)
(* WHAT THE MODEL PROVES (balances; the capacity/timing harm is value-     *)
(* layer reasoning): however late the reveal lands,                        *)
(*   - YLossBounded (STATE INVARIANT, every reachable state — transients   *)
(*     included): Bal(C) >= Intended(C) - 1 — Y is never more than ONE     *)
(*     unit (the modelled Bound) below its intention;                      *)
(*   - RemoteNeverShort (state invariant): Bal(D) >= 0 — the loss never    *)
(*     cascades past Y to Y's other partner;                               *)
(*   - at quiescence (SettledNoHonestShort + WithholdFinalPinned) Y ends   *)
(*     WHOLE: the late proof only enables reversal on the PAYER's side of  *)
(*     X ({A,B} is the only reversible tally — GeometryInvWithhold), X     *)
(*     bears the amount (XBearsAmount: Bal(B) = -1), A is repaid, D keeps  *)
(*     the payment.  "Repeating" the trick is a multi-lift question        *)
(*     outside this single-lift abstraction (README reasoning): each       *)
(*     repetition is one more lift bounded the same way.                   *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec — no byzantine attach here; X only         *)
(* withholds): INVARIANTS TypeInvariantR, SettledNoHonestShort,            *)
(* XBearsAmount, YLossBounded, RemoteNeverShort, WithholdFinalPinned,      *)
(* GeometryInvWithhold, PayeeSideNeverReversedWithhold,                    *)
(* ReversedStaysReversible, VoidSafety; PROPERTIES RecoveryStable,         *)
(* CommitStable, BoundaryMonotone.  Expected: ALL HOLD.                    *)
(* Non-vacuity (scratch .cfgs, violations = witnesses):                    *)
(*   ProbeNoWithheldCommit — the withheld state really occurs: every chit  *)
(*     good, X's double vote signed, and NO honest holder has the proof    *)
(*     yet (the lift "looks committed" while the second face is parked);   *)
(*   ProbeNoLateRepair — a reversal attached while every chit stands good  *)
(*     (the repair really lands after full commitment).                    *)
(* Every path reaching the second witness state with the first one in its  *)
(* past is a withhold-then-reveal run; held sets only grow, so the proof   *)
(* arriving late cannot be retracted early.                                *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryWithhold.tla *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {B}          \* X: equivocates, withholds the second face
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* X's double vote, delivered at TLC's leisure
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

AllGood == \A e \in TallyEdges : edge[e] = "commit"

(* The ticket's YLossBounded, as a plain STATE INVARIANT: Y = C is never
   more than one unit (the modelled per-party Bound) below its intention,
   in ANY reachable state — mid-wave, mid-reveal, anywhere.  (At quiescence
   SettledNoHonestShort sharpens this to Bal(C) >= 0.) *)
YLossBounded == Bal(C) >= Intended(C) - 1

(* Containment: the exposure stops at Y — Y's other partner, the remote
   payee D, is never short in any reachable state (its one tally only ever
   pays it). *)
RemoteNeverShort == Bal(D) >= 0

(* With X at position 2 the payer side is the single tally {A,B}; both of
   Y's tallies are payee-side and never reversible. *)
GeometryInvWithhold ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}}

PayeeSideNeverReversedWithhold == ~recov[{B, C}] /\ ~recov[{C, D}]

WithholdFinalPinned ==
    (ProducedEquivs # {} /\ WaveDone) =>
        /\ Bal(A) = 0      \* the payer's payment came back
        /\ Bal(B) = -1     \* X bears the amount, however late the reveal
        /\ Bal(C) = 0      \* Y whole at the chit layer
        /\ Bal(D) = 1      \* the payee keeps the payment

(* Deliberately FALSE probes (one scratch .cfg each; violation = witness):
   ProbeNoWithheldCommit — every chit good, the double vote exists, and no
   honest holder can prove it yet: the committed-while-withheld state;
   ProbeNoLateRepair — the reversal lands while every chit stands good. *)
ProbeNoWithheldCommit ==
    ~(/\ AllGood
      /\ ProducedEquivs # {}
      /\ \A n \in Honest : ~HasProof(held[n]))

ProbeNoLateRepair == ~(AllGood /\ recov[{A, B}])

==============================================================================
