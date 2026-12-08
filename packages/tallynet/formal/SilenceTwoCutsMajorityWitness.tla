----------------------- MODULE SilenceTwoCutsMajorityWitness -------------------
(***************************************************************************)
(* WITNESS GENERATOR for SilenceTwoCutsMajority's ProbeNoIsolatedShortTCM  *)
(* — the strict-majority twin of SilenceTwoCutsWitness, a scratch-only     *)
(* module, never a verdict carrier.  Same route <<A,X1,B,X2,C,D>>, but     *)
(* Voters = all six, CommitNeed = VoidNeed = 4 (strict majority of 6).     *)
(* The permanent B-short ending is RARER here than under payee-decides and *)
(* a uniform random walk over the full action set did not reach it, so     *)
(* this module reuses SilenceTwoCutsWitness's steer.                       *)
(*                                                                         *)
(* WHY IT IS STILL REACHABLE (the base-independence point): for X2 to      *)
(* one-sidedly ratify {B,X2} it must classify commit — FOUR commit votes   *)
(* in held[X2].  The votes reaching X2 WITHOUT passing through B are only   *)
(* {X2, C, D} = three; the fourth must relay payer-side (A/X1/B) THROUGH    *)
(* B.  But a vote merely passing through B does not give B a deciding set:  *)
(* B still needs four, and the payee-side votes (C, D) never flow back to   *)
(* B unless X2 pushes them before it crashes.  So X2 can reach four while   *)
(* B cannot — the same isolated-victim asymmetry as payee-decides, now      *)
(* vote-count-mediated.  (If both silences crash before the fourth vote     *)
(* lands at X2 it is a STALL, not a short — no one ends below even.)        *)
(*                                                                         *)
(* This module re-declares the same constants and init and restricts the   *)
(* next relation to the six actions the witness needs: Promise, Vote,      *)
(* Push, Deliver, Finalize, Crash.  The Crash disjunct carries the same    *)
(* state GUARD as the payee-decides witness, edge[{B,X2}] = "commit": a     *)
(* silence may not go dark until X2 has one-sidedly ratified {B,X2}.  It is *)
(* a search steer, not a modelling assumption — it keeps the silences live *)
(* past the long relay a uniform walk quiesces before completing.          *)
(*                                                                         *)
(* SOUNDNESS: identical to SilenceTwoCutsWitness.  Every WNext STEP         *)
(* satisfies Silence!SNext — four disjuncts are SNext disjuncts verbatim,   *)
(* the fifth conjoins a state guard onto CrashS(n) (a guarded crash is      *)
(* still a crash, so it still implies SNext).  With WInit = SInit this      *)
(* gives [WNext]_varsS => [SNext]_varsS, so every behaviour of WSpecM is a  *)
(* behaviour of SilenceTwoCutsMajority's SSpec.  A violation found here is  *)
(* therefore a genuine reachable-state witness for that SSpec; only the     *)
(* ABSENCE of a violation here would mean nothing.                          *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-SilenceTwoCutsMajorityWitness.cfg \         *)
(*       -simulate -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       SilenceTwoCutsMajorityWitness.tla                                 *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, X1, B, X2, C, D

CyclesValue    == {}
PolylinesValue == { <<A, X1, B, X2, C, D>> }
VotersValue    == {A, X1, B, X2, C, D}  \* every participant votes
ByzantineValue == {}
CrashedValue   == {X1, X2}
CommitNeedValue == 4               \* strict majority of 6
VoidNeedValue   == 4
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
   the one-sided ratification of {B,X2} (see the header SOUNDNESS note). *)
WNextM ==
    \/ \E p \in Participants : PromiseS(p)
    \/ \E v \in Voters : VoteS(v)
    \/ \E n \in Nodes : PushS(n) \/ FinalizeS(n)
    \/ (edge[{B, X2}] = "commit" /\ \E n \in Nodes : CrashS(n))
    \/ DeliverS

WSpecM == SInit /\ [][WNextM]_varsS

(* The probe, verbatim from SilenceTwoCutsMajority.tla (module duplication —
   TLC configs cannot reach across modules; mirror any edit by hand). *)
ReachableByBWM ==
    held[B] \cup UNION { m.sigs : m \in { mm \in BagToSet(net) : mm.to = B } }

ProbeNoIsolatedShortWM ==
    ~(/\ X1 \in down
      /\ X2 \in down
      /\ BalS(B) = -1
      /\ Classify(ReachableByBWM) # "commit")

==============================================================================
