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
