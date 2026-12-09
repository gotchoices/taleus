------------------------- MODULE LocalByzTerminusDouble ------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE LYING PAYEE — the        *)
(* terminus DOUBLE-SIGNS the outcome.  Linear <<A,B,C,D,E>>, byzantine     *)
(* payee E (sole voter) with AllowVoteEquiv: ByzVoteEquivocate signs BOTH  *)
(* C and NC and broadcasts each separately.  RecoveryEnabled = TRUE — the  *)
(* double signature is exactly the equivocation proof the recovery layer   *)
(* (13.488) licenses reversals with ("equiv-any"; the boundary anchors at  *)
(* the payee's own position, so EVERY tally is reversible).  L1 on.  This  *)
(* is the first config to arm BOTH the release ledger and the recovery     *)
(* layer: the TESTED cross-licence ranking is ContributionA — a recovery   *)
(* chit outranks everything on its tally (reported, not decided).          *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run + scratch witnesses): at the        *)
(* FULL-RECOVERY rest every honest party is exactly even (RecoveredEvenA)  *)
(* — the forfeited payment lands on the byzantine payee: SELF-HARM.  At    *)
(* recovery-quiet carried rests CarriedContainmentA holds.  PROOF trail    *)
(* (C2): the two faces carry E's own signature — some honest node holds    *)
(* BOTH (ProbeNoBothFacesA violated): self-proving, attributable,          *)
(* portable evidence.                                                      *)
(*                                                                         *)
(* DELIBERATELY OFF this holding set: Atomicity / EdgeAtomicity — under    *)
(* commit-wins a double-signing voter makes the decision-layer split       *)
(* transiently reachable even among honest remotes (ContainN5Equiv,        *)
(* § 13.487: it heals via Refinalize).  The containment currency HERE is   *)
(* BalA at rest, not decision locks.  RecovInertL off (recovery is live).  *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzTerminusDouble.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {E}              \* ... and it lies with both faces
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE        \* the double signature (ByzVoteEquivocate)
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE       \* the double-sign licence, armed
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

(* Topology + containment pins. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}
ASSUME ByzNbhd = {D, E}
ASSUME RemoteEdges = {{A, B}, {B, C}}

==============================================================================
