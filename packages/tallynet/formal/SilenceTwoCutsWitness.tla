--------------------------- MODULE SilenceTwoCutsWitness ------------------------
(***************************************************************************)
(* WITNESS GENERATOR for SilenceTwoCuts's ProbeNoIsolatedShortTC — a       *)
(* scratch-only module, never a verdict carrier.  The permanent B-short    *)
(* ending needs a long ordered relay (every promise to D, D's vote back    *)
(* to X2, X2's one-sided finalisation, both crashes, nothing en route to   *)
(* B) that a uniform random walk over the FULL action set rarely hits.     *)
(* This module re-declares the same constants and init and restricts the   *)
(* next relation to the six actions the witness needs: Promise, Vote,      *)
(* Push, Deliver, Finalize, Crash.  The Crash disjunct additionally carries *)
(* a state GUARD, edge[{B,X2}] = "commit": a silence may not go dark until  *)
(* X2 has one-sidedly ratified {B,X2}.  This is not a modelling assumption  *)
(* about when crashes happen — it is a search steer.  A uniform walk over   *)
(* the ungated set crashes X1/X2 early and quiesces at ~17 steps, before    *)
(* the long relay that one-sidedly ratifies {B,X2} ever completes, so it    *)
(* never reaches the depth-~24 witness; plain BFS explodes on the message-  *)
(* bag breadth (depth 17 after 8 min, 28 M distinct).  Gating the crash     *)
(* keeps the silences live until the ratification lands, after which the    *)
(* walk is free to crash both and strand B.                                 *)
(*                                                                         *)
(* SOUNDNESS: every WNext STEP satisfies Silence!SNext.  Four of the five   *)
(* WNext disjuncts are SNext disjuncts verbatim; the fifth conjoins the     *)
(* state guard onto CrashS(n), which only STRENGTHENS that disjunct (a      *)
(* guarded crash is still a crash), so it still implies SNext.  With        *)
(* WInit = SInit this gives [WNext]_varsS => [SNext]_varsS, hence every     *)
(* behaviour of WSpec is a behaviour of SSpec — restriction/strengthening   *)
(* can only REMOVE behaviours, never add.  A violation found here is        *)
(* therefore a genuine reachable-state witness for SilenceTwoCuts.tla's     *)
(* SSpec (recorded as such in the README); only the ABSENCE of a violation  *)
(* here would mean nothing.                                                 *)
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

(* The restricted next: four SNext disjuncts verbatim, plus CrashS gated on
   the one-sided ratification of {B,X2} (see the header SOUNDNESS note —
   a guarded crash still implies SNext).  The gate keeps the silences live
   until X2 ratifies, so the walk reaches the deep strand witness. *)
WNext ==
    \/ \E p \in Participants : PromiseS(p)
    \/ \E v \in Voters : VoteS(v)
    \/ \E n \in Nodes : PushS(n) \/ FinalizeS(n)
    \/ (edge[{B, X2}] = "commit" /\ \E n \in Nodes : CrashS(n))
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
