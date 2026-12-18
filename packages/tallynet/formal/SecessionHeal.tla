----------------------------- MODULE SecessionHeal -----------------------------
(***************************************************************************)
(* Model D with the healing lift AS A LIFT OF ITS OWN (13.66, gap 3 of the *)
(* 13.633 study): `Secession.tla`'s CompleteHeal is ONE atomic step that    *)
(* always succeeds, so the repair lift's own failure modes — it stalls, it  *)
(* finds no route, it finishes out of step with the original lift — were    *)
(* invisible.  This module gives the heal a RESULT of its own and races it  *)
(* against the original lift's boundary outcome.                            *)
(*                                                                         *)
(* THE TWO-LIFT ABSTRACTION (stated; this is NOT a full second lift).  The  *)
(* heal is modelled as a lift with a PAYEE-DECIDES result (the sole-voter   *)
(* design of findings/payee-decides.md): the heal's payee is its only       *)
(* decider, so the heal can COMMIT or NOT COMMIT — there is NO honest       *)
(* SPLIT.  That is the key simplification: a sole decider cannot leave two  *)
(* honest arc members disagreeing about the heal's outcome, so "the heal    *)
(* splits" has no reachable state here (structurally excluded by the        *)
(* abstraction, not disproved).  A heal run under a VOTING rule set could   *)
(* split; the backlog does not pin the heal's rule set — out of scope.      *)
(* The heal's outcome is one god's-eye tristate variable:                   *)
(*                                                                         *)
(*   healState : "pending" | "committed" | "stuck"                         *)
(*                                                                         *)
(*   - "pending"   — the repair lift is in flight (route being sought, the  *)
(*     payee undecided).  A reachable TRANSIENT the original lift's late    *)
(*     commit can race (a real system spends time here).                    *)
(*   - "committed" (HealCommit) — the heal's payee decides commit.  Effect  *)
(*     = Secession.tla's committed-heal value: every internal edge's old    *)
(*     chit superseded (the "superseded by lift X" co-signature IS part of  *)
(*     the repair lift's content, backlog § Remedy 2) and, at the value     *)
(*     layer, each internal edge carries one unit giver -> receiver under   *)
(*     the NEW lift while the abstract repair leg carries one unit          *)
(*     WinnerEnd -> LoserEnd.                                               *)
(*   - "stuck" (HealStuck) — the heal's payee never decides, or no repair   *)
(*     route is ever found.  Under payee-decides these COLLAPSE (the        *)
(*     repair leg simply never commits); NO value moves and sup is not      *)
(*     touched — the arc is left in exactly the pure void-branch state,     *)
(*     so "a failed heal is no worse than the void branch" is true BY       *)
(*     CONSTRUCTION and the witnesses confirm what that state holds.        *)
(*     "stuck" is ABSORBING: a heal whose payee would decide later is       *)
(*     represented by the run that stays "pending" longer and then          *)
(*     commits (the C9 not-yet/never identity, applied to the heal).       *)
(*                                                                         *)
(* ATOMIC, NOT PER-EDGE.  HealCommit lands its value atomically (the plan   *)
(* ticket's fallback).  A per-edge wave (a HealReached gate mirroring       *)
(* Recovery.WaveReached) would let the heal stall PARTWAY, leaving some     *)
(* repair legs paid and others not; that partial state is ARGUED from the   *)
(* recovery-wave transient instead of searched: mid-wave an arc member      *)
(* holds the new-lift unit on one incident internal edge and not yet on     *)
(* the other, a +-1 transient with the same one-unit floor as the           *)
(* recovery wave's (UnitRangeS's floor -1) and the same self-curable        *)
(* shape (the unpaid leg is the member's OWN edge).  Not run.               *)
(*                                                                         *)
(* LAYERED ON THE VOID BRANCH (SecessionMode = "void"): secede FIRST, then  *)
(* run the separate repair lift (the backlog's reading: "supersede ... then *)
(* run the repair route as an ordinary lift").  The mutual supersession     *)
(* (AttachSupersede) proceeds regardless of the heal; the inherited         *)
(* `heal` boolean stays FALSE forever (CompleteHeal is disabled in void     *)
(* mode and is not in HNext), so the INHERITED value layer (BalS) is the    *)
(* pure void-branch balance — checked alongside as the old-layer            *)
(* regression.  The NEW value layer (BalH) re-points the heal arm at        *)
(* healState = "committed".                                                 *)
(*                                                                         *)
(* THE CARRIER: SecessionVoid's N = 5 ring VERBATIM — ring A-B-C-D-E, flow  *)
(* A -> B -> C -> D -> E -> A (wrap {E,A}), deadbeat D the HONEST sole      *)
(* voter (may crash), innocent arc <<E, A, B, C>>, Byzantine = {},          *)
(* RecoveryEnabled = FALSE, SupOutranksDouble at its default (no fraud      *)
(* here — gap 1 owns that axis; the ranking bites on sup, which this        *)
(* module sets the same way).                                               *)
(*                                                                         *)
(* THE RACE MATRIX (quantify, do not decide) — (heal outcome) x (original   *)
(* lift's boundary outcome), every cell checked by HealMatrixPin +          *)
(* UnitRangeH + RemoteSquareH over the whole search:                        *)
(*   - committed x original voids clean -> everyone square (the repair      *)
(*     circuit closes on itself; no phantom imbalance — the no-double-      *)
(*     spend probe scratch-SecessionHealCleanOverpay).                      *)
(*   - committed x original commits late (both boundaries) -> C = -1,      *)
(*     E = +1, everyone else 0 — the SAME residue as SecessionComplete's    *)
(*     BalancePinN5C: the boundary residue is driven by the ORIGINAL        *)
(*     lift, not the heal (the heal's leg cancels against the internal      *)
(*     edges' new-lift value).  The heal's value and the late commit do     *)
(*     NOT stack: HealCommit supersedes every internal edge in the same     *)
(*     step (HealCommitSupersedes), so no edge ever carries both units.     *)
(*   - stuck x commits late -> the SAME C = -1, E = +1, unrepaired — THE    *)
(*     GAP-3 HEADLINE: a failed heal is no worse than the void branch;      *)
(*     the ends keep the boundary residue they already owed each other      *)
(*     (the backlog's "responsible to each other").                         *)
(*   - stuck x voids clean -> everyone square (nothing moved anywhere).     *)
(*   - pending x anything -> identical to stuck at the value layer (the     *)
(*     heal has moved nothing yet); the mid-flight transient stays within   *)
(*     the same bounds.                                                     *)
(*   - partial boundary (one boundary edge commits, the other pending      *)
(*     forever): not pinned cell-exact — the residue sits between the       *)
(*     deadbeat and the single settled end (the Secession.tla               *)
(*     EndsEqualOpposite note), contained and unit-bounded (UnitRangeH,     *)
(*     RemoteSquareH cover it in every heal state).                         *)
(*                                                                         *)
(* WHAT THIS CONFIRMS NEEDED (reported, NOT edited into lift-rules.md):     *)
(* the CROSS-LIFT REFERENCE vocabulary — the heal lift must NAME the        *)
(* original lift and its winner/loser to target the residue; here that      *)
(* reference is implicit in the Arc/WinnerEnd/LoserEnd constants the two    *)
(* layers share.  Whether a repair ROUTE can usually be found is the        *)
(* simulator's question (tallysim), not TLC's: here "no route" IS           *)
(* HealStuck; its likelihood is out of scope.                               *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base).  Run (stream + checkpoint, local  *)
(* -metadir — the NFS throughput trap):                                     *)
(*   ./bin/tlc -checkpoint 4 -fpmem 0.5 -metadir /var/tmp/tlc/sech \        *)
(*       -config SecessionHeal.cfg SecessionHeal.tla 2>&1 | tee /tmp/sech.log *)
(* plus a simulation leg: ./bin/tlc -simulate -depth 60 \                   *)
(*       -config SecessionHeal.cfg SecessionHeal.tla                        *)
(***************************************************************************)

EXTENDS Secession, Integers, FiniteSets, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE  \* recovery layer pinned off (no equivocator)
SecessionModeValue == "void"   \* the heal is LAYERED ON the seceded (void) arc
ArcValue == <<E, A, B, C>>

(* Pin the ring's five tally edges including the wrap {E,A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* The SecessionVoid geometry, carried over verbatim: deadbeat, internal/
   boundary split, end nodes, and the non-empty remote set (the ContainN5
   non-vacuity rule, so RemoteSquareH is not vacuous). *)
ASSUME /\ Deadbeats = {D}
       /\ InternalEdges = {{E, A}, {A, B}, {B, C}}
       /\ NonArcEdges = {{C, D}, {D, E}}
       /\ WinnerEnd = C /\ LoserEnd = E
       /\ RemoteParties = {A, B}

--------------------------------------------------------------------------------
(* The heal's own state.                                                      *)
--------------------------------------------------------------------------------

VARIABLE healState  \* "pending" | "committed" | "stuck" — the repair lift's
                    \* payee-decides outcome, god's-eye (like the value
                    \* layer): one global fact, its propagation not modelled.

varsH == <<held, decision, net, now, down, edge, recov, sup, heal, healState>>

HealStates == {"pending", "committed", "stuck"}

HealOn       == healState = "committed"
HealResolved == healState # "pending"

--------------------------------------------------------------------------------
(* Actions.                                                                   *)
--------------------------------------------------------------------------------

(* The heal's payee decides COMMIT.  Fired by an arc member holding the full
   secede set (the same licence as AttachSupersede / CompleteHeal: the
   agreement licenses the lift).  Effect = Secession.tla's committed-heal:
   every internal edge's old chit is superseded IN THE SAME STEP — the
   "superseded by lift X" co-signature is part of the repair lift's content
   (backlog § Remedy 2), which is exactly what keeps the heal's new-lift
   unit and a late old commit from ever stacking on one edge — and the new
   value turns on through healState (ContributionH's heal arm +
   HealLegContribH).  Idempotent-by-guard: fires at most once. *)
HealCommit(n) ==
    /\ n \in ArcMembers
    /\ n \notin down
    /\ healState = "pending"
    /\ AllSeceded(held[n])
    /\ healState' = "committed"
    /\ sup' = [e \in TallyEdges |-> sup[e] \/ e \in InternalEdges]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, heal>>

(* The heal FAILS: its payee never decides, or no repair route is found —
   under payee-decides the two collapse (the repair leg never commits).
   Fired by an arc member holding the full secede set (the heal must exist
   to fail; before unanimity there is no heal to be stuck).  NO value
   moves, sup is NOT touched: the arc is left in exactly the pure
   void-branch state (the mutual supersessions continue on their own via
   AttachSupersede), which is what makes "no worse than void" literal.
   Absorbing — see the header's never-decides collapse. *)
HealStuck(n) ==
    /\ n \in ArcMembers
    /\ n \notin down
    /\ healState = "pending"
    /\ AllSeceded(held[n])
    /\ healState' = "stuck"
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, sup, heal>>

(* Every inherited action, re-wrapped to pin the new variable (the
   add-a-variable trap, as Secession.tla wrapped Recovery's).  CompleteHeal
   is NOT carried into HNext: this module's HealCommit replaces it (and
   SecessionMode = "void" disables it anyway). *)
SignSecedeH(m)      == SignSecede(m)      /\ UNCHANGED healState
AttachSupersedeH(n) == AttachSupersede(n) /\ UNCHANGED healState
PromiseH(p)           == PromiseS(p)           /\ UNCHANGED healState
HonestRefuseH(p)      == HonestRefuseS(p)      /\ UNCHANGED healState
VoteH(v)              == VoteS(v)              /\ UNCHANGED healState
DeadlineVoteH(v)      == DeadlineVoteS(v)      /\ UNCHANGED healState
RefuseVoteH(v)        == RefuseVoteS(v)        /\ UNCHANGED healState
ByzEquivocateH(b)     == ByzEquivocateS(b)     /\ UNCHANGED healState
ByzVoteEquivocateH(b) == ByzVoteEquivocateS(b) /\ UNCHANGED healState
PushH(n)              == PushS(n)              /\ UNCHANGED healState
FinalizeH(n)          == FinalizeS(n)          /\ UNCHANGED healState
RefinalizeH(n)        == RefinalizeS(n)        /\ UNCHANGED healState
RefinalizeVoidH(n)    == RefinalizeVoidS(n)    /\ UNCHANGED healState
CrashH(n)             == CrashS(n)             /\ UNCHANGED healState
AttachRecoveryH(n)    == AttachRecoveryS(n)    /\ UNCHANGED healState
DeliverH              == DeliverS              /\ UNCHANGED healState
DropH                 == DropS                 /\ UNCHANGED healState
TickH                 == TickS                 /\ UNCHANGED healState

HInit ==
    /\ SInit
    /\ healState = "pending"

HNext ==
    \/ \E p \in Participants : PromiseH(p) \/ HonestRefuseH(p)
    \/ \E v \in Voters : VoteH(v) \/ DeadlineVoteH(v) \/ RefuseVoteH(v)
    \/ \E b \in Byzantine : ByzEquivocateH(b) \/ ByzVoteEquivocateH(b)
    \/ \E m \in ArcMembers : SignSecedeH(m)
    \/ \E n \in Nodes :
           PushH(n) \/ FinalizeH(n) \/ RefinalizeH(n) \/ RefinalizeVoidH(n)
           \/ CrashH(n) \/ AttachRecoveryH(n)
           \/ AttachSupersedeH(n) \/ HealCommit(n) \/ HealStuck(n)
    \/ DeliverH
    \/ DropH
    \/ TickH

HSpec == HInit /\ [][HNext]_varsH

--------------------------------------------------------------------------------
(* The value layer, re-pointed: Secession.tla's heal boolean becomes          *)
(* healState = "committed".  The inherited BalS still reads `heal` (pinned   *)
(* FALSE here), so BalS is the pure void-branch balance — kept beside BalH   *)
(* as the old-layer regression.                                               *)
--------------------------------------------------------------------------------

(* ContributionS with the heal arm re-pointed at HealOn. *)
ContributionH(n, e) ==
    (IF OldEdgeValue(e)
     THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
     ELSE 0)
  + (IF HealOn /\ e \in InternalEdges
     THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
     ELSE 0)

RECURSIVE SumContribH(_, _)
SumContribH(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionH(n, e) + SumContribH(n, S \ {e})

(* The abstract repair-route leg: one unit WinnerEnd -> LoserEnd once the
   heal commits (the repair route need not touch this circuit). *)
HealLegContribH(n) ==
    IF HealOn THEN (IF n = WinnerEnd THEN -1
                    ELSE IF n = LoserEnd THEN 1 ELSE 0)
    ELSE 0

BalH(n) == SumContribH(n, { e \in TallyEdges : n \in e }) + HealLegContribH(n)

--------------------------------------------------------------------------------
(* Invariants.                                                                *)
--------------------------------------------------------------------------------

TypeInvariantH ==
    /\ TypeInvariantS
    /\ healState \in HealStates

(* The heal exists only over a unanimous secession: no resolved heal
   (committed OR stuck) unless every arc member's secede signature exists —
   SecessionNeedsUnanimity extended to the heal's own outcome. *)
HealNeedsUnanimity == HealResolved => AllSeceded(AllHeld)

(* The no-stacking guarantee by construction: a committed heal implies every
   internal edge is superseded (HealCommit sets sup in the same step), so no
   internal edge ever carries the old chit's unit and the new lift's unit at
   once — the double-count hazard the ticket hunts is structurally closed,
   and UnitRangeH verifies the consequence over the whole search. *)
HealCommitSupersedes == HealOn => SecessionDone

(* ---- The 13.633 holding set, restated on the heal-aware balance BalH ---- *)

(* The arc interior is square once the secession has landed, in EVERY heal
   state (committed: the new lift's +1/-1 cancel; stuck/pending: nothing
   moved). *)
InteriorSquareH ==
    SecessionDone => \A n \in ArcInterior : BalH(n) = 0

(* If the original lift later commits both boundary edges, exactly the two
   end nodes hold the equal-and-opposite one-unit residue — whatever the
   heal did: the residue is driven by the original lift, not the heal. *)
EndsEqualOppositeH ==
    (SecessionDone /\ BoundaryCommitted) =>
        (BalH(WinnerEnd) = -1 /\ BalH(LoserEnd) = 1)

(* While the original never commits outside the arc, a landed secession
   leaves the whole arc square in every heal state — in particular a
   COMMITTED heal over a CLEAN original creates no phantom imbalance (the
   no-double-spend face of the matrix). *)
SecededArcSquareH ==
    (SecessionDone /\ NoOldCommitOutside) =>
        \A n \in ArcMembers : BalH(n) = 0

(* Containment (design.md principle 5), heal-aware: no remote party is ever
   off square once the secession has landed, whatever the heal does. *)
RemoteSquareH ==
    SecessionDone => \A n \in RemoteParties : BalH(n) = 0

(* Everyone within one unit of square in EVERY reachable state — including
   the heal-pending transient and every race cell.  Any state where an
   honest party is short by MORE than one unit (the stacking hazard) would
   fail here. *)
UnitRangeH == \A n \in Nodes : BalH(n) \in -1..1

(* The mid-secession shortfall still sits at the short party's own
   unsuperseded edge (self-curable), heal-aware. *)
ShortSitsAtOwnEdgeH ==
    \A n \in RemoteParties :
        BalH(n) >= 0 \/ \E e \in InternalEdges : n \in e /\ ~sup[e]

(* ---- The race matrix, cell-exact on this carrier ----
   (heal outcome) x (original boundary outcome), balances pinned per cell.
   The committed rows condition on HealOn alone: HealCommitSupersedes makes
   SecessionDone implicit.  The partial-boundary column is not pinned
   cell-exact (the residue sits between the deadbeat and the single settled
   end); UnitRangeH + RemoteSquareH cover it in every heal state. *)
HealMatrixPin ==
    (* committed x late commit: the SecessionComplete residue, heal-driven
       interior, original-driven boundary *)
    /\ (HealOn /\ BoundaryCommitted) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = -1
            /\ BalH(D) = 0 /\ BalH(E) = 1)
    (* committed x clean: everyone square — no phantom imbalance *)
    /\ (HealOn /\ NoOldCommitOutside) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = 0
            /\ BalH(D) = 0 /\ BalH(E) = 0)
    (* stuck x late commit — THE HEADLINE: same +-1, unrepaired, no worse *)
    /\ (healState = "stuck" /\ SecessionDone /\ BoundaryCommitted) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = -1
            /\ BalH(D) = 0 /\ BalH(E) = 1)
    (* stuck x clean: nothing moved anywhere *)
    /\ (healState = "stuck" /\ SecessionDone /\ NoOldCommitOutside) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = 0
            /\ BalH(D) = 0 /\ BalH(E) = 0)
    (* pending (transient) x late commit: the void-branch residue *)
    /\ (healState = "pending" /\ SecessionDone /\ BoundaryCommitted) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = -1
            /\ BalH(D) = 0 /\ BalH(E) = 1)
    (* pending x clean *)
    /\ (healState = "pending" /\ SecessionDone /\ NoOldCommitOutside) =>
           (BalH(A) = 0 /\ BalH(B) = 0 /\ BalH(C) = 0
            /\ BalH(D) = 0 /\ BalH(E) = 0)

--------------------------------------------------------------------------------
(* Action properties.                                                         *)
--------------------------------------------------------------------------------

(* The heal's outcome is FINAL once resolved: a commit is a lift commit, and
   "stuck" is absorbing by the never-decides collapse (header). *)
HealOutcomeStable ==
    [][HealResolved => healState' = healState]_varsH

--------------------------------------------------------------------------------
(* Vacuity / reachability probes (deliberately FALSE "invariants", checked    *)
(* from scratch .cfgs; each VIOLATION is a witness).                          *)
--------------------------------------------------------------------------------

(* The heal really fails after the arc seceded (stuck x secession landed). *)
ProbeNoHealStuckDone == ~(healState = "stuck" /\ SecessionDone)

(* The worst race: failed heal, original commits late, both boundaries
   settle — the state whose balances the headline pin (stuck row of
   HealMatrixPin) speaks about. *)
ProbeNoHealStuckLateSettle ==
    ~(healState = "stuck" /\ SecessionDone /\ BoundaryCommitted)

(* The no-double-spend probe: a committed heal over a CLEAN original is
   reachable (and the main run's HealMatrixPin / SecededArcSquareH confirm
   that state is square — no phantom imbalance). *)
ProbeNoHealCleanCommit == ~(HealOn /\ NoOldCommitOutside)

(* Committed heal x late original commit is reachable (the committed row's
   non-vacuity). *)
ProbeNoHealLateSettle == ~(HealOn /\ BoundaryCommitted)

(* The heal-pending transient really meets the late commit (the pending row's
   non-vacuity — where a real system spends its time). *)
ProbeNoHealPendingLateSettle ==
    ~(healState = "pending" /\ SecessionDone /\ BoundaryCommitted)

================================================================================
