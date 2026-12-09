--------------------------- MODULE LocalByzFalseSilent -------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE FALSE "HE WENT SILENT".  *)
(* Linear <<A,B,C,D,E>>, byzantine interior C armed with ByzFalseCarry     *)
(* (an UNGROUNDED giver-signed release on its own give-tally — "my receive *)
(* was released", with nothing behind it) and ByzEarlyRelease (a           *)
(* receiver-signed release before any timeout).  L1 on, recovery off.      *)
(*                                                                         *)
(* THE LAUNDERING HEADLINE (verified by run, scratch witnesses): C's       *)
(* ungrounded carry on {C,D} LICENSES honest D's genuine carry on {D,E} —  *)
(* the loss lands on the PAYEE though nothing timed out.  Formally         *)
(* CarriedContainmentA still HOLDS (the payee is exempt by design): the    *)
(* finding is that the attack EXPLOITS the payee-sink design, not that it  *)
(* breaks containment.  Gain: BalA(C) = +1 at best (its receive {B,C}      *)
(* committed, its give {C,D} self-released) — exactly ONE direct-partner   *)
(* default, the walk-away ceiling (UnitRangeA).  The edge case where the   *)
(* false carry meets the real commit in flight is the REVERSE arm (header  *)
(* decision 2): the ratified give-tally is zeroed, same chit.              *)
(*                                                                         *)
(* PROOF trail (C2 with a C9 caveat): the ungrounded chit IS the evidence  *)
(* — CarryOrderedChainL's violation names a giver-signed release with NO   *)
(* released payer-side tally, attributable to C's signature — but only to a  *)
(* CHAIN AUDIT: the direct partner D sees a well-formed giver-signed chit  *)
(* it cannot locally refute (its licence reads only "a release exists on   *)
(* my receive-tally").  ByzEarlyRelease is pure self-harm: the signer is   *)
(* the tally's receiver, forfeiting its own receipt early.                 *)
(*                                                                         *)
(* CarryOrderedChainL is OFF this holding set (violated BY DESIGN — it is  *)
(* the attack's fingerprint, witnessed from scratch).                      *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzFalseSilent.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {C}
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

(* Topology + containment pins (same honest-empty RemoteEdges note as
   LocalByzRelayHide: a mid-route cheat at N5 leaves no remote EDGE; the
   remote NODES A and E are covered by CarriedContainmentA / the payee
   exemption finding). *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}
ASSUME ByzNbhd = {B, C, D}
ASSUME RemoteEdges = {}

==============================================================================
