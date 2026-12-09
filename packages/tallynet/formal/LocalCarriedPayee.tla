--------------------------- MODULE LocalCarriedPayee ---------------------------
(***************************************************************************)
(* Local lift L1, the all-honest CARRIED base (13.48962): the exact        *)
(* LocalConverge constants — payment lift <<A,B,C,D>> (payer A, payee D    *)
(* the sole voter, 1/1, commit-wins), Crashed = {}, clock live (Expire 1   *)
(* + Grace 0 < TimeLimit 2), SeekFirst = FALSE, recovery layer disarmed —  *)
(* with the CARRIED RELEASE armed (CarriedRelease <- TRUE, CarryOrdered    *)
(* <- TRUE: the ordered licence, Local.tla header decision 1).             *)
(*                                                                         *)
(* What changes against L0 (header decision 2): the reverse arm means a    *)
(* carried release may land on an already-ratified tally, so the L0        *)
(* exclusivity trio (ReleaseCommitExclusiveL / LedgerCommitConsistentL /   *)
(* ReleaseByReceiverL) is OFF this holding set; the weakened               *)
(* LedgerCommitConsistentCL / ReleaseByEndpointL stand in, and the carry   *)
(* layer adds TokenGenuineL (no counterfeit token), CarryOrderedChainL     *)
(* ("finish, never start" — every carried release grounds in a genuine     *)
(* two-party release), ReleaseFreesGiverL (nothing revives a released      *)
(* tally under L1), and the HEADLINE CarriedContainmentL: at rest          *)
(* (AllDealtL /\ CarryRestL) no live honest party except the PAYEE ends    *)
(* short — the containment L0 broke (its finding 4) restored by the        *)
(* carried wave, with PayeeSinkEvenL pinning the payee's loss to exactly   *)
(* the forfeited payment.  ConvergesL survives unchanged: the value law    *)
(* never cared which side signed.                                          *)
(*                                                                         *)
(* Expected (checked): the L1 holding set HOLDS.  Non-vacuity from the     *)
(* scratch cfgs over this module: ProbeNoCarryL, ProbeNoCarryWaveL,        *)
(* ProbeNoPayeeSinkL, ProbeNoLateCommitRevivesL, ProbeNoReverseCarryL      *)
(* each VIOLATED.  The UNORDERED sweep leg (CarryOrdered <-               *)
(* CarryUnorderedValue): scratch-LocalCarriedUnordered (holding set MINUS  *)
(* CarryOrderedChainL — expect HOLD: per-tally soundness does not need     *)
(* the wave order) and scratch-LocalCarriedUnorderedStart                  *)
(* (CarryOrderedChainL alone — expect VIOLATED: the PAYER, licensed by     *)
(* any remote token, STARTS a fresh unwind; the payer-escape shape         *)
(* flagged for -adversarial).                                              *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalCarriedPayee.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire + Grace <= TimeLimit: window open
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

(* The L1 switches (Local.tla definition overrides, the Nominator
   precedent): the carried release armed, the ordered licence on.  The
   unordered sweep leg overrides CarryOrdered <- CarryUnorderedValue from
   its scratch cfg. *)
CarriedReleaseValue  == TRUE
CarryOrderedValue    == TRUE
CarryUnorderedValue  == FALSE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
