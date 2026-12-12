------------------------------ MODULE LocalMix4 -------------------------------
(***************************************************************************)
(* THE LEADING MIX, 4-party carrier (13.603): LocalMix3's armed-together   *)
(* combination — payee decides (sole voter), the seek-then-sign fallback   *)
(* release (SeekFallback, 13.4897), recovery from a proven payee double    *)
(* signature (RecoveryEnabled, equiv-any), chits carrying their proof via  *)
(* held/gossip — grown one relay longer: payment route <<A, B, C, D>>     *)
(* (payer A, relays B and C, payee D).  This is the R-final study's        *)
(* headline shape: with TWO relays the byzantine payee has an honest       *)
(* party OUTSIDE its neighbourhood (ByzNbhd = {C, D}; B and the tally     *)
(* {A, B} are remote), so containment is a real question here, not a      *)
(* vacuous one as at 3 parties where every honest party is adjacent.      *)
(*                                                                         *)
(* TWO CONFIGS over this module:                                           *)
(*   LocalMix4.cfg       — R-FINAL, payee D BYZANTINE and double-signing   *)
(*     (the LocalMix3.cfg holding set verbatim).  Atomicity/EdgeAtomicity  *)
(*     deliberately OFF (the double-sign transient split, § 13.487); with  *)
(*     the payee byzantine nothing below reverse is ever strictly final    *)
(*     (A21), so FinalValueStableL bites only on reversed tallies.         *)
(*   LocalMix4Honest.cfg — Byzantine <- NoByzValue: the honest-payee       *)
(*     finality leg (FinalValueL live on committed-clean and released      *)
(*     tallies; RecovInertL — an honest sole payee never double-signs).    *)
(*                                                                         *)
(* SEARCH STATUS: the complete search is ATTEMPTED with -checkpoint and    *)
(* recorded honestly — the 3-party byzantine carrier was already measured  *)
(* intractable for a complete search on 8-core/15 GB hardware (the 13.6    *)
(* model-ticket review), and this frontier is strictly larger; expect      *)
(* bounded (time-cut) + -simulate verdicts unless a bigger box runs it.    *)
(*                                                                         *)
(* CLOCK HORIZON (the ReleaseTimeL NOTE): positions 0/1/2 for              *)
(* {C,D}/{B,C}/{A,B}, deadlines Expire + Grace + position * Step = 1/2/3   *)
(* <= TimeLimit = 3 — the payer-side release window opens inside the       *)
(* clock (LocalFallback's pattern, TimeLimit minimal for the deadline).    *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> -config <cfg> LocalMix4.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {D}              \* ... and may lie with both faces
NoByzValue     == {}               \* the honest-payee leg (LocalMix4Honest)
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 3                \* covers the payer-side deadline (header)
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

(* The 13.6 ranking switch (13.606): the repair twins LocalMix4Repair.cfg /
   LocalMix4HonestRepair.cfg select this value; no pre-existing cfg names
   it (definitions only — the 13.603 byte-identity argument verbatim). *)
LateRankingRepairValue == "repair"

(* ----- 13.6335 leading-mix RE-CHECK switch overrides (Local.tla defaults
   all FALSE; each armed only by its own scratch-*Carry cfg — definitions
   only, the 13.603 byte-identity argument verbatim). ----- *)
GiveCommittedBlocksReleaseValue == TRUE
ChitCarriesProofValue           == TRUE
PayeeNeverReleasesValue         == TRUE

(* ----- 13.64 partition-unwind study selections (each named only by the
   *Unwind* cfgs of that ticket; no pre-existing cfg names any of these, so
   every earlier config's state space is untouched — definitions only, the
   13.603 byte-identity argument verbatim). ----- *)

(* The release-triggered reversal, ARMED (Local.tla default FALSE). *)
ReleaseTriggeredReversalValue == TRUE

(* The confirmation as an L2b information-only ship gate (the unwind study
   reads it, never reasserts from it). *)
ConfirmRaceL2bValue == "L2b"

(* Variant (c) of the 13.64 study — ship on the payee's OWN commit decision
   instead of the payer's confirmation.  EXPECTED: VIOLATED wherever the
   wave is armed (the payee's own vote proves nothing about the payer-side
   tallies, so a deadline release below can seed the wave after the payee
   decided) — the conf-gate contrast is what the confirmation buys: at 3
   parties it buys everything (ProbeNoShipReversalL held COMPLETE while
   this breaks); at 4 parties neither gate holds (the mid-route-release
   hole outflanks both). *)
ProbeNoShipOwnCommitL == ~(decision[Payee] = "commit" /\ recov[PayeeEdgeL])

(* ----- 13.652 human-stall study selections (each named only by the 13.652
   *Stall* cfgs; no pre-existing cfg names any of these, so every earlier
   config's state space is untouched — definitions only, the 13.603
   byte-identity argument verbatim). ----- *)

(* The master switch, self-heal, and the carrier's override class (the
   LocalMix3 13.651 selections, verbatim). *)
HumanStallOnValue == TRUE
SelfHealOnValue   == TRUE
OverrideAnyOneValue == "any-one"

(* The stalled-partners class, for the latent-quorum probe. *)
OverrideStalledPartnersValue == "stalled-partners"

(* THE MID-ROUTE QUESTION (the 13.64 HEADLINE-1 shape under the stall): a
   mid-route tally is stalled while the payer-side tally is already
   committed-clean — the payer has paid, its neighbour holds the unit, and
   the sale hangs.  Under the stall this state is LOCKED-UNDECIDED, not a
   rest: an override (either face) or a self-heal ends it all-or-none.
   EXPECTED: VIOLATED (the shape is reachable — the witness). *)
ProbeNoMidStallSplitL ==
    ~(/\ StalledL({B, C})
      /\ edge[{A, B}] = "commit"
      /\ PerEdgeValueL({A, B})
      /\ ~PerEdgeValueL({B, C})
      /\ ovr = "none")

(* ...and the void override CLOSES the split from the payer's side: the
   committed-clean payer-side tally is clawed back (value none), so no
   "payer paid, sale failed" rest survives a decided void.  EXPECTED:
   VIOLATED (the closing state is reachable — the witness). *)
ProbeNoVoidHealsSplitL ==
    ~(ovr = "void" /\ edge[{A, B}] = "commit" /\ ~PerEdgeValueL({A, B}))

(* THE LATENT QUORUM (the -model OverrideDecidesL caveat, measured): under
   "stalled-partners" at >= 4 parties a quorum can become satisfied by a
   LATER stall completing around already-given signatures — B signs while
   {A,B} is stalled, C signs while {C,D} is stalled, then {B,C} itself
   stalls: StalledL({B,C}) /\ {B,C} \subseteq ovrby[o] with no signing step
   left to decide ovr.  The lift stays UNDECIDED although the armed class's
   quorum sits complete on the record.  EXPECTED: VIOLATED (the witness —
   unreachable at 3 parties, where NoLatentQuorumL is checked green). *)
ProbeNoLatentQuorumL ==
    ~(ovr = "none" /\ \E o \in OvrOutcomes : OvrQuorumOnL(o, ovrby[o]))

(* ----- 13.67/13.675 formal-seal study selections (each named only by the
   *Seal* cfgs of the seal tickets; no pre-existing cfg names any of
   these, so every earlier config's state space is untouched — definitions
   only, the 13.603 byte-identity argument verbatim). ----- *)

(* The master switch, ARMED (Local.tla default FALSE): after the payee's
   commit vote each participant signs a seal — "I hold the full commit
   proof" — and the complete seal is the lift's finality fact and the
   payee's ship signal.  Base (i) carriers pair it with ReleaseEnabled <-
   NoReleaseValue (no release at all: the lift waits); the base-(ii) legs
   keep ReleaseEnabled <- ReleaseEnabledValue (the release as written —
   the seal-vs-release coexistence measurement). *)
FormalSealOnValue == TRUE

(* The fork's seal-wins face (Local.tla default FALSE = a double-signature
   reverse proof stays final above the seal). *)
SealBeatsProofOnValue == TRUE

(* Base (i): no release at all (the LocalMix3 13.606 selection, new on
   this module — no pre-existing cfg names it). *)
NoReleaseValue == FALSE

(* ----- 13.681 escalation-ladder RUNS selections and statements (named only
   by the 13.681 *Ladder* runs cfgs; no pre-existing cfg names any of these —
   definitions only, the 13.603 byte-identity argument verbatim). ----- *)

(* The ladder master switch and the 4-party strict majority (3 of 4):
   VoidNeedL = 3 > 4 \div 2 — the ASSUME's floor at this size.  A sealed-
   and-voided lift here carries >= 3 double-signers (SealVoidExclusiveL
   scaled). *)
LadderOnValue  == TRUE
VoidNeed3Value == 3

(* Dark-party selections for the rung-death witnesses.  ONE dark middle
   relay (rung 2 survives: any 3 of the remaining participants quorate;
   rung 3 on a C-tally dies: the partner is dark).  TWO dark middle relays
   (rung 2 dies: live participants {A, D} = 2 < VoidNeedL = 3 — dark-count
   2 > N - VoidNeedL = 1, the fixed count's break-even). *)
CrashedOneValue == {C}
CrashedTwoValue == {B, C}

(* WITNESS-ONLY PRUNING CONSTRAINT (reachability-sound: a state constraint
   only prunes successors, so any trace found inside the constrained region
   is a genuine full-space path — it proves reachability; it could only
   hide a SHORTER witness that leaves the region, which this one cannot:
   the target state itself satisfies the constraint).  Used by the
   RepairSeal witness: random simulation almost never completes a seal
   with the ladder armed, because any honest signer that touches a void
   fact is barred from sealing forever (the one-signature discipline) —
   most random walks self-poison.  Pruning the void-signed region leaves
   exactly the sub-space where the commit arm lives. *)
NoVoidSignedConstraintL ==
    vvoid = {} /\ \A e \in TallyEdges : bvoid[e] = {}

(* THE MID-ROUTE SPLIT under the ladder (the 13.64 HEADLINE-1 / 13.652
   MidStallSplit shape): the payer-side tally is committed-clean and
   value-live while a mid-route tally is still PENDING, nothing decided —
   {payer paid, sale hanging}.  Under the ladder this is LOCKED-UNDECIDED,
   never a rest: the exits are the completing seal (ProbeNoRepairSealL's
   witness) or the majority void (ProbeNoVoidRefundsPayerL's witness).
   EXPECTED: VIOLATED (the split state is reachable — the witness). *)
ProbeNoLadderMidSplitL ==
    ~(/\ edge[{A, B}] = "commit" /\ PerEdgeValueL({A, B})
      /\ edge[{B, C}] = "pending"
      /\ ~SealedL /\ ~lvoid)

(* ...and the majority void CLOSES the split from the payer's side: the
   committed payer-side tally reads none under the decided void — the payer
   is refunded in-protocol, no stranded rest.  EXPECTED: VIOLATED (the
   closing state is reachable — the witness). *)
ProbeNoVoidRefundsPayerL ==
    ~(lvoid /\ edge[{A, B}] = "commit" /\ ~PerEdgeValueL({A, B}))

(* THE VOID CLAWBACK (the 13.652 VoidClawbackDirect shape under the
   ladder): the decided majority void reads NONE on the payee-side tally
   that already record-committed — everyone square at that rest, but a
   per-tally auditor sees a committed tally voided by a lift-level record.
   EXPECTED: VIOLATED (the witness). *)
ProbeNoVoidClawbackPayeeL ==
    ~(lvoid /\ edge[{C, D}] = "commit" /\ ~PerEdgeValueL({C, D}))

(* THE SECESSION REST at 4 parties (the 13.633 secession shape under the
   seal + ladder, the 13.651 open shape closed): the mid-route tally {B,C}
   bilaterally voided beside committed-but-unsealed neighbours — the
   imbalance sits at the voided tally's seat, its two partners carry the
   boundary EQUAL AND OPPOSITE (B holds the unit it received, +1; C is out
   the unit it gave, -1 — both SIGNERS of the void that made it so), and
   NOBODY REMOTE is affected (A and D exactly even).  EXPECTED: VIOLATED
   (the witness; the shape conjuncts make the violation prove who carries
   the boundary). *)
ProbeNoSecessionRest4L ==
    ~(/\ BilatVoidedL({B, C})
      /\ edge[{A, B}] = "commit" /\ edge[{C, D}] = "commit"
      /\ ~SealedL /\ ~lvoid
      /\ BalA(B) = Intended(B) + 1
      /\ BalA(C) = Intended(C) - 1
      /\ BalA(A) = Intended(A)
      /\ BalA(D) = Intended(D))

(* ----- 13.682 escalation-ladder ATTACK selections and statements (named
   only by the 13.682 *Ladder* attack cfgs; no pre-existing cfg names any of
   these — definitions only, the 13.603 byte-identity argument verbatim). ----- *)

(* The stolen HIGH key at 4 parties — the first size where the void quorum
   has SLACK (VoidNeedL = 3 of 4: one seat short still leaves a quorum):
   relay C's HIGH key in the thief's hands, the NODE honest, Byzantine
   stays {}. *)
HighCompOneValue == {C}

(* THE PADDED ROUTE (one owner, several participant seats): read the two
   middle relays B and C as sybil seats of ONE owner.  The model cannot
   distinguish a padded seat from a genuine one — its key is distinct and
   valid and its behaviour protocol-conformant — WHICH IS THE FINDING (the
   identity gap: a padded majority is not record-distinguishable from a
   genuine one).  The probe pins the decided void whose participant votes
   are exactly the two padded seats plus ONE genuine participant (payer A):
   a "majority of 4" reached by TWO real people — at a state where every
   balance is ZERO (no value moved anywhere: the pad's realized gain is
   nil — void is the null outcome; nothing had shipped without a seal.
   NOT BalA = Intended, which would be the COMPLETED payment).
   EXPECTED: VIOLATED (the witness). *)
ProbeNoPaddedVoidL ==
    ~(/\ lvoid
      /\ (vvoid \cap Participants) = {A, B, C}
      /\ \A n \in Nodes : BalA(n) = 0)

(* STOLEN KEY + PADDING TOGETHER (the worst combined case): relay C's key
   stolen (HighCompOneValue) AND relay B a sybil seat of the payee D's
   owner — the deciding quorum {B, C, D} then carries ONE voluntary real
   person (the B/D owner) plus the thief.  The honest-cooperation FLOOR
   this measures (the ladder's analogue of 13.651's OvrNeedsSoundKeyL): the
   record always shows VoidNeedL distinct participant keys of which >=
   VoidNeedL - Cardinality(HighCompromised) are sound (VoidNeedsSoundKeyL
   green on the carrier), but sound keys need not be distinct PEOPLE — the
   people floor is an identity/reputation assumption outside the record.
   Gain still zero (every balance ZERO in the probe — the null outcome).
   EXPECTED: VIOLATED (the witness). *)
ProbeNoStolenPaddedVoidL ==
    ~(/\ lvoid
      /\ (vvoid \cap Participants) = {B, C, D}
      /\ \A n \in Nodes : BalA(n) = 0)

(* THE COLLUDING MINORITY REFUSES TO VOTE — and rung 3 is the honest
   pair's exit: A and D cast NO ladder fact at all (no repair, no vote, no
   half — refusal is never acting, which the model never forces), so the
   vote count sits at <= 2 < VoidNeedL = 3 and rung 2 can never decide
   while they hold out (the action-set argument: SignVoteVoid is untimed
   and unforced).  The honest partners B and C still exit THEIR tally:
   the bilateral void of {B, C} completes without any refuser's key.
   EXPECTED: VIOLATED (the witness — rung 3 frees the honest pair past a
   refusing minority).  The residue this does NOT cure: an honest party
   whose OWN partner is the refuser (rung 3 on {A, B} needs A) — the
   needs-a-court set, exactly the 13.681 dark-partner residue with
   "refusing" in place of "dark". *)
ProbeNoMinorityRefuseRung3L ==
    ~(/\ BilatVoidedL({B, C})
      /\ ~lvoid /\ ~SealedL
      /\ vvoid \cap {A, D} = {}
      /\ repair \cap {A, D} = {}
      /\ A \notin bvoid[{A, B}] /\ D \notin bvoid[{C, D}])

(* THE STOLEN HALF IMPOSED ON THE VICTIM (rung 3's worst stolen-key case —
   the one place a stolen HIGH key reaches VALUE, and it reaches the THEFT
   VICTIM's value): the record committed everywhere and relay C SEALED
   (honest, proof in hand) — so C's bilateral half on {B, C} can only be
   the THIEF's (honest SignBilateralVoid is barred by n \notin seal;
   ByzBilatVoid has no seal guard — the state pins the provenance).  B,
   wanting out, completes the void with its own genuine half.  The killed
   receive beside C's committed give leaves C at -1 — the secession
   boundary imposed on a party that signed NOTHING but its seal.  Two
   stings in one state: (a) the victim bears the -1 the boundary normally
   reserves for a CONSENTER (NoHonestShortLadderRestA's carve-out reads
   bvoid membership, which theft forges); (b) the record shows C
   seal-AND-void double-signed — the self-proving equivocation evidence
   now points at the VICTIM.  Blast radius still one unit, per-tally,
   direct-partner scale (UnitRangeA), and it needs B's genuine co-signature.
   EXPECTED: VIOLATED — NOT YET WITNESSED (the full-proof-then-seal prefix
   is deeper than an agent slot; see the cfg header for the searches that
   missed it and the guard-subset argument that carries the claim —
   scratch-LocalMix4LadderSecessionRest's state is thief-replayable). *)
ProbeNoStolenBilatShortL ==
    ~(/\ BilatVoidedL({B, C})
      /\ C \in seal
      /\ edge[{C, D}] = "commit" /\ PerEdgeValueL({C, D})
      /\ BalA(C) = -1)

(* WITNESS-ONLY PRUNING CONSTRAINT for the StolenBilatShort witness (the
   NoVoidSignedConstraintL discipline — reachability-sound: a state
   constraint only prunes successors, so a trace found inside the region is
   a genuine full-space path; the target state itself satisfies it).  Plain
   simulation self-poisons here too — the shape needs the full record
   committed, C's proof delivered and C sealed BEFORE the two halves land,
   while B never seals — so prune every ladder fact the target does not
   carry (votes, off-tally halves) and every seal but C's. *)
StolenBilatConstraintL ==
    /\ vvoid = {}
    /\ bvoid[{A, B}] = {} /\ bvoid[{C, D}] = {}
    /\ B \notin seal

(* THE REFUSAL LOCK STAYS GONE AT 4 (the 3-party RefusalGone witness one
   relay longer): relay C never cooperates — signs nothing — while relay B
   convenes the roll call ALONE and {A, B, D} vote-void to a DECISION.
   EXPECTED: VIOLATED (the witness). *)
ProbeNoRefusalGone4L ==
    ~(/\ lvoid
      /\ repair = {B}
      /\ C \notin vvoid)

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Containment geometry, both Byzantine selections (the pins are
   documentation; ByzNbhd/RemoteEdges are derived from Byzantine).  With
   byz D the tally {A, B} is genuinely REMOTE — a short landing there at a
   duty-kept rest would be a remote-harm finding. *)
ASSUME ByzNbhd    = (IF Byzantine = {} THEN {} ELSE {C, D})
ASSUME RemoteEdges = (IF Byzantine = {} THEN {{A, B}, {B, C}, {C, D}}
                      ELSE {{A, B}})

================================================================================
