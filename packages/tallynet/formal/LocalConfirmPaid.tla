--------------------------- MODULE LocalConfirmPaid ---------------------------
(***************************************************************************)
(* Local lift L2, the all-honest CONFIRMED base (13.48963): the exact      *)
(* LocalCarriedPayee constants — payment lift <<A,B,C,D>> (payer A, payee  *)
(* D the sole voter, 1/1, commit-wins), Crashed = {}, clock live (Expire   *)
(* 1 + Grace 0 < TimeLimit 2), carried release armed (ordered licence),    *)
(* recovery layer disarmed — with the CONFIRMATION armed under the L2a     *)
(* resolution (ConfirmRace <- "L2a") and the capacity probe layer OFF      *)
(* (AllowLift2L <- FALSE; ProbeNoLift2L is checked POSITIVELY — the        *)
(* overlift question is LocalConfirmRaceA's).                              *)
(*                                                                         *)
(* The clean path this config commits: the payer's chit turns good, the    *)
(* confirmation signs and propagates (held, never god's-eye), the payee    *)
(* ships on SeenConfL — and at rest the route is EXACTLY paid              *)
(* (ConfirmedEvenA, no payee exemption: the L2a replacement for L1's       *)
(* CarriedContainmentL, which breaks here only on mid-reassert states —    *)
(* its no-confirmation restriction CarriedContainmentNoConfL still         *)
(* stands).  The ranking pins: ReleasedDeadUnlessReassertL (a release      *)
(* still beats an UNconfirmed commit), ConvergesL2 (per-edge value a       *)
(* function of the final held sets alone — the L2a/L2b order-independence  *)
(* pin), ReassertNeedsConfirmL / ReassertByReceiverL / ReassertOnCommitL   *)
(* (the third kind is exactly the L2a resolution chit), and the polyline   *)
(* shield ConfirmedChitStandsL (a confirmed payer chit is never released   *)
(* after the fact — cycle counterexample is the Circular config's          *)
(* scratch).  NoReassertL and ReleaseFreesGiverL are deliberately OFF      *)
(* this holding set: the re-assertion breaks both BY DESIGN               *)
(* (scratch-LocalReassertProbe is the witness).                            *)
(*                                                                         *)
(* Expected (checked): the L2a holding set HOLDS.  Non-vacuity from the    *)
(* scratch cfgs over this module: ProbeNoConfirmL (it signs and            *)
(* propagates), ProbeNoConfirmPaidL (the clean confirmed ending),          *)
(* ProbeNoReassertL (a released chit really re-asserts),                   *)
(* ProbeNoConfirmHealedRestL (ConfirmedEvenA's antecedent met with a       *)
(* genuine reassert in it), ProbeNoPayeeHealA (the shipped payee's own     *)
(* reversed chit healed by its own hand), ProbeNoShipLossL (the shared     *)
(* pre-heal race state — same probe the L2b config turns into a loss)      *)
(* each VIOLATED; scratch-LocalConfirmGrace1 re-finds the reassert at the  *)
(* latest possible release instant (Grace 1, window opening exactly at     *)
(* TimeLimit); scratch-LocalConfirmNone is the ConfirmRace <- "none" twin  *)
(* (the L1 holding set + ConfInertL, the byte-identity regression).        *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConfirmPaid.tla *)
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
GraceOneValue     == 1             \* the boundary leg (scratch-LocalConfirmGrace1)
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

(* The L2 switches (Local.tla definition overrides): the confirmation armed
   under the L2a (confirmation-wins) resolution; the "none" twin is the
   byte-identity regression; lift2 off (ProbeNoLift2L positive). *)
ConfirmRaceValue  == "L2a"
ConfirmNoneValue  == "none"
AllowLift2Value   == FALSE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
