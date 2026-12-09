-------------------------- MODULE LocalConfirmRaceB ---------------------------
(***************************************************************************)
(* Local lift L2b, RELEASE WINS (13.48963): the same constants as          *)
(* LocalConfirmRaceA with the OTHER resolution (ConfirmRace <- "L2b").     *)
(* No re-assertion exists (ReassertL is "L2a"-gated): the confirmation is  *)
(* signed, propagated, and VALUE-INERT — the L0/L1 release-wins ranking    *)
(* stands, and a carried unwind runs all the way to the payee even when    *)
(* the payee already relied on the confirmation.                           *)
(*                                                                         *)
(* What this config commits, in two halves:                                *)
(*   1. L2b's value layer IS L1's, pin for pin: NoReassertL and            *)
(*      ReleaseFreesGiverL hold POSITIVELY (nothing revives a released     *)
(*      tally), ConvergesL holds in its original form, and the L1 rest     *)
(*      laws CarriedContainmentL / PayeeSinkEvenL hold UNRESTRICTED (the   *)
(*      payee is still the loss sink, confirmation or not).                *)
(*   2. L2b NEVER OVERLIFTS: with the same armed lift2 that RaceA uses,    *)
(*      ProbeNoOverliftL holds POSITIVELY — freed capacity, once reused,   *)
(*      is never re-taken (no reassert exists to re-take it).  The two     *)
(*      configs are the ticket's comparison: L2a pays in overlift, L2b     *)
(*      pays in ship loss.                                                 *)
(*                                                                         *)
(* THE SHIP LOSS (the L2b price): scratch-LocalShipLossProbe violates      *)
(* ProbeNoShipLossL — the payee holds the confirmation (it shipped) and    *)
(* its receive-tally is released anyway, forever (ReleaseFreesGiverL makes *)
(* the reversal final; PayeeSinkEvenL prices it at exactly the forfeited   *)
(* payment).  Under L2b "wait for the confirmation" is NOT a safe-to-ship  *)
(* rule: no held fact of the payee implies the god's-eye                   *)
(* AllCommittedCleanL that CleanStaysCleanL makes permanent.               *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConfirmRaceB.tla *)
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

CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

ConfirmRaceValue  == "L2b"
AllowLift2Value   == TRUE          \* same armed lift2 as RaceA: the contrast

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
