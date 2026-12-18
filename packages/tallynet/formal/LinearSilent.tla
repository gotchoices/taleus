-------------------------- MODULE LinearSilent -------------------------------
(***************************************************************************)
(* Checked configuration for SettlementDelivery.tla on a LINEAR (payment)   *)
(* route — the R5/R31 "closing-path delivery" check.  In a circular lift    *)
(* the final chit travels back to the originator over a tally; in a linear  *)
(* lift there is no such tally, so (docs/lift-model.md R5) the payee's word *)
(* reaches the payer "directly through a contact point or back along the    *)
(* route".  This config exercises both halves with a silent interior node.  *)
(*                                                                         *)
(* Route <<A, B, C>>: payer A, interior B, payee C.  Tally edges {A,B},     *)
(* {B,C}; the closing link <<C,A>> is NOT a tally (TallyEdges excludes it — *)
(* pinned by ASSUME).  Crashed = {B}: the INTERIOR node may go silent at    *)
(* any point (the probes target promise-THEN-crash: B relays promises, then *)
(* stops relaying and answering).  A is the REMOTE party here — the PAYER   *)
(* beyond the silence, the one R5 says must still hear the payee's word.     *)
(*                                                                         *)
(* RESULT-FLOW ORIENTATION.  ResultEdges orients the result propagation as  *)
(* the ring A->C->B->A, so the payee C's word travels BACK ALONG THE ROUTE  *)
(* C->B->A to reach the payer A (R5's "back along the route"), passing      *)
(* THROUGH the interior B; A's own disclosure to C (A->C) closes the        *)
(* propagation cycle so promises circulate and C can complete.  There is    *)
(* deliberately NO direct C->A push edge: a direct payee->payer link would  *)
(* itself deliver the word to A and so HIDE the R31 stranding — that direct *)
(* reach around the silent node is exactly what a contact point provides    *)
(* (R5's "directly through a contact point", the pull in the rescue         *)
(* variant).  So A's ONLY inbound push path is from B (pinned by ASSUME):   *)
(* with B silent, nothing new can reach A except its own Pull.  See         *)
(* README.md § Findings "13.48 linear lift (R5/R31)" for why C->A-in-       *)
(* ResultEdges (the ticket sketch) is incompatible with witnessing the      *)
(* payer stranding.                                                         *)
(*                                                                         *)
(* Voters = {C}, CommitNeed = VoidNeed = 1: the payee is the sole decider   *)
(* (the deciding word on a payment is the payee's acceptance).  This also   *)
(* makes PayerStranded SOUND: A is not a voter, so it contributes no vote   *)
(* of its own toward the threshold, and the single vote C_C can reach A     *)
(* only through B.  Byzantine = {}, AllowVoteEquiv = FALSE, corrected rule, *)
(* deadline quiescent (TimeLimit = 0 < Expire = 1): no NP/NC exists, so     *)
(* void is unreachable and the focus stays on delivery, not splits.         *)
(*                                                                         *)
(* PayerStranded is R31's linear half sharpened to an INVARIANT: once B is  *)
(* down without itself holding a deciding block, the payer A can never hold *)
(* one (it loses nothing — Finalize is gated on HoldsOutcome, so no false   *)
(* lock — but stays pending).  Soundness of the ~HoldsOutcome(B)            *)
(* discriminator: A's only inbound is from B (ASSUME), so held[A] is a      *)
(* subset of held[B]_frozen union {P_A} (A is honest, not a voter,          *)
(* AllowHonestRefuse = FALSE, so A signs only P_A).  HoldsOutcome(A) here    *)
(* means commit (void unreachable), which needs the single vote C_C in      *)
(* held[A].  C_C in held[A] => C_C in held[B] (P_A is not C_C).  But B's     *)
(* only inbound is from C (ResultEdges <<C,B>>), and DPush sends WHOLE held  *)
(* sets, so any message carrying C_C carried C's whole held at send time,   *)
(* which (Vote's guard) included the COMPLETE promise set.  Hence C_C in     *)
(* held[B] => complete promises in held[B] => Classify(held[B]) = commit =>  *)
(* HoldsOutcome(B).  Contrapositive: ~HoldsOutcome(B) => C_C not in held[B]  *)
(* => C_C not in held[A] => ~HoldsOutcome(A).  NOTE: leans on whole-held     *)
(* snapshots and Byzantine = {} (byzantine single-signature injection would *)
(* break it) — the same shape as DeliverSilentNoHelp's RemoteStranded.      *)
(*                                                                         *)
(* Expected outcome: NO violation of the four safety invariants or of       *)
(* PayerStranded (exhaustive — the directional model is tiny); the three    *)
(* Probe* witnesses are checked from scratch .cfgs under -simulate.  See    *)
(* README.md § Findings "13.48 linear lift (R5/R31)".                       *)
(***************************************************************************)

EXTENDS SettlementDelivery, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C}
ByzantineValue == {}
CrashedValue   == {B}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* The result flow back along the route: A->C->B->A.  The payee C's word
   reaches the payer A as C->B->A (through the silent interior B); A->C
   closes the cycle for promise propagation.  No direct C->A edge (see the
   module comment). *)
ResultEdgesValue   == { <<A, C>>, <<C, B>>, <<B, A>> }

(* Committed (no-help) tier: self-interest push only.  The rescue variant
   (ProbePayerGetsOutcome) overrides these two from its scratch .cfg with
   ContactPointsRescue / AllowPullRescue below. *)
ContactPointsValue == {}
AllowPullValue     == FALSE

(* Tier-rescue values for the ProbePayerGetsOutcome scratch .cfg: the payee
   C publishes a reachable address (R32), and pull is enabled, so the
   stranded payer A can fetch C's merged copy around the silent B — R5's
   "directly through a contact point". *)
ContactPointsRescue == {C}
AllowPullRescue     == TRUE

(* Topology pins, evaluated by TLC at startup.  THE KEY STRUCTURAL CHECK:
   the linear route has exactly the two tally edges; the closing link {C,A}
   is a message path (PolyClosing / MsgEdges), not a tally.  No referee (C
   is a participant-voter).  The stranding shape: A's ONLY inbound push path
   is from B (holds under both committed ContactPoints = {} and the rescue
   ContactPoints = {C}, since A is never a contact point). *)
ASSUME TallyEdges = { {A, B}, {B, C} }
ASSUME PolyClosing = { <<C, A>> }
ASSUME {C, A} \notin TallyEdges
ASSUME Referees = {}
ASSUME \A n \in Nodes : (A \in DPushTargets(n)) <=> (n = B)

(* R31 as an invariant (no-help tier only): with B silent and not itself
   holding a deciding block, the stranded payer A never obtains one.
   Soundness argument in the module comment above. *)
PayerStranded == (B \in down /\ ~HoldsOutcome(B)) => ~HoldsOutcome(A)

(* Vacuity probes (see CorrectedSoleReferee.tla / DeliverSilentNoHelp.tla):
   deliberately FALSE "invariants" checked from scratch .cfgs under
   -simulate; each violation trace WITNESSES reachability.  Not referenced
   by the committed .cfg. *)

(* R31's linear half: the payee's word settles the near side (C commits)
   while the payer A, beyond the silent B, stays pending with no outcome —
   loses nothing but never hears.  Violated (reachable) under the no-help
   committed constants. *)
ProbePayerStuck ==
    ~( /\ B \in down
       /\ \E n \in Participants : decision[n] = "commit"
       /\ decision[A] = "pending"
       /\ ~HoldsOutcome(A) )

(* R5's "directly through a contact point": with B down and holding no
   deciding block (so B cannot have relayed one), the payer A nonetheless
   holds the outcome — which it can only have pulled from the contact point
   C around the silent B.  Violated (reachable) under the rescue constants
   (ContactPointsRescue / AllowPullRescue). *)
ProbePayerGetsOutcome ==
    ~( /\ B \in down
       /\ ~HoldsOutcome(B)
       /\ HoldsOutcome(A) )

(* R5/R31 positive half: with the circuit INTACT (B never crashes, or
   crashes only after relaying the vote back), the payee's word DOES reach
   the payer back along the route and A holds the outcome.  Violated
   (reachable) by any circuit-intact run under the no-help constants — so
   the stranding is about the silence, not an unreachable result. *)
ProbePayerNeverOutcome == ~HoldsOutcome(A)

==============================================================================
