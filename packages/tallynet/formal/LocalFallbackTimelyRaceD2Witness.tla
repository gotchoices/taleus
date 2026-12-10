--------------------- MODULE LocalFallbackTimelyRaceD2Witness ---------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackTimely's Delay-2 INTACT RACE (13.62: *)
(* Step 2 = Delay, one below the intact-route threshold Step 3 at Delay 2 *)
(* — ProbeNoStrandL deliberately FALSE) — a scratch-only module, never a   *)
(* verdict carrier.  The N4 intact race was found UNSTEERED at Delay 1     *)
(* (~98 s), but at Delay 2 the longer TimeLimit-4 timeline makes the exact *)
(* same-tick ordering too rare for unsteered search (no hit in 45.6 M      *)
(* states / 385 k traces at num=400000 -depth 50), so this generator       *)
(* steers to it, as the N5 race needed LocalFallbackSTRaceWitness.          *)
(*                                                                         *)
(* THE RACE.  Route <<A,B,C,D>>, payee D the sole voter.  All promises     *)
(* sync and the clock ticks to Expire = 1; D votes commit at 1 WITHOUT     *)
(* finalizing (allowed under the three duties); the proof is pushed; the   *)
(* clock ticks to 3, putting the 1-hop delivery D -> C (arrival             *)
(* Expire + 1*Delay = 3) and C's position-1 deadline on {B,C}              *)
(* (ReleaseTimeL = 1 + 1*Step = 3) on the SAME tick; C deadline-releases    *)
(* {B,C} BEFORE the delivery; D then finalizes, C's give {C,D} origs -> C   *)
(* = -1 with its receive {B,C} released.  C is the payee-adjacent relay     *)
(* (the N4 analogue of D in LocalFallbackSTRaceWitness).                    *)
(*                                                                         *)
(* STEER (restriction only): SignReleaseT to C ONLY (in particular D's      *)
(* seek-arm release of its own receive {C,D} at now 0 would make that       *)
(* tally value-dead and kill the strand), FinalizeL of the payee D gated    *)
(* on HasReleaseL({B,C}) (vote-without-finalize until the release has won   *)
(* the race), DeadlineVoteL and RefinalizeL dropped, no crash (the INTACT   *)
(* race).  SEARCH STEERS, not modelling assumptions.                        *)
(*                                                                         *)
(* SOUNDNESS: every WNext disjunct is a LocalFallbackTimely TNext disjunct, *)
(* bare or with conjuncts ADDED, so with the same LInit every WSpec         *)
(* behaviour is a TSpec behaviour at these constants (and hence an LSpec    *)
(* behaviour).  A violation found here is a genuine                         *)
(* duty-compliant-timely-schedule witness; only the ABSENCE of a violation  *)
(* would mean nothing.                                                      *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackTimelyRaceD2W.cfg -simulate \  *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackTimelyRaceD2Witness.tla                              *)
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
StepValue         == 2
DelayBoundValue == TRUE
DelayValue      == 2

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* LocalFallbackTimely's three-duty wrapper, mirrored verbatim.               *)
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
    \/ \E n \in Nodes \ {D} : FinalizeL(n)
    \/ (HasReleaseL({B, C}) /\ FinalizeL(D))
    \/ SignReleaseT(C)
    \/ DeliverL
    \/ TickT

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
