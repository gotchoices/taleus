---------------------------- MODULE RefereeSilent ----------------------------
(***************************************************************************)
(* Checked configuration for SettlementDelivery.tla (13.485,               *)
(* one-honest-referee family): DELIVERY when the SOLE REFEREE goes silent.  *)
(* The liveness configs (LiveReferee / LiveRefereeNoPromise) ask whether a  *)
(* lift finishes when a PARTICIPANT goes quiet; this asks the complementary *)
(* question — what the parties LEARN when the REFEREE (the lone decider)    *)
(* goes quiet, before vs. after it has decided — under the directional,     *)
(* tiered delivery model (R27 self-interest push + R28/R32 pull).           *)
(*                                                                         *)
(* Ring A-B-C, Voters = {R} the SOLE voter (CommitNeed = VoidNeed = 1),     *)
(* Crashed = {R} (the referee may go silent at ANY point), Byzantine = {},  *)
(* corrected rule, deadline QUIESCENT (TimeLimit = 0 < Expire = 1) so the   *)
(* only vote anyone ever casts is the referee's commit — the focus is       *)
(* delivery, not splits or void.                                            *)
(*                                                                         *)
(* RESULT-FLOW ORIENTATION.  ResultEdges orients the self-interest result   *)
(* flow AROUND THE PARTICIPANT RING, A->B->C->A, so that once ANY           *)
(* participant holds the referee's vote it propagates by self-interest      *)
(* (R27) one step at a time all the way around.  R IS A CONTACT POINT       *)
(* (ContactPoints = {R}) with AllowPull = TRUE — the standard               *)
(* bare-referee-needs-a-contact-point handling (DeliverSilentReferee):      *)
(* under the tiered model a referee has NO inbound channel unless it is a   *)
(* contact point, so R in ContactPoints is how R is FED the promises (each  *)
(* participant's courtesy DPush) and how R SERVES while up (Pull answerer). *)
(*                                                                         *)
(* HOW THE VOTE ESCAPES R.  DPushTargets(R) = {} (pinned by ASSUME): R has  *)
(* no ResultEdges successor and is excluded from its own contact set, so R  *)
(* NEVER pushes.  The referee's single C_R therefore leaves R ONLY via a    *)
(* participant's Pull (R28/R32) while R is still up; from there it spreads  *)
(* participant-to-participant by the R27 DPush relay.  This is why "a       *)
(* participant that holds the vote can pass it on" needs no referee         *)
(* availability once one party has pulled it.                               *)
(*                                                                         *)
(* THE TWO SILENCE TIMINGS (both are PROBES — reachability witnesses — not  *)
(* invariant violations; the four safety invariants all hold, see below):   *)
(*                                                                         *)
(*   (1) Silent BEFORE voting (ProbeAllPendingNoVote).  R crashes with      *)
(*       ~HoldsOutcome(R) — it never cast a vote — and no participant holds *)
(*       an outcome, so every participant stays pending forever.  WHO IS    *)
(*       AFFECTED: everyone.  This is C6/C7 made concrete — the lone        *)
(*       referee is a single point of trust, and its silence BEFORE         *)
(*       deciding stalls the whole lift.  Soundness that the stall is real  *)
(*       (never a late rescue): R is the ONLY voter, the deadline is        *)
(*       quiescent (no DeadlineVote) and Byzantine = {} (no equivocation),  *)
(*       so if R never signs a vote face then NO C_R or NC_R ever exists,   *)
(*       hence no participant can ever assemble a deciding block —          *)
(*       ~HoldsOutcome everywhere, permanently.  (It takes no value — C6 —  *)
(*       but holds everyone's credit pending.)                             *)
(*                                                                         *)
(*   (2) Silent AFTER voting, partial delivery (ProbeRelayReachesAll).  R   *)
(*       casts C_R, it reaches at least one participant (that participant   *)
(*       Pull-ed R while R was up), then R crashes; that participant        *)
(*       relays the referee's vote onward along ResultEdges (R27) and       *)
(*       EVERY participant settles — with no further help from R.  WHO IS   *)
(*       AFFECTED: no one.  Soundness that the post-crash spread is the     *)
(*       R27 relay (not more pulls): with R in down, Pull from R is         *)
(*       DISABLED (Pull's `a \notin down` guard, and R is the only          *)
(*       answerer in Referees \cup ContactPoints), so once R is silent no   *)
(*       participant can obtain anything new by Pull; the only way the vote *)
(*       reaches a participant that had not already pulled is the R27       *)
(*       DPush relay from a peer that holds it.  And since R itself cannot  *)
(*       DPush (DPushTargets(R) = {}), the vote must first escape R via a   *)
(*       Pull while R was up — so the trace is Pull-then-relay.  The        *)
(*       witnessed all-committed state with R in down therefore requires    *)
(*       the relay for every participant that did not pull before R fell.   *)
(*                                                                         *)
(* NO SPLIT POSSIBLE HERE.  With a single honest voter R, commit and void   *)
(* can never coexist (R signs at most one vote face), so                    *)
(* Atomicity/EdgeAtomicity/VoidSafety CANNOT fail — they are listed so the  *)
(* delivery runs are checked against the full safety set, not because a     *)
(* split is expected.  Byzantine = {}, so ByzEquivocate/ByzVoteEquivocate   *)
(* (which still inject over the broadcast Peers) stay quiescent.            *)
(*                                                                         *)
(* Expected outcome: NO violation of the four safety invariants; the two    *)
(* timings witnessed by ProbeAllPendingNoVote / ProbeRelayReachesAll        *)
(* violations under -simulate from scratch .cfgs.  See README.md § Findings *)
(* "13.485 trusted referees — one honest referee, liveness & silence".      *)
(***************************************************************************)

EXTENDS SettlementDelivery, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {}
CrashedValue   == {R}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Result flow around the participant ring A->B->C->A (R27).  R publishes a
   contact point so it is fed the promises and can serve while up; pull on. *)
ResultEdgesValue   == { <<A, B>>, <<B, C>>, <<C, A>> }
ContactPointsValue == {R}
AllowPullValue     == TRUE

(* Topology pins, evaluated by TLC at startup:
   - the three ring tally edges (the lift routes around A-B-C);
   - the referee is real (Referees = {R});
   - R NEVER pushes (DPushTargets(R) = {}): its vote escapes only via a
     participant's Pull, after which the R27 relay carries it; this is what
     makes the "a holder can pass it on with no referee help" result
     attributable to the relay, and the silent-before-vote stall total;
   - each participant pushes to exactly its ring successor AND to the
     contact-point referee R (the courtesy push that feeds R). *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, A} }
ASSUME Referees = {R}
ASSUME DPushTargets(R) = {}
ASSUME DPushTargets(A) = {B, R}
ASSUME DPushTargets(B) = {C, R}
ASSUME DPushTargets(C) = {A, R}

(* Vacuity / timing probes (see DeliverSilentReferee.tla): deliberately
   FALSE "invariants" checked from scratch .cfgs under -simulate; each
   violation trace WITNESSES reachability.  Not referenced by the committed
   .cfg (which checks only the four safety invariants).

   Timing 1 — silent BEFORE voting strands everyone.  Reachable state: R is
   down, never voted (~HoldsOutcome(R)), and every participant is pending
   with no deciding block.  (By the soundness note in the header this state
   is terminal for the participants — nothing can ever settle them.) *)
ProbeAllPendingNoVote ==
    ~( /\ R \in down
       /\ ~HoldsOutcome(R)
       /\ \A p \in Participants : decision[p] = "pending" /\ ~HoldsOutcome(p) )
(* StallPermanent — the MACHINE-CHECKED permanence of the silent-before-vote
   stall (an INVARIANT in the committed .cfg, shape of DeliverSilentNoHelp's
   RemoteStranded).  While the sole voter R is down and has itself never
   assembled an outcome, NO participant ever holds one either — so the
   ProbeAllPendingNoVote state is not merely reachable but TERMINAL for the
   participants.  Sound because with Byzantine = {}, the deadline quiescent
   (no DeadlineVote) and no NP face (AllowHonestRefuse = FALSE, so no
   RefuseVote), R's ONLY vote is Vote(R) — which requires PromiseComplete,
   so R's single C_R always co-classifies commit the instant it exists.
   Hence ~HoldsOutcome(R) <=> R signed no vote face <=> no C/NC face exists
   anywhere, and a participant can hold an outcome only by pulling R's C_R.
   Carried by the exhaustive DSpec graph (797 K distinct, ~30 s). *)
StallPermanent ==
    (R \in down /\ ~HoldsOutcome(R)) => \A p \in Participants : ~HoldsOutcome(p)

(* Timing 2 — silent AFTER voting strands no one.  Reachable state: R is
   down, yet EVERY participant has settled commit.  Since R down disables
   Pull from R, every participant that had not pulled before the crash
   obtained the vote by the R27 relay around the ring. *)
ProbeRelayReachesAll ==
    ~( /\ R \in down
       /\ \A p \in Participants : decision[p] = "commit" )

==============================================================================
