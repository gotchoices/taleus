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

(* ----- 13.652 human-stall RUNS selections and statements (each named only
   by the 13.652 *Stall* cfgs; no pre-existing cfg names any of these, so
   every earlier config's state space is untouched — definitions only, the
   13.603 byte-identity argument verbatim). ----- *)

(* Variant (a): the joint override classes. *)
OverridePayerPayeeValue      == "payer-payee"
OverrideStalledPartnersValue == "stalled-partners"

(* Variant (b): the override outranks even a double-signature reverse
   proof (Local.tla default FALSE = the proof stays final above it). *)
OverrideBeatsProofOnValue == TRUE

(* The stolen HIGH key: the payee's override key is in the adversary's
   hands (ByzOverride armed for C). *)
HighCompPayeeValue == {C}

(* The dark payee, for the needs-a-person liveness leg: C may crash before
   ever voting, so no record decision can exist and a stalled tally can
   never self-heal. *)
CrashedPayeeValue == {C}

(* A decided override was completed by at least one UNCOMPROMISED key.
   EXPECTED: green under the joint classes even with a stolen key (the
   quorum needs an honest co-signer — the joint classes' safety payoff);
   VIOLATED under "any-one" with a stolen key (one key decides the whole
   lift — the blast-radius witness, scratch-LocalMix3StallAnyOneStolen). *)
OvrNeedsSoundKeyL == ovr # "none" => (ovrby[ovr] \ HighCompromised) # {}

(* No LATENT quorum: whenever some outcome's signer set satisfies the armed
   class's quorum, the lift is decided.  At 3 parties this is the -model
   ticket's hand argument (every signer is a partner of the first stalled
   tally, so the completing signature decides in its own step) — checked
   here rather than assumed.  At >= 4 parties under "stalled-partners" it
   is EXPECTED VIOLATED (LocalMix4's ProbeNoLatentQuorumL): a later stall
   can complete a quorum around already-given signatures with no signing
   step left to decide. *)
NoLatentQuorumL ==
    ~(ovr = "none" /\ \E o \in OvrOutcomes : OvrQuorumOnL(o, ovrby[o]))

(* Under a JOINT class, two conflicting complete quorums need a key on both
   faces (an attributable high-key equivocation): honest signers sign one
   face ever, and both quorums contain the same role pair.  Checked on the
   payer-payee carriers; meaningless under "any-one" (disjoint singletons
   conflict freely — the ProbeNoOvrConflictL witness). *)
PPConflictNeedsEquivL ==
    (OvrQuorumOnL("commit", ovrby["commit"])
        /\ OvrQuorumOnL("void", ovrby["void"]))
            => (ovrby["commit"] \cap ovrby["void"] # {})

(* ----- 13.652 witness probes (deliberately FALSE on their scratch cfgs;
   each violation is a reachability proof at this size). ----- *)

(* Two conflicting override faces coexist as signed facts (any-one: two
   honest people may disagree; the first to complete a quorum decides). *)
ProbeNoOvrConflictL == ~(ovrby["commit"] # {} /\ ovrby["void"] # {})

(* One key on BOTH faces — the self-proving high-key equivocation (A20);
   only a stolen key can produce it (SignOverride signs once ever). *)
ProbeNoHighEquivL ==
    ~(\E n \in Nodes : n \in ovrby["commit"] /\ n \in ovrby["void"])

(* A stolen key decides the lift with NO stall anywhere — the override
   licence's stall precondition binds only honest signers (ByzOverride has
   no stall guard; under "any-one" its lone signature is a quorum). *)
ProbeNoPreStallOvrL ==
    ~(ovr # "none" /\ \A e \in TallyEdges : stall[e] = {})

(* The pre-promise override: a commit override moves value on a tally whose
   giver never promised (the -model caveat measured — the lift-level
   deciding record pays every route tally into existence). *)
ProbeNoPrePromiseOvrL ==
    ~(ovr = "commit"
      /\ \E e \in TallyEdges :
            PerEdgeValueL(e) /\ ~HasOrigL(e) /\ ~PromisedGiverL(e))

(* THE REFUSAL LOCK (the force-stall cheat, byz relay): at the clock's end
   a half-stall sits on a pending tally whose byzantine partner refuses to
   co-sign; NOTHING is stalled anywhere, so the override licence
   (requires a stall) is dead — the honest partner can neither stall nor
   release nor summon a person, and its promised capacity stays locked. *)
ProbeNoRefusalLockL ==
    ~(/\ now = TimeLimit
      /\ \E e \in TallyEdges : stall[e] # {} /\ ~StalledL(e)
                                  /\ edge[e] = "pending"
      /\ \A e \in TallyEdges : ~StalledL(e)
      /\ ovr = "none")

(* The who-has-seen split: the lift is decided while a live honest party
   has not received the override — it still computes the stall-locked
   value (a delivery split, not a value split: ConvergesHSL reads the
   decided fact, SeenOverrideL is the per-party view). *)
ProbeNoUnseenOvrL ==
    ~(ovr # "none" /\ \E n \in Honest : n \notin down /\ ~SeenOverrideL(n))

(* payer-payee honest disagreement: the two class members half-sign
   OPPOSITE faces — each honest key signs once ever, so no quorum can ever
   complete: the override is bricked and the stall is permanent unless the
   record self-heals. *)
ProbeNoPPDisagreeL ==
    ~(Payer \in ovrby["commit"] /\ Payee \in ovrby["void"] /\ ovr = "none")

(* Variant (b), default rank: a double-signature reverse proof and a commit
   override share a tally and the PROOF wins (value none on that tally). *)
ProbeNoProofShieldL ==
    ~(ovr = "commit" /\ \E e \in TallyEdges : recov[e] /\ ~PerEdgeValueL(e))

(* Variant (b), OverrideBeatsProof: the same clash and the OVERRIDE wins
   (value moves on the reversed tally). *)
ProbeNoOvrBeatsProofL ==
    ~(ovr = "commit" /\ \E e \in TallyEdges : recov[e] /\ PerEdgeValueL(e))

(* Variant (c), direct mode: a void override claws back a tally ALREADY
   COMMITTED toward the payee — value none with no per-tally fact on the
   tally itself (the decided lift-level record alone). *)
ProbeNoVoidClawbackDirectL ==
    ~(ovr = "void"
      /\ \E e \in TallyEdges :
            edge[e] = "commit" /\ ~PerEdgeValueL(e) /\ ~recov[e])

(* Variant (c), wave mode: the same clawback runs through recov — a
   reversal chit lands on the committed tally with no equivocation proof
   anywhere (the 13.64 machinery reused by the human void). *)
ProbeNoVoidClawbackWaveL ==
    ~(ovr = "void" /\ ProducedEquivs = {}
      /\ \E e \in TallyEdges : edge[e] = "commit" /\ recov[e])

(* ----- 13.652 never-acts liveness: the machines are all fair, the people
   never act.  HSMachineNextL is every LNext disjunct EXCEPT the override
   signatures (SignOverride / ByzOverride) and the faults (CrashL; DropL is
   dead with AllowLoss off) — weak fairness on it says the protocol never
   simply forgets to run; what it cannot force is a human signature.
   StallsResolveL is the liveness claim measured: eventually every stalled
   tally is decided (an override landed, or the record self-healed it).
   EXPECTED: VIOLATED on both lasso cfgs — the stalled parties are locked
   FOREVER unless a person signs (SelfHeal off: any stall; SelfHeal on with
   a dark payee: no record decision can ever exist).  LIVENESS DISCIPLINE
   (LiveResolve.tla): model-checking mode only, NO constraint. ----- *)
HSMachineNextL ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ SignStall(n) \/ PushOverrideL(n) \/ OverrideReverseL(n)
    \/ DeliverL \/ DeliverOverrideL \/ TickL

HSLiveSpecL == LInit /\ [][LNext]_varsL /\ WF_varsL(HSMachineNextL)

StallsResolveL ==
    <>[](\A e \in TallyEdges :
            StalledL(e) => (ovr # "none" \/ (SelfHeal /\ edge[e] # "pending")))

(* 13.652 lasso-leg shrink (named only by the two LocalMix3StallLasso*
   cfgs).  The full-carrier HSLiveSpecL legs do not close inside an
   agent-runnable slot: every non-stutter action here is monotone (clock,
   messages, append-only records), so the ONLY lassos are stutter cycles at
   machine-quiescent states at maximal depth — and TLC's liveness search
   cannot checkpoint-chain.  The never-acts question is about HONEST
   machinery, so the lasso legs turn off the two pure space multipliers
   (the voter's double signature and the double-sign recovery licence —
   neither adds a resolution arm to StallRankValueL's stall branch) and
   close the next relation over the machines alone: people never act AT
   ALL.  A violation of StallsResolveL under these specs is the exact
   "live iff a person acts" statement — every fair machines-only behavior
   leaves a stalled tally undecided forever; that an override DOES resolve
   it is the separately-witnessed scratch-LocalMix3StallOvr{Commit,Void}. *)
LassoVoteEquivValue == FALSE
LassoRecoveryValue  == FALSE

(* SelfHeal OFF: no crash needed — any stall locks forever on its own. *)
HSNoHumanSpecL ==
    LInit /\ [][HSMachineNextL]_varsL /\ WF_varsL(HSMachineNextL)

(* SelfHeal ON, dark payee: the crash is allowed (a choice, never forced —
   fairness stays on the machines), so the payee can go dark before any
   vote and no record decision ever exists for the heal to read. *)
HSNoHumanCrashSpecL ==
    LInit /\ [][HSMachineNextL \/ (\E n \in Nodes : CrashL(n))]_varsL
          /\ WF_varsL(HSMachineNextL)

(* ----- 13.67 formal-seal study selections (each named only by the *Seal*
   cfgs of that ticket; no pre-existing cfg names any of these, so every
   earlier config's state space is untouched — definitions only, the
   13.603 byte-identity argument verbatim). ----- *)

(* The master switch, ARMED (Local.tla default FALSE): after the payee's
   commit vote each participant signs a seal — "I hold the full commit
   proof" — and the complete seal is the lift's finality fact and the
   payee's ship signal.  Base (i) carriers pair it with ReleaseEnabled <-
   NoReleaseValue (no release at all: the lift waits). *)
FormalSealOnValue == TRUE

(* The fork's seal-wins face (Local.tla default FALSE = a double-signature
   reverse proof stays final above the seal). *)
SealBeatsProofOnValue == TRUE

(* ----- 13.675 seal RUNS selections and statements (each named only by
   the 13.675 *Seal* cfgs; no pre-existing cfg names any of these, so
   every earlier config's state space is untouched — definitions only,
   the 13.603 byte-identity argument verbatim). ----- *)

(* THE NEVER-SEALS LASSO (the 13.652 never-acts discipline, seal edition).
   SealMachineNextL is every LNext disjunct EXCEPT the faults (CrashL;
   DropL is dead with AllowLoss off) — the seal alone has NO human action,
   so this is the machines, period.  The lasso cfg is base (i)
   (ReleaseEnabled <- NoReleaseValue) with the 13.652 lasso shrink
   (AllowVoteEquiv <- LassoVoteEquivValue, RecoveryEnabled <-
   LassoRecoveryValue — pure space multipliers with no seal arm), so the
   release / stall / recovery / confirmation actions are all structurally
   dead and the next relation closes over exactly these disjuncts.
   LIVENESS DISCIPLINE (LiveResolve.tla): model-checking mode only, NO
   constraint; the liveness search cannot checkpoint-chain. *)
SealMachineNextL ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ SignSeal(n) \/ PushSealL(n)
    \/ DeliverL \/ DeliverSealL \/ TickL

(* The crash is ALLOWED (a choice, never forced — fairness stays on the
   machines; the HSNoHumanCrashSpecL shape verbatim), so a participant can
   go dark forever at any point. *)
SealNoHumanCrashSpecL ==
    LInit /\ [][SealMachineNextL \/ (\E n \in Nodes : CrashL(n))]_varsL
          /\ WF_varsL(SealMachineNextL)

(* THE LIVENESS CLAIM: once the record commits everywhere, the seal
   eventually completes and stays complete.  CONDITIONED on the committed
   record — a deliberate deviation from the bare <>[]SealedL sketch
   (documented in findings/seal-phase.md): the bare form is violated by an
   honest VOID (no commit proof ever exists, so no seal can form), which
   is lift failure, not a seal pathology.  EXPECTED: VIOLATED on the
   dark-party cfg (Crashed <- CrashedRelayValue): B crashes after
   promising, A can still finalize {A,B} and C ratifies {B,C}, so the
   record commits everywhere while B can never sign — every fair
   machines-only behaviour leaves the seal incomplete FOREVER.  The lift
   waits, holding committed-but-unsealed chits (value committed, nothing
   final, not shippable) — the lasso the 13.68 escalation ladder's human
   rungs answer; no rung is modelled or witnessed here. *)
SealsCompleteL ==
    <>[]((\A e \in TallyEdges : edge[e] = "commit") => SealedL)

(* ----- 13.68 escalation-ladder study selections (each named only by the
   *Ladder* cfgs of that ticket; no pre-existing cfg names any of these, so
   every earlier config's state space is untouched — definitions only, the
   13.603 byte-identity argument verbatim). ----- *)

(* The master switch, ARMED (Local.tla default FALSE): the human rungs over
   the seal — the single-signer repair roll call, the VoidNeedL-count
   majority void, the per-tally bilateral void. *)
LadderOnValue == TRUE

(* The 3-party strict majority (2 of 3) — the carrier value. *)
VoidNeed2Value == 2

(* The boundary values: all-N (collapses toward the seal's all-N quorum)
   and 1 (the strict-majority ASSUME must REJECT it at startup — the
   rejection is the result). *)
VoidNeedAllValue == 3
VoidNeedOneValue == 1

(* BOTH remaining HIGH keys stolen (the seal-void coexistence carrier,
   with Byzantine <- ColludeValue): the thief votes void with both stolen
   keys while B and C seal proof-backed via ByzSealProven — the VoidNeedL
   double-signers the exclusivity bound counts. *)
HighCompBothValue == {B, C}

(* ----- 13.681 escalation-ladder RUNS selections and statements (named only
   by the 13.681 *Ladder* runs cfgs; no pre-existing cfg names any of these —
   definitions only, the 13.603 byte-identity argument verbatim). ----- *)

(* THE NEVER-RESOLVES LASSO, ladder edition (SealsCompleteL's successor —
   the 13.652/13.675 never-acts discipline): the machine next relation is
   SealMachineNextL verbatim; the crash AND every ladder rung are ALLOWED
   but never FAIR (a choice, never forced — the rungs are untimed human
   licences and nothing makes a person act).  LIVENESS DISCIPLINE
   (LiveResolve.tla): model-checking mode only, NO constraint; the liveness
   search cannot checkpoint-chain. *)
LadderNoHumanCrashSpecL ==
    LInit /\ [][SealMachineNextL
                \/ (\E n \in Nodes : CrashL(n))
                \/ (\E n \in Nodes : SignRepair(n) \/ SignVoteVoid(n)
                                     \/ SignBilateralVoid(n) \/ PushVoidL(n))
                \/ DeliverVoidL]_varsL
          /\ WF_varsL(SealMachineNextL)

(* THE LIVENESS CLAIM: eventually every stuck lift is DECIDED — sealed,
   majority-voided, or bilaterally voided on every tally.  CONDITIONED on
   the committed record exactly as SealsCompleteL (the bare form is
   violated by an honest machine void, which is lift failure, not a ladder
   pathology).  EXPECTED: VIOLATED on the dark-party cfg (Crashed <-
   CrashedRelayValue): B crashes after promising, the record commits
   everywhere, B can never sign the seal — and no rung ever fires because
   no one is forced to act.  "Live iff enough people act" is the ladder's
   liveness, and the violation IS that finding. *)
LadderResolvesL ==
    <>[]((\A e \in TallyEdges : edge[e] = "commit") =>
            (SealedL \/ lvoid \/ (\A e \in TallyEdges : BilatVoidedL(e))))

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
