------------------------ MODULE LocalFallbackSTRaceWitness ------------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackSilentTimely's INTACT RACE (Step 1   *)
(* = Delay, one below the intact-route threshold — ProbeNoStrandL          *)
(* deliberately FALSE) — a scratch-only module, never a verdict carrier.   *)
(* The race needs a precisely ordered run (the LocalFallbackTimely race    *)
(* one node up: ~710,000 unsteered traces over LocalFallbackSilentTimely   *)
(* at Step 1 found nothing): all promises sync and the clock ticks to 1;   *)
(* the payee E votes commit at Expire WITHOUT finalizing (allowed under    *)
(* the three duties); the proof is pushed born 1; the tick to 2 puts the   *)
(* delivery and D's deadline on {C,D} (= Expire + 1*Step = 2) on the SAME  *)
(* tick; D deadline-releases {C,D} BEFORE the delivery; E then finalizes,  *)
(* {D,E} origs -> D = -1 with its receive released.  This module           *)
(* re-declares the same constants at the RACE values (Step 1 / Delay 1 /   *)
(* TimeLimit 4), mirrors the SAME three-duty wrapper and restricts the     *)
(* next relation: SignReleaseT to D ONLY (in particular E's seek-arm       *)
(* release of {D,E} at now 0 would make that tally value-dead), FinalizeL  *)
(* of the payee E gated on HasReleaseL({C,D}) (vote-without-finalize       *)
(* until the release has won the race), CrashL and DeadlineVoteL and       *)
(* RefinalizeL dropped (the INTACT race — the dark-relay geometry has its  *)
(* own witness, LocalFallbackSTDetourWitness).  SEARCH STEERS, not         *)
(* modelling assumptions.                                                  *)
(*                                                                         *)
(* SOUNDNESS: every WNext disjunct is a LocalFallbackSilentTimely TNext    *)
(* disjunct, bare or with conjuncts ADDED, so with the same LInit every    *)
(* WSpec behaviour is a TSpec behaviour at these constants (and hence an   *)
(* LSpec behaviour).  A violation found here is a genuine                  *)
(* duty-compliant-timely-schedule witness; only the ABSENCE of a           *)
(* violation would mean nothing.                                           *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackSTRaceW.cfg -simulate \        *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackSTRaceWitness.tla                                    *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {D}              \* allowed set; the steer never crashes it
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 4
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
StepValue         == 1
DelayBoundValue == TRUE
DelayValue      == 1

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
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : PushL(n)
    \/ \E n \in Nodes \ {E} : FinalizeL(n)
    \/ (HasReleaseL({C, D}) /\ FinalizeL(E))
    \/ SignReleaseT(D)
    \/ DeliverL
    \/ TickT

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
