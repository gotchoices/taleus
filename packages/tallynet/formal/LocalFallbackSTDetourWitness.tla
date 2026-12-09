----------------------- MODULE LocalFallbackSTDetourWitness -----------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackSilentTimely's DETOUR / GEOMETRY     *)
(* finding (Step 3 = Delay + 1 — the naive intact-route spacing — FAILS    *)
(* past a dark relay; ProbeNoStrandL deliberately FALSE) — a scratch-only  *)
(* module, never a verdict carrier.  The ending needs a precisely ordered  *)
(* run: D crashes BEFORE relaying anything; the payee E votes at Expire;   *)
(* the proof must then DETOUR payer-ward over the closing link, E -> A ->  *)
(* B -> C, 3 message hops at Delay 2 each (arrival 1 + 3*2 = 7) against    *)
(* C's 2-position deadline on {B,C} (1 + 2*3 = 7): same tick, and the      *)
(* sign wins — C deadline-releases {B,C} at 7 while the B -> C delivery    *)
(* is still in flight; the proof then lands, C finalizes, its give {C,D}   *)
(* origs (never released — its only releaser D is dark) -> C = -1 with     *)
(* its receive released.  This module re-declares the same constants at    *)
(* the DETOUR values (Step 3 / Delay 2 / TimeLimit 7), mirrors the SAME    *)
(* three-duty wrapper (incl. the CrashL disjunct) and restricts the next   *)
(* relation: VoteL gated on D \in down (the crash comes first, so the      *)
(* proof can only detour), SignReleaseT to C ONLY (D's own release of      *)
(* {C,D} before its crash, or E's seek-arm release of {D,E}, would kill    *)
(* the {C,D} value), FinalizeL of C gated on HasReleaseL({B,C}) (the       *)
(* proof is applied only after the release won the race), DeadlineVoteL    *)
(* and RefinalizeL dropped.  SEARCH STEERS, not modelling assumptions.     *)
(*                                                                         *)
(* SOUNDNESS: every WNext disjunct is a LocalFallbackSilentTimely TNext    *)
(* disjunct, bare or with conjuncts ADDED, so with the same LInit every    *)
(* WSpec behaviour is a TSpec behaviour at these constants (and hence an   *)
(* LSpec behaviour).  A violation found here is a genuine                  *)
(* duty-compliant-timely-schedule witness; only the ABSENCE of a           *)
(* violation would mean nothing.                                           *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackSTDetourW.cfg -simulate \      *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackSTDetourWitness.tla                                  *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 7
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
StepValue         == 3
DelayBoundValue == TRUE
DelayValue      == 2

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

--------------------------------------------------------------------------------
(* LocalFallbackSilentTimely's three-duty wrapper, mirrored verbatim.         *)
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
    /\ (now >= Expire => HasVoteFace(Payee))
    /\ \A e \in TallyEdges : DutyOpenT(e) => now < ReleaseTimeL(e)
    /\ SyncedT

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : D \in down /\ VoteL(v)
    \/ \E n \in Nodes : PushL(n)
    \/ \E n \in Nodes \ {C} : FinalizeL(n)
    \/ (HasReleaseL({B, C}) /\ FinalizeL(C))
    \/ SignReleaseT(C)
    \/ \E n \in Nodes : CrashL(n)
    \/ DeliverL
    \/ TickT

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
