-------------------------- MODULE DeliverSilentReferee ------------------------
(***************************************************************************)
(* Checked configuration for SettlementDelivery.tla: TIER 2 — the referee  *)
(* answer (R28) rescuing the party a silent participant stranded.  Same    *)
(* ring, orientation and silent node as DeliverSilentNoHelp (A-B-C-D,      *)
(* ResultEdges A->B->C->D->A, Crashed = {C}, remote = D), plus a referee   *)
(* voter R: Voters = {A, B, R} with strict majority CommitNeed =           *)
(* VoidNeed = 2, AllowPull = TRUE.                                         *)
(*                                                                         *)
(* R IS ALSO IN ContactPoints.  The 13.47 ticket sketch gives a bare       *)
(* referee no inbound channel at all (DPush excludes referees; Pull only   *)
(* reads FROM answerers), so a referee outside ContactPoints would hold    *)
(* nothing forever and could neither vote nor serve — the model would say  *)
(* nothing.  design.md § Contact points resolves it: "a voter-only         *)
(* referee rides no tally link" and "the originator and every voter must   *)
(* publish a contact point" — a referee that matters IS published.  So R   *)
(* in ContactPoints is how the referee is FED (members push the record to  *)
(* its address); the R28 tier under test is the ANSWER — the stranded D    *)
(* pulling R's merged copy.  The tier-3 config (DeliverSilentContact)      *)
(* differs by whose copy answers: a near-side PARTICIPANT's (R32           *)
(* courtesy), with no referee at all.                                      *)
(*                                                                         *)
(* The stranding shape still holds (ASSUME below): R has no ResultEdges    *)
(* and is its own contact point exclusion, so nothing targets D except C,  *)
(* and R itself never pushes (DPushTargets(R) = {}) — R's material leaves  *)
(* it ONLY via Pull, which keeps the rescue attributable to the R28 tier.  *)
(*                                                                         *)
(* Expected outcome: NO violation of the four safety invariants;           *)
(* ProbeRemoteGetsOutcome violated under -simulate — the R28 witness: C    *)
(* down without itself holding a deciding block (so C cannot have relayed  *)
(* one; see DeliverSilentNoHelp's snapshot argument), yet D holds the      *)
(* outcome, which it can then only have assembled by pulling R.  See       *)
(* README.md § Findings "13.47 delivery tiers".                            *)
(***************************************************************************)

EXTENDS SettlementDelivery, Integers, TLC

CONSTANTS A, B, C, D, R

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A, B, R}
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
ContactPointsValue == {R}
AllowPullValue     == TRUE

(* Topology pins, evaluated by TLC at startup: the referee is real
   (Referees = {R}); D's only inbound DELIVERY path is still from C (R is
   a target of everyone but targets no one); so with C down the only way
   anything new reaches D is D's own Pull from R. *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, D}, {D, A} }
ASSUME Referees = {R}
ASSUME \A n \in Nodes : (D \in DPushTargets(n)) <=> (n = C)
ASSUME DPushTargets(R) = {}

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs under -simulate.  Not referenced
   by the committed .cfg.
   ProbeRemoteGetsOutcome's violation is the R28 rescue witness: with
   ~HoldsOutcome(C), nothing C sent (all subsets of its frozen held) nor
   D's own P_D can complete a deciding block, so the block D holds must
   include material pulled from R. *)
ProbeNearSettles == \A n \in Participants : decision[n] # "commit"
ProbeRemoteGetsOutcome ==
    ~( /\ C \in down
       /\ ~HoldsOutcome(C)
       /\ HoldsOutcome(D) )

==============================================================================
