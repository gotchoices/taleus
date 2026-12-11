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
