--------------------- MODULE LocalFallbackLateSlackWitness ---------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackLate's THREE-duty B-strand (Q4       *)
(* slack leg, LateStrandContainedL violated AT B with ApplyDuty off) — a   *)
(* scratch-only module, never a verdict carrier.  The ending needs a       *)
(* precisely ordered run: D withholds its vote to tick 3 and votes +       *)
(* finalizes THERE (the {C,D} orig closes C's duty on {B,C} via the        *)
(* own-give-orig conjunct WITHOUT C releasing); the proof reaches C at 4   *)
(* (sync + Delay 1) and C sits on it UNAPPLIED (Finalize optional under    *)
(* three duties); the tick 4 -> 5 sync puts C's set in flight to B; at     *)
(* B's deadline 5 B is still proof-less with no orig on {B,C}, duty 2      *)
(* forces B's release of {A,B}; the proof then lands, C (or B) finalizes,  *)
(* {B,C} origs -> B = -1 with its receive released — the harm one seat     *)
(* BEYOND the payee's direct partner.  A uniform random walk rarely hits   *)
(* that order.  This module re-declares the same constants, mirrors the    *)
(* THREE-duty wrapper (LocalFallbackLate's TickT with the ApplyDuty        *)
(* conjunct dropped — exactly the ApplyDutyOffValue configuration) and     *)
(* restricts the next relation: VoteL gated on now >= 3 (the vote no       *)
(* earlier than C's deadline), SignReleaseT to B ONLY (C's seek-arm        *)
(* release of {B,C} after the {C,D} orig would kill the {B,C} orig),       *)
(* FinalizeL for B and C gated on HasReleaseL({A,B}) (the proof is         *)
(* applied only after the payer-side window closed), DeadlineVoteL and     *)
(* RefinalizeL dropped.  SEARCH STEERS, not modelling assumptions.         *)
(*                                                                         *)
(* SOUNDNESS: every WNext disjunct is a disjunct of LocalFallbackLate's    *)
(* TNext-with-ApplyDuty-off, bare or with conjuncts ADDED, so with the     *)
(* same LInit every WSpec behaviour is a behaviour of that spec (and       *)
(* hence of LSpec).  A violation found here is a genuine witness for the   *)
(* three-duty wrapper; only the ABSENCE of a violation would mean          *)
(* nothing.                                                                *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackLateSlackW.cfg -simulate \     *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackLateSlackWitness.tla                                 *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 5
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == FALSE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
SeekFallbackValue == TRUE
StepValue         == 2
DelayBoundValue == TRUE
DelayValue      == 1

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* LocalFallbackLate's wrapper with ApplyDuty OFF: the three-duty TickT.     *)
--------------------------------------------------------------------------------

SignReleaseT(n) ==
    /\ SignRelease(n)
    /\ ~\E f \in TallyEdges : Giver(f) = n /\ HasOrigL(f)

DutyOpenT(e) ==
    /\ Receiver(e) \notin down
    /\ edge[e] = "pending"
    /\ ~HasReleaseL(e)
    /\ Classify(held[Receiver(e)]) = "pending"
    /\ ~\E f \in TallyEdges : Giver(f) = Receiver(e) /\ HasOrigL(f)

SyncedT ==
    \A n \in Nodes \ down : \A m \in Peers(n) \ down :
        \/ held[n] \subseteq held[m]
        \/ \E msg \in BagToSet(net) : msg.to = m /\ held[n] \subseteq msg.sigs

TickT ==
    /\ TickL
    /\ \A e \in TallyEdges :
           (Receiver(e) # Payee /\ DutyOpenT(e)) => now < ReleaseTimeL(e)
    /\ SyncedT

(* LocalFallbackLate.LateStrandContainedL, re-declared verbatim (this module
   extends Local directly; same constants, same meaning). *)
LateStrandContainedW ==
    \A n \in Honest \ {C} :
        ~(/\ Intended(n) >= 0
          /\ BalL(n) < 0
          /\ \E e \in TallyEdges : n = Receiver(e) /\ HasReleaseL(e))

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : now >= 3 /\ VoteL(v)
    \/ \E n \in Nodes : PushL(n)
    \/ \E n \in {A, D} : FinalizeL(n)
    \/ \E n \in {B, C} : HasReleaseL({A, B}) /\ FinalizeL(n)
    \/ SignReleaseT(B)
    \/ DeliverL
    \/ TickT

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
