--------------------------- MODULE SilenceTwoCutsWitness ------------------------
(***************************************************************************)
(* WITNESS GENERATOR for SilenceTwoCuts's ProbeNoIsolatedShortTC — a       *)
(* scratch-only module, never a verdict carrier.  The permanent B-short    *)
(* ending needs a long ordered relay (every promise to D, D's vote back    *)
(* to X2, X2's one-sided finalisation, both crashes, nothing en route to   *)
(* B) that a uniform random walk over the FULL action set rarely hits.     *)
(* This module re-declares the same constants and init and restricts the   *)
(* next relation to the six actions the witness needs: Promise, Vote,      *)
(* Push, Deliver, Finalize, Crash.                                         *)
(*                                                                         *)
(* SOUNDNESS: every disjunct of WNext is a disjunct of Silence!SNext and   *)
(* WInit = SInit, so every behaviour of WSpec is a behaviour of SSpec —    *)
(* restriction can only REMOVE behaviours, never add.  A violation found   *)
(* here is therefore a genuine reachable-state witness for                 *)
(* SilenceTwoCuts.tla's SSpec (recorded as such in the README); only the   *)
(* ABSENCE of a violation here would mean nothing.                         *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-SilenceTwoCutsWitness.cfg -simulate \       *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       SilenceTwoCutsWitness.tla                                         *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, X1, B, X2, C, D

CyclesValue    == {}
PolylinesValue == { <<A, X1, B, X2, C, D>> }
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {X1, X2}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

ASSUME TallyEdges = {{A, X1}, {X1, B}, {B, X2}, {X2, C}, {C, D}}

(* The restricted next: a strict subset of SNext's disjuncts. *)
WNext ==
    \/ \E p \in Participants : PromiseS(p)
    \/ \E v \in Voters : VoteS(v)
    \/ \E n \in Nodes : PushS(n) \/ FinalizeS(n) \/ CrashS(n)
    \/ DeliverS

WSpec == SInit /\ [][WNext]_varsS

(* The probe, verbatim from SilenceTwoCuts.tla (module duplication — TLC
   configs cannot reach across modules; mirror any edit by hand). *)
ReachableByBW ==
    held[B] \cup UNION { m.sigs : m \in { mm \in BagToSet(net) : mm.to = B } }

ProbeNoIsolatedShortW ==
    ~(/\ X1 \in down
      /\ X2 \in down
      /\ BalS(B) = -1
      /\ Classify(ReachableByBW) # "commit")

==============================================================================
