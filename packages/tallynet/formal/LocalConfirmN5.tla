---------------------------- MODULE LocalConfirmN5 ----------------------------
(***************************************************************************)
(* Local lift L2a at N = 5, ALL HONEST (13.48963): the five-node polyline  *)
(* <<A,B,C,D,E>> with nobody crashed — the confirmation and the release    *)
(* can be FAR APART (the confirmation signs at the payer's end while a     *)
(* release sits two-plus seats away), and a REMOTE party — one with no     *)
(* tally to either the payer or the payee — can hold one fact and not the  *)
(* other.  The four-node configs cannot separate them this far.            *)
(*                                                                         *)
(* The scratch leg over this module (scratch-LocalConfirmRemoteN5)         *)
(* violates ProbeNoRemoteClashN5: the confirmation stands while the        *)
(* MIDDLE tally {C,D} — remote from the payer's edge the confirmation      *)
(* attests and from the payee's edge it is meant to safeguard — is         *)
(* released and not yet re-asserted.  The clash is not a payer-side or     *)
(* payee-side phenomenon: it lives anywhere a release can.                 *)
(*                                                                         *)
(* The committed holding set is LocalConfirmPaid's, unchanged — the L2a    *)
(* pins are route-length-independent.                                      *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConfirmN5.tla   *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {}               \* all honest, all live: breadth leg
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

ConfirmRaceValue  == "L2a"
AllowLift2Value   == FALSE

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* THE REMOTE CLASH (deliberately FALSE; scratch-LocalConfirmRemoteN5):
   the confirmation coexists with a released, un-reasserted MIDDLE tally —
   adjacent to neither the payer's confirmed edge nor the payee's. *)
ProbeNoRemoteClashN5 ==
    ~(/\ conf
      /\ HasReleaseL({C, D})
      /\ ~HasReassertL({C, D}))

==============================================================================
