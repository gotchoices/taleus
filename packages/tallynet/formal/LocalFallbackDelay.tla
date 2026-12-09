--------------------------- MODULE LocalFallbackDelay --------------------------
(***************************************************************************)
(* Local lift L0, RULE 5 FALLBACK under the DELIVERY BOUND (13.48971):     *)
(* the LocalFallback constants — payment lift <<A,B,C,D>> (payer A, payee  *)
(* D the sole voter, 1/1, commit-wins), everyone honest and reachable,     *)
(* SeekFallback TRUE / SeekFirst FALSE / Step 1 / Expire 1 + Grace 0 /     *)
(* TimeLimit 3 (deadlines 1/2/3 for {C,D}/{B,C}/{A,B}) — with the          *)
(* delivery bound armed: DelayBound = TRUE, Delay = 1, so a signature      *)
(* message between two live parties must be delivered within one tick of   *)
(* its send (Local.tla header DELIVERY BOUND).  This is the MECHANISM      *)
(* smoke config: it shows the stamped layer moves, bounds, and stalls the  *)
(* clock without disturbing the holding set.  The study questions          *)
(* (smallest Step that closes the shortfall, and at what Delay) are the    *)
(* -fallback-study sibling's, NOT asked here.                              *)
(*                                                                         *)
(* NetGC = FALSE, REQUIRED: GC would collapse a net message without        *)
(* touching its stamp, and the orphan stamp would hold the clock against   *)
(* a message nothing can deliver (Local.tla's ASSUME rejects the pair).    *)
(* The state space is therefore NOT comparable to LocalFallback's          *)
(* (NetGC = TRUE there) even before the bound prunes schedules.            *)
(*                                                                         *)
(* Expected (checked): the FULL LocalFallback holding set HOLDS unchanged  *)
(* (the bound only REMOVES schedules — every state reachable here is       *)
(* reachable in LocalFallback), plus StampBackedL (every stamp backed by   *)
(* an in-flight copy — the no-spurious-deadlock pin).  Non-vacuity         *)
(* (deliberately FALSE, -simulate over this module):                       *)
(* scratch-LocalDelayInert.cfg (DelayInertL — the stamp layer really       *)
(* moves), scratch-LocalDelayDeliver.cfg (ProbeNoBoundedDeliveryL — a      *)
(* message really is delivered under the bound),                           *)
(* scratch-LocalDelayStall.cfg (ProbeNoClockStallL — the clock really is   *)
(* held at born + Delay with a live-destined message pending, where only   *)
(* its delivery can move the run on).  The off-mode pin is                 *)
(* scratch-LocalDelayOff.cfg (DelayInertL POSITIVE over the complete       *)
(* LocalDirectOff space).                                                  *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalFallbackDelay.tla                                            *)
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
TimeLimitValue == 3                \* covers the payer-side deadline 1+0+2*1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == FALSE                \* REQUIRED off under DelayBound (header)
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)

(* The 13.4897 fallback switches (overridable definitions in Local.tla). *)
StepValue         == 1
SeekFallbackValue == TRUE

(* The 13.48971 delivery-bound switches. *)
DelayBoundValue == TRUE
DelayValue      == 1

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
