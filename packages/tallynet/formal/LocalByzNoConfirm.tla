--------------------------- MODULE LocalByzNoConfirm ---------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE PAYER THAT WITHHOLDS     *)
(* ITS CONFIRMATION.  Linear <<A,B,C,D>>, byzantine PAYER A, ConfirmRace   *)
(* "L2a", lift2 off, L1 on, NO byzantine switches: SignConfirm is          *)
(* honest-gated, so a byzantine payer simply never signs — L2a DEGENERATES *)
(* TO L1 (ConfInertL checked POSITIVELY: the whole confirmation layer      *)
(* stays frozen; NoReassertL positive — no reassert can ever be licensed). *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run + scratch witness): the clean       *)
(* all-committed ending is reachable with the confirmation never signed —  *)
(* the payee ends EVEN AND UNSHIPPED (ProbeNoCleanUnshippedA violated):    *)
(* stuck, not short.  The withholder GAINS nothing on the record (its own  *)
(* give-tally is committed: BalA(A) = -1, the committed intention); what   *)
(* it buys is the payee's hesitation — outside the model, priced as the    *)
(* L2 finding 6 signed-then-lost variant (cited, not re-run).  PROOF       *)
(* trail: NONE (C9) — an unsigned confirmation is indistinguishable from   *)
(* a slow one.                                                             *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzNoConfirm.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {A}              \* the payer is the cheat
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
ConfirmRaceValue  == "L2a"         \* armed — and still inert: that is the point
AllowLift2Value   == FALSE

(* Topology + containment pins. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}
ASSUME ByzNbhd = {A, B}
ASSUME RemoteEdges = {{C, D}}

==============================================================================
