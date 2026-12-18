-------------------------- MODULE DeliverSilentContact ------------------------
(***************************************************************************)
(* Checked configuration for SettlementDelivery.tla: TIER 3 — a published  *)
(* CONTACT POINT (R32) rescuing the party a silent participant stranded,   *)
(* with NO referee at all.  Same ring, orientation, silent node and voter  *)
(* rule as DeliverSilentNoHelp (A-B-C-D, ResultEdges A->B->C->D->A,        *)
(* Crashed = {C}, remote = D, Voters = {A, B}, CommitNeed = VoidNeed = 2)  *)
(* — the one change from the no-help config is ContactPoints = {A} and     *)
(* AllowPull = TRUE: near-side voter A (think: the originator) published   *)
(* a reachable address in the proposal.                                    *)
(*                                                                         *)
(* A contact point is reachable BOTH ways (design.md § Contact points):    *)
(* it is pushed to — every node's DPushTargets includes A, so B's votes    *)
(* reach A directly (the R32 courtesy push; here it also means A, not      *)
(* just B, assembles the deciding block) — and pulled from — Pull's        *)
(* answerer set is {A}, so the stranded D can fetch A's merged copy        *)
(* around the silent C.                                                    *)
(*                                                                         *)
(* The stranding shape still holds (ASSUME below): nothing targets D       *)
(* except C, so with C down the only way anything new reaches D is D's     *)
(* own Pull from A.                                                        *)
(*                                                                         *)
(* Expected outcome: NO violation of the four safety invariants;           *)
(* ProbeRemoteGetsOutcome violated under -simulate — the R32 witness: C    *)
(* down without itself holding a deciding block (so C cannot have relayed  *)
(* one; see DeliverSilentNoHelp's snapshot argument), yet D holds the      *)
(* outcome, which it can then only have assembled by pulling the contact   *)
(* point A.  See README.md § Findings "13.47 delivery tiers".              *)
(***************************************************************************)

EXTENDS SettlementDelivery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {C}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

ResultEdgesValue   == { <<A, B>>, <<B, C>>, <<C, D>>, <<D, A>> }
ContactPointsValue == {A}
AllowPullValue     == TRUE

(* Topology pins, evaluated by TLC at startup: no referee (the answerer is
   a participant); D's only inbound DELIVERY path is still from C (the
   contact point A is a push TARGET, never a pusher toward D); A is never
   its own target. *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, D}, {D, A} }
ASSUME Referees = {}
ASSUME \A n \in Nodes : (D \in DPushTargets(n)) <=> (n = C)
ASSUME A \notin DPushTargets(A)

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs under -simulate.  Not referenced
   by the committed .cfg.  ProbeRemoteGetsOutcome's violation is the R32
   rescue witness (same ~HoldsOutcome(C) discriminator as the referee
   config, with the pull necessarily from A — the only answerer). *)
ProbeNearSettles == \A n \in Participants : decision[n] # "commit"
ProbeRemoteGetsOutcome ==
    ~( /\ C \in down
       /\ ~HoldsOutcome(C)
       /\ HoldsOutcome(D) )

==============================================================================
