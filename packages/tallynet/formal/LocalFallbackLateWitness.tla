----------------------- MODULE LocalFallbackLateWitness -----------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackLate's C-short (Q4, ProbeNoStrandL   *)
(* at C) — a scratch-only module, never a verdict carrier (the             *)
(* LocalBreakSilentWitness technique applied to the TIMELY wrapper).  The  *)
(* ending needs a long ordered run: the clock driven to C's per-position   *)
(* deadline 3 with the payee D never voting (every tick discharging the    *)
(* sync duty on the way), duty 2 then forcing C's release of {B,C}, and    *)
(* ONLY THEN D's vote + finalize putting the {C,D} orig on the record —    *)
(* C = -1 with its receive released.  A uniform random walk rarely hits    *)
(* that order (600,000 traces at depth 40 over LocalFallbackLate, no       *)
(* hit).  This module re-declares the same constants and mirrors the SAME  *)
(* four-duty wrapper (SignReleaseT / DutyOpenT / SyncedT / FinalizedT /    *)
(* TickT verbatim from LocalFallbackLate.tla — ApplyDuty is TRUE there     *)
(* and the FinalizedT conjunct is kept unconditionally here) and restricts *)
(* the next relation: VoteL gated on HasReleaseL({B,C}) (the vote comes    *)
(* AFTER the forced release — the "late commit" this witness exists to     *)
(* show), DeadlineVoteL dropped.  These are SEARCH STEERS, not modelling   *)
(* assumptions.                                                            *)
(*                                                                         *)
(* SOUNDNESS (LocalBreakSilentWitness's argument, one wrapper up): every   *)
(* WNext disjunct is a LocalFallbackLate TNext disjunct, bare or with      *)
(* conjuncts ADDED — a strengthened disjunct still implies TNext — so      *)
(* with the same LInit, [WNext]_varsL => [TNext]_varsL: every WSpec        *)
(* behaviour is a TSpec behaviour over LocalFallbackLate's constants (and  *)
(* hence an LSpec behaviour).  A violation found here is a genuine         *)
(* duty-compliant-schedule witness for that module; only the ABSENCE of a  *)
(* violation would mean nothing.                                           *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackLateShortW.cfg -simulate \     *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackLateWitness.tla                                      *)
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
(* LocalFallbackLate's four-duty wrapper, mirrored verbatim (ApplyDuty TRUE  *)
(* folded in).                                                               *)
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

FinalizedT ==
    \A n \in Nodes \ down :
        Classify(held[n]) = "pending" \/ decision[n] = Classify(held[n])

TickT ==
    /\ TickL
    /\ \A e \in TallyEdges :
           (Receiver(e) # Payee /\ DutyOpenT(e)) => now < ReleaseTimeL(e)
    /\ SyncedT
    /\ FinalizedT

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : HasReleaseL({B, C}) /\ VoteL(v)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ SignReleaseT(n)
    \/ DeliverL
    \/ TickT

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
