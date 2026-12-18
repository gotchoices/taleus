------------------------------ MODULE LocalMix5 -------------------------------
(***************************************************************************)
(* THE LEADING MIX, 5-party carrier (13.603): the LocalMix3/LocalMix4      *)
(* armed-together combination on payment route <<A, B, C, D, E>> (payer A, *)
(* relays B/C/D, payee E the sole voter, byzantine and double-signing).    *)
(* Bounded BFS + -simulate ONLY by design (the 4-party frontier is already *)
(* beyond a complete search on this hardware); the size exists to check    *)
(* that no invariant verdict FLIPS with a second remote relay — B and C    *)
(* and the tallies {A,B}/{B,C} sit outside ByzNbhd = {D, E}.               *)
(*                                                                         *)
(* CLOCK HORIZON: positions 0/1/2/3 for {D,E}/{C,D}/{B,C}/{A,B},           *)
(* deadlines 1/2/3/4 <= TimeLimit = 4 (minimal for the payer-side window). *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> -config LocalMix5.cfg LocalMix5.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {E}              \* ... and may lie with both faces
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

(* The 13.6 ranking switch (13.606): the repair twin LocalMix5Repair.cfg
   selects this value; no pre-existing cfg names it (definitions only). *)
LateRankingRepairValue == "repair"

(* ----- 13.652 human-stall study selections (named only by
   LocalMix5HumanStall.cfg; no pre-existing cfg names any of these —
   definitions only, the 13.603 byte-identity argument verbatim). ----- *)
HumanStallOnValue == TRUE
SelfHealOnValue   == TRUE
OverrideAnyOneValue == "any-one"
NoByzValue == {}

(* ----- 13.675 formal-seal study selections (named only by the *Seal*
   cfgs; no pre-existing cfg names any of these — definitions only, the
   13.603 byte-identity argument verbatim).  Simulation-only carriers by
   design (the 13.652 precedent at this size). ----- *)
FormalSealOnValue == TRUE
NoReleaseValue == FALSE            \* base (i): no release at all
(* The 13.6335 leading-mix switches (the seal study runs on the leading
   mix): LocalMix4.tla's values verbatim — this module predates 13.6335
   and never carried them; named only by the *Seal* cfgs. *)
GiveCommittedBlocksReleaseValue == TRUE
ChitCarriesProofValue           == TRUE
PayeeNeverReleasesValue         == TRUE

(* ----- 13.681 escalation-ladder RUNS selections (named only by
   LocalMix5Ladder.cfg; no pre-existing cfg names any of these — definitions
   only, the 13.603 byte-identity argument verbatim).  Simulation-only
   carrier by design (the 13.652/13.675 precedent at this size): the size
   exists to check no ladder verdict flips with a second remote relay.
   VoidNeedL = 3 is the 5-party strict majority (3 > 5 \div 2); rung 2's
   break-even moves to THREE dark (dark-count > N - VoidNeedL = 2). *)
LadderOnValue  == TRUE
VoidNeed3Value == 3

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* Containment geometry (documentation pins; derived from Byzantine — the
   IF arm preserves the exact prior truth for the pre-existing selection
   {E}; the honest 13.652 stall carrier selects {} and every edge is
   remote). *)
ASSUME ByzNbhd    = (IF Byzantine = {} THEN {} ELSE {D, E})
ASSUME RemoteEdges = (IF Byzantine = {}
                      THEN {{A, B}, {B, C}, {C, D}, {D, E}}
                      ELSE {{A, B}, {B, C}})

================================================================================
