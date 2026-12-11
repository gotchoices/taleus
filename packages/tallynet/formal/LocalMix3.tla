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

(* ----- 13.6335 leading-mix RE-CHECK switch overrides (Local.tla defaults
   all FALSE; each armed only by its own scratch-*Carry cfg — no
   pre-existing cfg names any of these, so every earlier config's state
   space is untouched, definitions only, the 13.603 byte-identity argument
   verbatim).  ON they arm the two leading-candidate pieces the 13.6 model
   layer left out (the give-committed release block and the carried proof),
   plus the payee-self-release block for the step-3 probe. ----- *)
GiveCommittedBlocksReleaseValue == TRUE
ChitCarriesProofValue           == TRUE
PayeeNeverReleasesValue         == TRUE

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

(* ----- 13.606 R-repair study selections and statements (each used only by
   the repair-leg cfgs of that ticket; no pre-existing cfg names any of
   these, so every earlier config's state space is untouched — definitions
   only, the 13.603 byte-identity argument verbatim). ----- *)

(* The release switch off — the final/repair identity pair
   (scratch-LocalMix3NoRel{Final,Repair}.cfg): with no release reachable,
   ReassertCommitL's HasReleaseL guard can never be met, so the two
   rankings must give byte-identical complete state counts.  This is the
   mechanized half of "the ranking bites only on the released-then-
   committed tally"; the collusion leg's identity is argued structurally
   (no honest receiver exists there, so SignRelease is dead). *)
NoReleaseValue == FALSE

(* MixHealedEvenA's non-vacuity (deliberately FALSE under R-repair,
   scratch-LocalMix3HonestHealedRest.cfg): the healed rest — every
   released tally re-committed AND re-asserted, recovery quiet — is
   reachable with a GENUINE reassert in it (the antecedent met other than
   by the clean ending). *)
ProbeNoMixHealedRestL ==
    ~(/\ AllDealtL
      /\ ReassertRestA
      /\ RecovQuietA
      /\ \E e \in TallyEdges : HasReassertL(e))

(* CanFixAloneA plus the R-repair leg: n is the receiver of a released,
   un-reasserted tally and HOLDS the deciding commit proof — ratifying
   (Finalize; commit-wins Refinalize stays live on a released or void
   edge) and then ReassertCommitL are n's OWN actions, no partner needed
   (both licences read exactly Classify(held[n]) = "commit"). *)
CanFixAloneRepairL(n) ==
    \/ CanFixAloneA(n)
    \/ /\ LateRanking = "repair"
       /\ \E e \in TallyEdges :
            /\ n = Receiver(e)
            /\ HasReleaseL(e) /\ ~HasReassertL(e)
            /\ Classify(held[n]) = "commit"

(* NeverStuckShortRestA with the repair leg (the "R-repair sibling" the
   13.603 one-step note names — added at the LOSS, not at the transient).
   EXPECTED: still VIOLATED over free schedules — at a rest the victim's
   fixing commit proof can be in the network (or never pushed), so the
   victim is short holding nothing; R-repair narrows the permanent loss
   to "the proof never arrives", it cannot abolish the in-flight window.
   The repair-side delta vs R-final is in the trace: the same rest is one
   delivery away from CanFixAloneRepairL, where R-final's victim stays
   unfixable with the proof IN HAND. *)
NeverStuckShortRestRepairA ==
    (AllDealtL /\ RecovQuietA) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) =>
                (BalA(n) >= Intended(n) \/ CanFixAloneRepairL(n))

(* The overlift's magnitude ceiling, reported beside OverliftShapeL: on a
   one-unit lift with one abstract second lift, the reservation never
   exceeds BoundL + 1 whatever road it took (Exposure1L <= 1 and
   Exposure2L <= 1 by construction). *)
OverliftCeilingL == \A e \in TallyEdges : ReservedL(e) <= BoundL + 1

(* ----- The recovery-aware exposure (13.606 finding).  This study is the
   first to arm lift2 BESIDE the recovery layer, and Exposure1L's
   RuleEffectL branch does not read recov: an orig landing on an
   already-REVERSED edge counts as reserved although its value is none
   (ContributionA's ~recov).  That opens a third road past BoundL with no
   reassert — recovery frees the slot (line 612's ~recov), lift2 reuses
   it, a late Finalize re-lands the orig — which breaks OverliftShapeL as
   written while the giver's VALUE exposure never left BoundL.  The
   recov-weighted forms below separate that accounting artifact from the
   two real roads (the reassert stack, and the NOTE's void-recommit). *)
Exposure1RecovL(e) == IF recov[e] THEN 0 ELSE Exposure1L(e)

ReservedRecovL(e) == Exposure1RecovL(e) + Exposure2L(e)

(* True (value-weighted) overlift: deliberately FALSE under R-repair with
   lift2 armed — the reassert road carries real value past BoundL. *)
ProbeNoOverliftRecovL ==
    \A e \in TallyEdges : ReservedRecovL(e) <= BoundL

(* The shape law over value exposure: the only roads past BoundL are a
   reassert stacked on a reused slot — or, under a BYZANTINE payee, the
   void-recommit road (the ReassertCommitL NOTE): lift2 promised against a
   void edge that later re-commits via Refinalize, orig re-landed, NO
   reassert.  Probed on both carriers; a violation on the byzantine one is
   the NOTE's predicted finding. *)
OverliftShapeRecovL ==
    \A e \in TallyEdges :
        ReservedRecovL(e) > BoundL => (HasReassertL(e) /\ lift2[e] # "none")

(* ----- 13.64 partition-unwind study selections (each used only by the
   *Unwind* cfgs of that ticket; no pre-existing cfg names any of these, so
   every earlier config's state space is untouched — definitions only, the
   13.603 byte-identity argument verbatim). ----- *)

(* The release-triggered reversal, ARMED (Local.tla default FALSE). *)
ReleaseTriggeredReversalValue == TRUE

(* The confirmation as an L2b information-only ship gate (the unwind study
   reads it, never reasserts from it). *)
ConfirmRaceL2bValue == "L2b"

(* The crashed payer, for the study ticket's confirmation-lost probe. *)
CrashedPayerValue == {A}

(* Variant (c) of the 13.64 study — ship on the payee's OWN commit decision
   instead of the payer's confirmation (scratch-LocalMix3UnwindShipOwnCommit).
   EXPECTED: VIOLATED at 3 parties, where the conf gate (ProbeNoShipReversalL)
   held COMPLETE — the payee's own vote proves nothing about the payer's give,
   so B's deadline release on {A,B} can seed the wave after the payee decided.
   The delta between the two probes is exactly what the confirmation buys. *)
ProbeNoShipOwnCommitL == ~(decision[Payee] = "commit" /\ recov[PayeeEdgeL])

(* ----- 13.651 human-stall study selections (each used only by the
   *HumanStall*/*Stall* cfgs of that ticket; no pre-existing cfg names any
   of these, so every earlier config's state space is untouched —
   definitions only, the 13.603 byte-identity argument verbatim). ----- *)

(* The master switch, ARMED (Local.tla default FALSE): at the per-position
   deadline the partners co-sign a stall instead of the receiver signing a
   release. *)
HumanStallOnValue == TRUE

(* Self-heal, ARMED: a stalled tally may still settle itself from the
   record (late commit proof => committed; payee void => void). *)
SelfHealOnValue == TRUE

(* The override class for the carrier: a single high-key signer decides. *)
OverrideAnyOneValue == "any-one"

(* The wave-mode void override (scratch-LocalMix3StallWaveVoid only). *)
VoidOverrideWaveValue == "wave"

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
