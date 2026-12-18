-------------------------- MODULE DeliverSilentNoHelp -------------------------
(***************************************************************************)
(* Checked configuration for SettlementDelivery.tla: TIER 1 ONLY — the     *)
(* self-interest propagation (R27) with a silent interior participant and  *)
(* no help (no referee answer, no contact point).  The R31 question: what  *)
(* does the party BEYOND the silent one see?                               *)
(*                                                                         *)
(* Ring A-B-C-D; ResultEdges is the orientation A->B->C->D->A — R27's      *)
(* "from each party to the partner that gave it value": value flowed       *)
(* D->C->B->A->D during the lift, so each party pushes the result to its   *)
(* value GIVER, one step around.  Crashed = {C}: C may go silent at any    *)
(* point (the Probe below targets the promise-THEN-crash ordering; a       *)
(* crash before promising leaves the promise set incomplete and nothing    *)
(* settles here — that is CorrectedCrash's already-covered case, and with  *)
(* the deadline quiescent it only stalls).  D is the REMOTE party: its     *)
(* only inbound ResultEdge is <<C, D>> (pinned by ASSUME), so with C down  *)
(* nothing can ever send to D.  Voters = {A, B} (both on the near side,    *)
(* CommitNeed = VoidNeed = 2): the deciding majority forms at B — P_C      *)
(* relays C->D->A->B before the crash, A and B vote, C_A reaches B over    *)
(* A->B — so the lift genuinely settles on the near side while D is        *)
(* stranded.  Byzantine = {}, corrected rule, deadline quiescent           *)
(* (TimeLimit = 0 < Expire): no NP or NC exists, so void is unreachable    *)
(* and the focus stays on delivery, not splits.                            *)
(*                                                                         *)
(* RemoteStranded is R31 sharpened to an INVARIANT for this tier: once C   *)
(* is down without itself holding a deciding block, D can never hold one.  *)
(* Soundness of the ~HoldsOutcome(C) discriminator: every message to D     *)
(* comes from DPush(C) and is a snapshot of held[C] at send time, a        *)
(* subset of C's final held (held only grows, and freezes at the crash);   *)
(* D's own additions are only Sig(D, "P") (D is honest, not a voter, and   *)
(* AllowHonestRefuse = FALSE).  A vote face can enter a snapshot only      *)
(* after its voter saw the complete promise set (Vote's guard), and        *)
(* snapshots are whole held sets, so any held[C] containing both commit    *)
(* votes also contains the complete promise set — i.e. HoldsOutcome(C).    *)
(* Contrapositive: ~HoldsOutcome(C) means no subset of held[C] u {P_D}     *)
(* classifies, so held[D] never does.  NOTE: the argument leans on whole-  *)
(* held snapshot messages and Byzantine = {} (byzantine injection sends    *)
(* single-signature messages, which would break it).                       *)
(*                                                                         *)
(* Expected outcome: NO violation of the four safety invariants or of      *)
(* RemoteStranded; ProbeRemoteStuck violated under -simulate (the R31      *)
(* witness — near side committed, D pending with no outcome).  See         *)
(* README.md § Findings "13.47 delivery tiers".                            *)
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
ContactPointsValue == {}
AllowPullValue     == FALSE

(* Topology pins, evaluated by TLC at startup: the four ring tally edges;
   no referee; and the stranding shape — D's ONLY inbound delivery path is
   from C (no other node targets D), so a silent C strands exactly D. *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, D}, {D, A} }
ASSUME Referees = {}
ASSUME \A n \in Nodes : (D \in DPushTargets(n)) <=> (n = C)

(* R31 as an invariant (this tier only): with C silent and not itself
   holding a deciding block, the stranded D never obtains one — it loses
   nothing (no false lock: Finalize is gated on HoldsOutcome) but stays
   pending.  Soundness argument in the module comment. *)
RemoteStranded == (C \in down /\ ~HoldsOutcome(C)) => ~HoldsOutcome(D)

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs under -simulate; each violation
   trace WITNESSES reachability.  Not referenced by the committed .cfg. *)
ProbeNearSettles == \A n \in Participants : decision[n] # "commit"
ProbeRemoteStuck ==
    ~( /\ C \in down
       /\ \E n \in Participants : decision[n] = "commit"
       /\ decision[D] = "pending"
       /\ ~HoldsOutcome(D) )
(* Violated only by a circuit-INTACT run (C relays the votes to D before
   crashing, or never crashes): R31's positive half — with the circuit
   intact the result goes all the way around. *)
ProbeRemoteNeverOutcome == ~HoldsOutcome(D)

==============================================================================
