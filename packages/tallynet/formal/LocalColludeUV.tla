----------------------------- MODULE LocalColludeUV ----------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), COLLUSION: TWO ADJACENT INTERIOR     *)
(* RELAYS.  Polyline <<A,B,C,D,E,F>> (N6), Byzantine = {C, D} — a          *)
(* 2-adjacent mid-route coalition armed with ByzFalseCarry (ungrounded     *)
(* giver-signed releases) and ByzEarlyRelease (receiver-signed releases    *)
(* before any timeout).  L1 on, recovery off.  Adjacent colluders are      *)
(* peers: ordinary Push IS the side channel — no ColludeShare needed.      *)
(*                                                                         *)
(* THE QUESTION: does a second colluder DEEPEN the false-silent laundering *)
(* (LocalByzFalseSilent)?  Expected NO in value: the coalition's net is    *)
(* the sum over its EXTERNAL edges — internal {C,D} cancels, only {B,C}    *)
(* comes in and {D,E} goes out, so BalA(C) + BalA(D) <= 1                  *)
(* (CoalitionCeilingA): ONE direct-partner default, exactly the walk-away  *)
(* ceiling a single cheat already had.  What the second colluder buys is   *)
(* REACH, not value: C's ungrounded chit licenses D (whose own chit needs  *)
(* no licence either — it is a colluder), whose chit licenses the honest   *)
(* E, whose genuine carry releases the payee F's receive — the laundering  *)
(* lands one hop FURTHER from the first forged signature                   *)
(* (scratch-LocalColludeLaunderUV).  CarriedContainmentA still HOLDS: the  *)
(* loss parks on the payee (the payee-sink exemption), honest A, B, E are  *)
(* never short at rest.                                                    *)
(*                                                                         *)
(* PROOF trail (C2 with the C9 caveat DEEPENED): the first ungrounded      *)
(* chit in the chain is attributable (CarryOrderedChainL's violation       *)
(* names it — OFF this holding set, witnessed from scratch), but only to   *)
(* a chain audit that now walks TWO byzantine hops; each direct partner    *)
(* saw only a well-formed chit it could not locally refute.               *)
(*                                                                         *)
(* RemoteEdges pinned HONESTLY empty: ByzNbhd = {B,C,D,E} leaves only the  *)
(* terminal nodes A and F outside, and every tally edge touches the        *)
(* neighbourhood — edge-level remoteness is vacuous at N6 with a           *)
(* 2-adjacent mid-route coalition; NODE-level is not (A and F are covered  *)
(* by CarriedContainmentA / the payee-sink finding).                       *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalColludeUV.tla   *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E, F

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E, F>> }
VotersValue    == {F}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {C, D}           \* two adjacent interior relays
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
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
SwitchOn == TRUE                   \* cfg override target for the byz switches

(* Topology + containment pins (see header on the honest RemoteEdges = {}). *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, F}}
ASSUME ByzNbhd = {B, C, D, E}
ASSUME RemoteEdges = {}

(* The coalition's structural ceiling, pinned for this instance: internal
   {C,D} cancels; the only incoming external edge is {B,C} (the only
   outgoing is {D,E}), so the coalition cannot net more than ONE
   direct-partner default — a second colluder adds reach, not value. *)
CoalitionCeilingA == BalA(C) + BalA(D) <= 1

==============================================================================
