---------------------------- MODULE LocalRingMix4 -----------------------------
(***************************************************************************)
(* THE LEADING MIX ON A RING (13.603): cycle <<A, B, C, D>> — every        *)
(* adjacency a tally including the wrap {D, A}; the originator A is both   *)
(* payer and payee, the SOLE VOTER, BYZANTINE and double-signing (the      *)
(* LocalByzCircular collapse: terminus-double and payer+payee collusion    *)
(* are one node on a ring).  Armed together, as in LocalMix3/4/5: the      *)
(* seek-then-sign fallback release (SeekFallback) and recovery from the    *)
(* proven double signature (RecoveryEnabled, equiv-any).  No carried       *)
(* release, no confirmation layer (both off — the mix as lift-rules.md     *)
(* § The leading candidate writes it).                                     *)
(*                                                                         *)
(* THE RING QUESTIONS (R31): Intended(n) = 0 for everyone, so any          *)
(* BalA(n) < 0 on an honest member is a real loss; with the originator     *)
(* equivocating, the recovery boundary anchors at the payee = position     *)
(* Len + 1, so EVERY tally is reversible once proof is produced —          *)
(* RecoveredEvenA states the full-unwind rest; releases have NO wave       *)
(* order (each is an independent two-party act at its own seek/deadline    *)
(* gate), so releases and the payer-ward-starting recovery wave can be     *)
(* active on the ring at once — the cross-subsystem interaction the study  *)
(* witnesses (ProbeNoReverseOnReleasedL violated).                         *)
(*                                                                         *)
(* Bounded BFS + -simulate ONLY (by the study's own ground rules).         *)
(*                                                                         *)
(* CLOCK HORIZON: RIdx(wrap {D,A}) = 5, positions 0/1/2/3 for              *)
(* {D,A}/{C,D}/{B,C}/{A,B}, deadlines 1/2/3/4 <= TimeLimit = 4.            *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> -config LocalRingMix4.cfg LocalRingMix4.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A}              \* originator = payer = payee = sole voter
ByzantineValue == {A}              \* ... and it is the cheat
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 4                \* covers the payer-side deadline (header)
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

(* The 13.6 ranking switch (13.606): the repair twin LocalRingMix4Repair.cfg
   selects this value; no pre-existing cfg names it (definitions only). *)
LateRankingRepairValue == "repair"

(* The ring rest law's R-repair split (13.606): RingCarriedEvenA's plain
   antecedent contains the mid-repair transient (a reasserted give beside
   a released, not-yet-reasserted receive — under R-repair ~conf no longer
   keeps reassert states out, since the licence is the commit proof, not a
   confirmation).  The split mirrors ContainmentNoReassertA /
   MixHealedEvenA: on the reassert-free half the L1 ring law holds
   verbatim; the healed half is MixHealedEvenA (Local.tla 13.6 — on a ring
   every honest Intended is 0, so its equality is the ring evenness). *)
RingEvenNoReassertA ==
    (AllDealtL /\ CarryRestA /\ RecovQuietA /\ ~conf /\ NoReassertStateL) =>
        \A n \in Honest : BalA(n) = 0

(* ----- 13.64 partition-unwind study selections (named only by the
   LocalRingMix4Unwind / scratch-LocalRingMix4Unwind* cfgs; no pre-existing
   cfg names any of these — definitions only, the 13.603 byte-identity
   argument verbatim).  The three 13.6335 switches were never defined on
   the ring carrier before; they arm here exactly as on the route.  The
   geometry pin PayerGiveNeverTriggeredL still holds on the ring: RIdx runs
   1..5 ({A,B} lowest, the wrap {D,A} = 5 at the flow's END), so the
   payer's give {A,B} has no RIdx-1 predecessor. ----- *)

GiveCommittedBlocksReleaseValue == TRUE
ChitCarriesProofValue           == TRUE
PayeeNeverReleasesValue         == TRUE
ReleaseTriggeredReversalValue   == TRUE

(* Witness probe (deliberately FALSE, scratch cfg): the release-triggered
   wave reaches the WRAP tally {D,A} with no double-vote proof anywhere —
   the pure trigger chain traverses the ring's closing edge exactly as it
   traverses a route edge (the wrap sits at the flow's END, so it is the
   last tally the wave can reach, never a short-cut around the payer's
   give). *)
ProbeNoWaveCrossesWrapL ==
    ~(/\ recov[{D, A}]
      /\ \E e \in TallyEdges : HasReleaseL(e)
      /\ ProducedEquivs = {})

(* ----- 13.652 human-stall study selections (named only by the 13.652
   *Stall* cfgs; no pre-existing cfg names any of these — definitions only,
   the 13.603 byte-identity argument verbatim).  On THIS carrier the
   byzantine originator A is a partner of BOTH its tallies ({A,B} and the
   wrap {D,A}), and SignStall is honest-only — so neither can ever stall
   (KeySeparationL's stall half: stall[e] \subseteq e \cap Honest): the
   ring's wrap-edge behaviour under the stall is the force-stall refusal
   writ structural.  Only {B,C} and {C,D} are stallable. ----- *)
HumanStallOnValue == TRUE
SelfHealOnValue   == TRUE
OverrideAnyOneValue == "any-one"

(* A stall really forms on the ring (on an honest-pair tally).  EXPECTED:
   VIOLATED — the witness. *)
ProbeNoRingStallL == ~(\E e \in TallyEdges : StalledL(e))

(* A decided override's value crosses the WRAP edge exactly as a route edge
   (the lift-level record reads the same everywhere): the wrap tally is
   value-live under a decided commit override.  EXPECTED: VIOLATED — the
   witness. *)
ProbeNoOvrCrossesWrapL == ~(ovr = "commit" /\ PerEdgeValueL({D, A}))

(* ----- 13.675 formal-seal study selections (named only by the *Seal*
   cfgs; no pre-existing cfg names any of these — definitions only, the
   13.603 byte-identity argument verbatim).  RING GEOMETRY NOTES: on a
   cycle Participants is EVERY node, so SealedL needs all four signatures
   including the byzantine originator A (= payer = payee = sole voter),
   which can only seal proof-backed via ByzSealProven — a vote-equivocating
   A classifies commit under commitwins (its C face wins), so the guard is
   satisfiable; the payee's ship gate SeenCompleteSealL(Payee) reads A, and
   PayeeEdgeL is the wrap {D, A} (RIdx scores it at the flow's END). ----- *)
FormalSealOnValue == TRUE
NoReleaseValue == FALSE            \* base (i): no release at all

(* ----- 13.681 escalation-ladder RUNS selections and statements (named only
   by the 13.681 *Ladder* runs cfgs; no pre-existing cfg names any of these —
   definitions only, the 13.603 byte-identity argument verbatim).  RING
   GEOMETRY: Participants is EVERY node, so VoidNeedL = 3 is the strict
   majority over all four — and the byzantine originator A cannot sign any
   ladder fact (honest-only actions, HighCompromised empty), so the quorum
   must be exactly the three honest members {B, C, D}. ----- *)
LadderOnValue  == TRUE
VoidNeed3Value == 3

(* The decided majority void's value crosses the WRAP edge exactly as a
   route edge (the ProbeNoOvrCrossesWrapL precedent, ladder edition): the
   wrap tally {D, A} record-committed, then read NONE under the decided
   void — the lift-level record reads the same everywhere on the cycle.
   EXPECTED: VIOLATED — the witness. *)
ProbeNoVoidCrossesWrapL ==
    ~(lvoid /\ edge[{D, A}] = "commit" /\ ~PerEdgeValueL({D, A}))

(* Pin the ring shape: four tally edges including the wrap {D, A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, A}}

(* Containment geometry (documentation pins; derived from Byzantine): the
   byzantine originator neighbours B and D, so C is the one REMOTE PARTY —
   but a RemoteEdge needs BOTH endpoints outside ByzNbhd, and every ring
   tally touches {A, B, D}: the remote-edge set is empty.  C's remoteness
   is measured per party (FallbackContainmentA / NeverStuckShortMixA read
   parties, not edges). *)
ASSUME ByzNbhd    = {A, B, D}
ASSUME RemoteEdges = {}

================================================================================
