------------------------------ MODULE LocalMix3 -------------------------------
(***************************************************************************)
(* THE LEADING MIX, 3-party sanity carrier (13.6): the first module to     *)
(* arm the seek-then-sign fallback release (SeekFallback, 13.4897) and     *)
(* the recovery layer (RecoveryEnabled, 13.488) TOGETHER — the leading     *)
(* settlement candidate of lift-rules.md § The leading candidate: payee    *)
(* decides (sole voter), the release as written, recovery from a proven    *)
(* payee double signature, chits carrying their proof via held/gossip.     *)
(* Payment route <<A, B, C>> — payer A, relay B, payee C — small enough    *)
(* for COMPLETE searches, so verdicts here are proofs at this size; the    *)
(* study ticket (tallynet-formal-leading-mix-rfinal) grows this carrier    *)
(* to 4 parties.                                                           *)
(*                                                                         *)
(* THREE CONFIGS over this one module:                                     *)
(*   LocalMix3.cfg        — R-FINAL (LateRanking default "final"), the     *)
(*     payee C BYZANTINE and double-signing (AllowVoteEquiv): both armed   *)
(*     licences are reachable — releases on the payer side, reverses       *)
(*     everywhere (the boundary sits at the payee, every tally is          *)
(*     reversible).  Atomicity/EdgeAtomicity deliberately OFF (the         *)
(*     double-sign transient split, § 13.487); with the payee byzantine    *)
(*     nothing below reverse is ever strictly final (A21), so              *)
(*     FinalValueStableL bites only on reversed tallies here.              *)
(*   LocalMix3Repair.cfg  — the R-REPAIR twin (LateRanking "repair",       *)
(*     TypeInvariantL2 since reasserts appear; ConvergesL2 +               *)
(*     ConvergesMixL in place of ConvergesL; the re-conditioned rest       *)
(*     laws ContainmentNoReassertA / MixHealedEvenA in place of            *)
(*     CarriedContainmentA, whose plain antecedent contains the            *)
(*     mid-repair transient — see Local.tla 13.6 section).                 *)
(*   LocalMix3Honest.cfg  — Byzantine <- NoByzValue, R-final: recovery     *)
(*     armed yet structurally quiet (Equivs reads vote faces; an honest    *)
(*     sole payee never double-signs, so no proof can ever exist —         *)
(*     RecovInertL checked).  This is the HONEST-PAYEE finality leg:       *)
(*     FinalValueL's committed-clean and released arms are live, and       *)
(*     FinalValueStableL is checked over a space where values really       *)
(*     become final mid-run.                                               *)
(*                                                                         *)
(* CLOCK HORIZON (the ReleaseTimeL NOTE): positions 0/1 for {B,C}/{A,B},   *)
(* deadlines Expire + Grace + position * Step = 1/2 <= TimeLimit = 2 —     *)
(* the payer-side release window opens inside the clock (the LocalFallback *)
(* TimeLimit = 3 pattern scaled to 3 parties).  R-repair needs a commit    *)
(* to arrive AFTER a release: delivery and voting are not clock-gated, so  *)
(* a release at its deadline can still be followed by the proof's          *)
(* delivery and the reassert at the same tick — the horizon covers both    *)
(* (witnessed by scratch-LocalMix3CommitReassert's violation).             *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> -config <cfg> LocalMix3.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {C}              \* ... and may lie with both faces
NoByzValue     == {}               \* the honest-payee leg (LocalMix3Honest)
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2                \* covers the payer-side deadline (header)
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE        \* the double signature (ByzVoteEquivocate)
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE       \* the double-sign licence, ARMED (the mix)
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)

(* The 13.4897 fallback switches — the release as written, ARMED (the mix). *)
StepValue         == 1
SeekFallbackValue == TRUE

(* The 13.6 ranking switch: the repair twin selects this value. *)
LateRankingRepairValue == "repair"

(* The capacity probe layer: armed only by scratch-LocalMix3Overlift.cfg. *)
AllowLift2OnValue == TRUE

(* ----- 13.603 study selections (the fault legs; each used only by its own
   new cfg — no pre-existing cfg names any of these, so the three carrier
   configs above are untouched). ----- *)

(* The silent partner: the relay B may crash at any time (LocalMix3Silent). *)
CrashedRelayValue == {B}

(* The withholding relay: B byzantine, NOT a voter — it can sit on
   messages and refuse to answer, but no vote face of B exists, so no
   equivocation proof can ever form and recovery stays structurally dead
   (RecovInertL checked).  (LocalMix3RelayHide.) *)
ByzRelayValue == {B}

(* The collusion: payee + relay byzantine together (LocalMix3Collude);
   their one external tally is {A, B}. *)
ColludeValue == {B, C}

(* The coalition walk-away ceiling (UnitRangeA's coalition form, pinned
   for this instance): the {B, C} coalition's net is the sum over its
   external edges — here only {A, B} — so it is bounded by one
   direct-partner default. *)
CoalitionWalkAwayMixL == BalA(B) + BalA(C) \in -1..1

(* The withholding relay's gain really is walk-away-sized and real
   (deliberately FALSE, scratch cfg): byz B nets exactly +1 — its receive
   {A, B} value-live while its give {B, C} is dead. *)
ProbeNoRelayGainMixL == ~(BalA(B) = 1)

(* Pin the linear-route shape: two tally edges, closing link <<C, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

(* Containment geometry, all Byzantine selections (the pins are
   documentation; ByzNbhd/RemoteEdges are derived from Byzantine — a
   byzantine B neighbours both ends, so its neighbourhood is the whole
   route).  The IF chain preserves the exact prior truth for the
   pre-13.603 selections ({} and {C}). *)
ASSUME ByzNbhd    = (IF Byzantine = {} THEN {}
                     ELSE IF Byzantine = {C} THEN {B, C}
                     ELSE {A, B, C})
ASSUME RemoteEdges = (IF Byzantine = {} THEN {{A, B}, {B, C}} ELSE {})

================================================================================
