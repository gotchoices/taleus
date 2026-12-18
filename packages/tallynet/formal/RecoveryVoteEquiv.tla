--------------------------- MODULE RecoveryVoteEquiv ---------------------------
(***************************************************************************)
(* The smallest recovery headline (13.488): linear lift <<A, B, C, D>>     *)
(* (payer A, payee D), Voters = {A, B, C} (every voter a participant),     *)
(* Byzantine = {C} with vote equivocation on — ONE equivocating            *)
(* INTERMEDIARY — strict majority 2/3, RefusalRule = "commitwins" (the     *)
(* base chit rule), RecoveryProof = "equiv-any", RecoveryEnabled = TRUE.   *)
(*                                                                         *)
(* GEOMETRY (the ticket sketches X = B; this module places X = C, and      *)
(* here is why).  The reversal wave must both RUN and STOP, and the        *)
(* mandated ProbeNoWave witness needs TWO reversed tallies — the wave      *)
(* passed on at least once.  With X = B the payer side holds only {A,B}:   *)
(* one reversible tally, so no state can ever violate ProbeNoWave and the  *)
(* no-vacuous-pass bar cannot be met.  With X = C:                         *)
(*   payer side  : {A,B}, {B,C}   (receiver positions 2, 3 <= Pos(C) = 3)  *)
(*   payee side  : {C,D}          (receiver position 4 — never reversible) *)
(* so the wave runs A -> {A,B}, then B -> {B,C} (B is an honest            *)
(* intermediary passing the reversal on), and stops at X = C, whose own    *)
(* giving tally {C,D} stands.  Expected steady state after a committed     *)
(* lift + full recovery: Bal(A) = 0 (its payment reversed), Bal(B) = 0     *)
(* (reversed on both sides), Bal(C) = -1 (X bears the amount), Bal(D) =    *)
(* +1 (the payee is paid).  D is not a voter (the payee just receives the  *)
(* proof), which keeps the vote lattice at 3 voters.                       *)
(*                                                                         *)
(* The deadline is quiescent (TimeLimit = 0 < Expire): no DeadlineVote.    *)
(* Honest NC votes still exist via RefuseVote — C must ByzEquivocate to    *)
(* deliver its promise, and its NP face can reach an honest voter before   *)
(* the promise set completes — so provisional voids and commit-wins        *)
(* Refinalize healing are both reachable here; the headline invariants     *)
(* condition on WaveDone (all chits good), which is exactly the case       *)
(* under test.                                                             *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec):                                          *)
(*   INVARIANTS TypeInvariantR, SettledNoHonestShort (the headline),       *)
(*   XBearsAmount (the damage lands on X), VoidSafety, and three           *)
(*   wiring/geometry guards defined below — GeometryInv (ReversibleEdges   *)
(*   is exactly the payer side, both ways), WaveOrdered ({B,C} reversed    *)
(*   only after {A,B}: WaveReached's order), PayeeSideNeverReversed (the   *)
(*   wave stops at X: {C,D} is never reversed).                            *)
(*   PROPERTIES RecoveryStable (reversal is append-only), CommitStable     *)
(*   (the recov layer never un-commits a decision).                        *)
(* Expected: ALL HOLD.  Non-vacuity: ProbeNoRecovery, ProbeNoWave and      *)
(* ProbeNoFullRecovery (Recovery.tla) must each be VIOLATED from scratch   *)
(* .cfgs; and the pinned scratch run (RecoveryEnabled = FALSE) must HOLD   *)
(* ProbeNoRecovery — recov is pinned by every wrapped action.              *)
(*                                                                         *)
(* NO ExploreFrontier (AttachRecovery stays live after all decisions       *)
(* lock).  Run from packages/tallynet/formal/:                             *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryVoteEquiv.tla *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {C}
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

(* Pin the linear-route shape (13.48): three tally edges, closing link
   <<D, A>> is message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Wiring/geometry guards — each one catches a specific mechanism bug:

   GeometryInv — ReversibleEdges is exactly the payer side of X once X's
   double vote exists anywhere, and empty before (Pos/Receiver/XStar
   wiring, checked both ways per the ticket).

   WaveOrdered — a payer-side tally further toward the payee is reversed
   only after the one before it toward the payer (WaveReached's order; recov is monotone, so the
   implication is stable).

   PayeeSideNeverReversed — the wave stops at X: X's payee-side giving
   tally is never reversed.  A bug that let it reverse would make X even
   and the payee short — XBearsAmount would also trip. *)
GeometryInv ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrdered == recov[{B, C}] => recov[{A, B}]

PayeeSideNeverReversed == ~recov[{C, D}]

==============================================================================
