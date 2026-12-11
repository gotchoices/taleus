------------------------------- MODULE Secession -------------------------------
(***************************************************************************)
(* MODEL D (lift-rules.md Appendix A10, "Secession of an innocent arc"; the *)
(* fuller prose is tickets/backlog/feat-lift-timeout-release.md § Remedy 2): *)
(* a lift is STUCK (a deadbeat will not or cannot finish it), and a         *)
(* CONTIGUOUS ARC of innocent (reachable, willing) parties — including its  *)
(* two end nodes — unanimously agrees to SECEDE: to leave the stuck lift.   *)
(* Having seceded, the arc either                                           *)
(*   - VOIDS its internal edges by MUTUAL SUPERSESSION (each internal       *)
(*     edge's two partners, both innocents, co-sign "the old chit is        *)
(*     superseded"; the internal edges move no value), or                   *)
(*   - COMPLETES via a healing linear lift from the arc's WINNER to its     *)
(*     LOSER (a separate lift; A10 flags this needs a CROSS-LIFT REFERENCE  *)
(*     the vocabulary lacks — modelled ABSTRACTLY here, see HealLeg).       *)
(* A10's rank rule: if all(secede(arc), arc) and internal(e, arc) then the  *)
(* edge's value is NONE.  The claim under test: secession generalises the   *)
(* two-partner timeout from a pair to a contiguous group; the agreement     *)
(* binds only the arc; if the original lift later commits, exactly the      *)
(* arc's two end nodes hold equal-and-opposite one-sided imbalances, owed   *)
(* between them, and nobody else is affected (containment, design.md        *)
(* principle 5).                                                            *)
(*                                                                         *)
(* SUBSTRATE.  EXTENDS Recovery for the VALUE LAYER (Giver/Receiver/RIdx,   *)
(* the Contribution/Bal arithmetic shape, Intended) and the commit-wins     *)
(* base (RefusalRule = "commitwins" in every config: a withheld commit can  *)
(* surface late and Refinalize re-locks — exactly the "deadbeats later      *)
(* commit" leg).  RecoveryEnabled = FALSE in every config: no equivocator   *)
(* exists on these carriers, recov is pinned all-FALSE (ProbeNoRecovery is  *)
(* checked as a HOLDS invariant — the pinned regression), and the recovery  *)
(* wave is not the subject.  ContributionS still reads ~recov[e] so a       *)
(* reversed-and-superseded edge could only ever count NONE ONCE (the        *)
(* scratch-LocalMix*RevOnReleased "read none once" shape) — argued, not     *)
(* run: arming both layers at once needs an equivocating deadbeat carrier   *)
(* this study does not build.                                               *)
(*                                                                         *)
(* THE DEADBEAT.  A deadbeat is a party that MAY act arbitrarily late or    *)
(* never — in TLA+ that is just an honest node with no fairness: a node     *)
(* that has not yet voted is indistinguishable from one that never will     *)
(* (the C9 withhold/outage identity, again).  The carriers make one route   *)
(* member D the SOLE VOTER (CommitNeed = VoidNeed = 1): D silent past the   *)
(* deadline = the stuck lift ("a majority of voters never votes", majority  *)
(* = 1); D's late C = the original lift commits after secession; D's        *)
(* deadline NC = the protocol-produced void ("everything is already         *)
(* clean").  Crashed = {D} makes the permanent outage reachable too.  All   *)
(* three legs live in one state graph.                                      *)
(*                                                                         *)
(* FACT ENCODING.  secede(arc) is rendered as one signed fact PER ARC       *)
(* MEMBER: [signer |-> m, face |-> "SE"], living inside Settlement's held   *)
(* sets and message bag (the ClosedStep "CL" pattern — vote/promise         *)
(* counters filter by face and never see it; Push/Deliver carry it).        *)
(* all(secede(arc), arc) = AllSeceded(H): H holds every arc member's "SE".  *)
(* One arc per configuration (the Arc constant), so the fact needs no arc   *)
(* argument.  A10's NEW terms are rendered as: arc(a, b) = the Arc          *)
(* constant (a contiguous route segment, pinned by the ASSUMEs below);      *)
(* internal(e, arc) = InternalEdges (both endpoints arc members — for a     *)
(* contiguous proper arc exactly the arc's consecutive edges).              *)
(*                                                                         *)
(* THE MUTUAL SUPERSESSION (void branch).  sup[e] is a monotone per-tally   *)
(* flag: "the old chit on e is superseded".  The two-signer licence is      *)
(* rendered as: either honest endpoint may write the shared record ONCE     *)
(* ITS OWN HELD SET CARRIES THE FULL SECEDE SET — which contains BOTH       *)
(* partners' own secede signatures, so both partners have signed the        *)
(* agreement that licenses the write (AttachRecovery's "the proof licenses  *)
(* it; either endpoint attaches" precedent).  This is DISTINCT from the     *)
(* Local timeout release, which is receiver-only (one-sided): there the     *)
(* giver never signed, here both did — which is why a seceded edge's        *)
(* "value none" should be FINAL (SupStable) where a one-sided release is    *)
(* re-assertable.  AttachSupersede reads NO edge status: a late commit on   *)
(* a seceded internal edge is disregarded (contribution stays none), and a  *)
(* supersession may land on an already-committed internal edge (both        *)
(* orders reachable; ProbeNoSupOnCommitted witnesses the state).            *)
(*                                                                         *)
(* THE COMPLETE BRANCH (abstract).  A real healing lift is a SECOND lift    *)
(* that names the one it heals — the cross-lift reference A10 marks NEW     *)
(* and the rule-set language lacks.  This study does NOT build a two-lift   *)
(* model; CompleteHeal models the healing lift's committed EFFECT in one    *)
(* atomic step, fired by any arc member holding the full secede set:        *)
(*   - every internal edge's old chit is superseded (sup := TRUE), and      *)
(*   - value moves as the repair lift intends: each internal edge carries   *)
(*     one unit giver -> receiver UNDER THE NEW LIFT, and the abstract      *)
(*     repair-route leg (HealLeg) carries one unit WinnerEnd -> LoserEnd.   *)
(* What the abstraction hides — the repair lift itself stalling, splitting, *)
(* or finding no route — is reported as a gap, not checked.                 *)
(*                                                                         *)
(* GEOMETRY.  Arc is a contiguous route segment IN ROUTE ORDER (value       *)
(* flows Arc[1] -> ... -> Arc[Len]).  Arc[1]'s receive edge and             *)
(* Arc[Len]'s give edge are the two BOUNDARY edges (a deadbeat on the far   *)
(* end of each).  If the internal edges carried value alone, Arc[Len]       *)
(* would be ahead (received internally, gave nothing) and Arc[1] short —    *)
(* so WinnerEnd = Arc[Len(Arc)], LoserEnd = Arc[1] (the backlog prose's     *)
(* winner/loser).  If the original lift LATER COMMITS the boundary edges,   *)
(* the ends swap roles: WinnerEnd gave to its deadbeat (-1), LoserEnd       *)
(* received from its deadbeat (+1) — EndsEqualOpposite pins exactly that,   *)
(* in BOTH branches (the healing lift's +1/-1 cancels against the           *)
(* internal edges' new-lift value, leaving the same boundary residue).      *)
(*                                                                         *)
(* THE STUCK GUARD.  secede's licence "expects: the lift is stuck past my   *)
(* limit" is rendered per-signer: now >= Expire (the agreed deadline has    *)
(* passed) and the signer's OWN view still classifies the lift pending.  A  *)
(* member whose view already classifies commit (the proof reached it        *)
(* first) can no longer secede — a late-commit race can STRAND a partial    *)
(* secession (ProbeNoCommitStrand witnesses it), and a partial secede set   *)
(* licenses nothing (SecessionNeedsUnanimity).                              *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier (commit-wins base — README).  No         *)
(* fairness and no liveness properties: secession is optional, and the      *)
(* 13.46 liveness wall stands.  Scope: CYCLE routes only (ASSUME IsCycle):  *)
(* Intended = 0 for everyone, so "square" is absolute; the linear-route     *)
(* variant is argued in the findings, not run.                              *)
(*                                                                         *)
(* THE RANKING SWITCH (13.66; A10's open finality-vs-proof question — the  *)
(* twin of Model C's ClosureOutranksDouble, ClosedStep.tla).  Does an      *)
(* agreed supersession outrank a later DOUBLE-SIGNATURE (fraud) proof — a  *)
(* voter that signed both C and NC — or stay below it?  SupOutranksDouble  *)
(* is a DEFAULT DEFINITION (TRUE), overridable per config (the Recovery    *)
(* Nominator pattern), so every config that does not mention it keeps      *)
(* today's rule: with the default, SupActive(e) = sup[e] and OldEdgeValue  *)
(* is byte-identical to the pre-13.66 formula.  Under proof-wins (FALSE),  *)
(* once a double signature exists anywhere (HasDoubleSig(AllHeld)), sup    *)
(* stops zeroing the old chit: a late commit on a superseded edge          *)
(* RE-ASSERTS its value — the fraud proof re-opens the agreement, the      *)
(* ClosedFinalProofWins analogue.  The switch moves only the derived       *)
(* VALUE layer: sup itself stays monotone (SupStable) and which edges get  *)
(* superseded never changes.  Measured on the SecessionDouble carriers;    *)
(* reported, not decided.                                                  *)
(***************************************************************************)

EXTENDS Recovery, Integers, Sequences, FiniteSets, TLC

CONSTANTS
    Arc,            \* the seceding arc: a SEQUENCE of route members, in
                    \* route order, contiguous, both end nodes included
                    \* (A10's arc(a, b)).  TLC configs cannot express
                    \* tuples, so each companion module defines ArcValue.
    SecessionMode   \* "void"     — the mutual-supersession branch
                    \* "complete" — the abstract healing-lift branch

ASSUME SecessionMode \in {"void", "complete"}

(* This study models secession on a ring (see the header's scope note). *)
ASSUME IsCycle

ArcMembers == Range(Arc)
Deadbeats  == Participants \ ArcMembers

(* Arc well-formedness: at least a pair, distinct members, participants
   only, CONTIGUOUS along the route in route order, and PROPER (at least
   one deadbeat exists — an arc equal to the whole ring would have no
   boundary and nothing to secede from). *)
ASSUME /\ Len(Arc) >= 2
       /\ \A i, j \in DOMAIN Arc : i # j => Arc[i] # Arc[j]
       /\ ArcMembers \subseteq Participants
       /\ \A i \in 1..(Len(Arc) - 1) :
              Arc[i + 1] = RouteSeq[NextIndexIn(Pos(Arc[i]), RouteSeq)]
       /\ Len(Arc) < Len(RouteSeq)

(* Innocents are honest by definition (reachable and willing); a byzantine
   "innocent" would be a different study. *)
ASSUME ArcMembers \cap Byzantine = {}

(* internal(e, arc) — A10's second NEW term: an edge both of whose
   endpoints are inside the arc.  For a contiguous proper arc these are
   exactly the arc's Len(Arc) - 1 consecutive edges; the two boundary
   edges each have a deadbeat endpoint and are excluded. *)
InternalEdges == { e \in TallyEdges : e \subseteq ArcMembers }

(* Everything the arc CANNOT speak for: the two boundary edges plus the
   deadbeat arc's own edges.  These keep their pending chits — the
   secession layer never writes sup on them (SupOnlyInternal) and never
   touches edge[] at all. *)
NonArcEdges == TallyEdges \ InternalEdges

(* The arc's two end nodes (see the header's geometry note). *)
LoserEnd  == Arc[1]
WinnerEnd == Arc[Len(Arc)]

ArcInterior == ArcMembers \ {WinnerEnd, LoserEnd}

(* The parties REMOTE from every deadbeat: not a deadbeat, not a
   deadbeat's direct tally partner.  The containment principle says harm
   may never reach them.  VACUITY TRAP (the ContainN5 rule): on small
   rings this set is empty and RemoteSquare passes vacuously — each
   companion module pins its expected non-empty value with an ASSUME. *)
RemoteParties ==
    { n \in Participants \ Deadbeats :
        \A d \in Deadbeats : {n, d} \notin TallyEdges }

--------------------------------------------------------------------------------
(* The secede fact.                                                          *)
--------------------------------------------------------------------------------

SecedeFace == "SE"

SecedeSig(m) == Sig(m, SecedeFace)

SecededBy(m, H) == SecedeSig(m) \in H

(* The union of every held set — covers every secede fact ever created (a
   fact lands in its signer's held set the moment it is signed; in-flight
   copies are duplicates).  The SeqSign/ClosedStep AllHeld. *)
AllHeld == UNION { held[n] : n \in Nodes }

(* all(secede(arc), arc), as seen in H. *)
AllSeceded(H) == \A m \in ArcMembers : SecededBy(m, H)

--------------------------------------------------------------------------------
(* New state: the supersession layer and the abstract healing lift.          *)
--------------------------------------------------------------------------------

VARIABLES
    sup,    \* [TallyEdges -> BOOLEAN], MONOTONE (FALSE -> TRUE only):
            \* whether the old chit on that tally is superseded by the
            \* arc's mutual agreement.  Written only on InternalEdges.
    heal    \* BOOLEAN, monotone: the abstract healing lift has committed
            \* (complete branch only).  While TRUE, every internal edge
            \* carries its giver->receiver unit UNDER THE NEW LIFT and
            \* HealLeg carries one unit WinnerEnd -> LoserEnd.

varsS == <<held, decision, net, now, down, edge, recov, sup, heal>>

--------------------------------------------------------------------------------
(* Actions.                                                                  *)
--------------------------------------------------------------------------------

(* An (honest, by the ASSUME) arc member signs secede — the licence
   "expects: the lift is stuck past my limit": the agreed deadline has
   passed and ITS OWN view still classifies the lift pending.  Signs at
   most once.  Mutates held only; Push propagates (like Promise). *)
SignSecede(m) ==
    /\ m \in ArcMembers
    /\ m \notin down
    /\ ~SecededBy(m, held[m])
    /\ now >= Expire
    /\ Classify(held[m]) = "pending"
    /\ held' = [held EXCEPT ![m] = @ \cup {SecedeSig(m)}]
    /\ UNCHANGED <<decision, net, now, down, edge, recov, sup, heal>>

(* VOID BRANCH: the mutual supersession.  Either endpoint of an internal
   edge writes the shared record once its own held set carries the FULL
   secede set (which contains both partners' signatures — the two-signer
   licence; see the header).  Reads no edge status: a late commit on the
   edge is disregarded either way.  Idempotent via ~sup[e]. *)
AttachSupersede(n) ==
    /\ SecessionMode = "void"
    /\ n \in Honest
    /\ n \notin down
    /\ AllSeceded(held[n])
    /\ \E e \in InternalEdges :
         /\ n \in e
         /\ ~sup[e]
         /\ sup' = [sup EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, heal>>

(* COMPLETE BRANCH: the abstract healing lift commits — one atomic step
   standing in for a whole second lift (the cross-lift gap; see the
   header).  Supersedes every internal edge and turns on the new-lift
   value (ContributionS's heal arm + HealLegContrib). *)
CompleteHeal(n) ==
    /\ SecessionMode = "complete"
    /\ n \in ArcMembers
    /\ n \notin down
    /\ ~heal
    /\ AllSeceded(held[n])
    /\ heal' = TRUE
    /\ sup' = [e \in TallyEdges |-> sup[e] \/ e \in InternalEdges]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov>>

(* Every inherited (Recovery-wrapped) action, re-wrapped to pin the two
   new variables (the add-a-variable trap, as in Recovery.tla). *)
PromiseS(p)           == PromiseR(p)           /\ UNCHANGED <<sup, heal>>
HonestRefuseS(p)      == HonestRefuseR(p)      /\ UNCHANGED <<sup, heal>>
VoteS(v)              == VoteR(v)              /\ UNCHANGED <<sup, heal>>
DeadlineVoteS(v)      == DeadlineVoteR(v)      /\ UNCHANGED <<sup, heal>>
RefuseVoteS(v)        == RefuseVoteR(v)        /\ UNCHANGED <<sup, heal>>
ByzEquivocateS(b)     == ByzEquivocateR(b)     /\ UNCHANGED <<sup, heal>>
ByzVoteEquivocateS(b) == ByzVoteEquivocateR(b) /\ UNCHANGED <<sup, heal>>
PushS(n)              == PushR(n)              /\ UNCHANGED <<sup, heal>>
FinalizeS(n)          == FinalizeR(n)          /\ UNCHANGED <<sup, heal>>
RefinalizeS(n)        == RefinalizeR(n)        /\ UNCHANGED <<sup, heal>>
RefinalizeVoidS(n)    == RefinalizeVoidR(n)    /\ UNCHANGED <<sup, heal>>
CrashS(n)             == CrashR(n)             /\ UNCHANGED <<sup, heal>>
AttachRecoveryS(n)    == AttachRecovery(n)     /\ UNCHANGED <<sup, heal>>
DeliverS              == DeliverR              /\ UNCHANGED <<sup, heal>>
DropS                 == DropR                 /\ UNCHANGED <<sup, heal>>
TickS                 == TickR                 /\ UNCHANGED <<sup, heal>>

SInit ==
    /\ RInit
    /\ sup = [e \in TallyEdges |-> FALSE]
    /\ heal = FALSE

SNext ==
    \/ \E p \in Participants : PromiseS(p) \/ HonestRefuseS(p)
    \/ \E v \in Voters : VoteS(v) \/ DeadlineVoteS(v) \/ RefuseVoteS(v)
    \/ \E b \in Byzantine : ByzEquivocateS(b) \/ ByzVoteEquivocateS(b)
    \/ \E m \in ArcMembers : SignSecede(m)
    \/ \E n \in Nodes :
           PushS(n) \/ FinalizeS(n) \/ RefinalizeS(n) \/ RefinalizeVoidS(n)
           \/ CrashS(n) \/ AttachRecoveryS(n)
           \/ AttachSupersede(n) \/ CompleteHeal(n)
    \/ DeliverS
    \/ DropS
    \/ TickS

SSpec == SInit /\ [][SNext]_varsS

--------------------------------------------------------------------------------
(* The value layer under secession.                                          *)
--------------------------------------------------------------------------------

(* THE RANKING SWITCH (13.66; see the header).  A default DEFINITION, not
   a CONSTANT — the Recovery.tla Nominator pattern — so a config overrides
   it with CONSTANT SupOutranksDouble <- ... and every config that does
   not keeps today's rule: an agreed supersession is final, full stop. *)
SupOutranksDouble == TRUE

ASSUME SupOutranksDouble \in BOOLEAN

(* The attributable double-signature (fraud) proof face: some voter signed
   both C and NC (Settlement's Equiv — ClosedStep's HasDoubleSig twin). *)
HasDoubleSig(H) == Equiv(H) # {}

(* Whether e's supersession currently ZEROES the old chit.  Sup-wins
   (default): always, once attached.  Proof-wins: only while no double-
   signature proof exists anywhere — the fraud proof re-opens every
   seceded edge's value at once.  HasDoubleSig(AllHeld) is monotone (faces
   are never removed), so under proof-wins SupActive goes TRUE -> FALSE at
   most once and a re-opened value stays re-opened; the sup FLAG itself
   stays monotone (SupStable) under both rankings.
   NOTE: the value layer is a god's-eye computation (BalS, like
   Recovery.Bal), so the proof is read from AllHeld — global existence —
   not from a per-node held set the way Model C's FlipAllowed reads it; a
   per-node-view variant (each holder re-reads only the edges whose proof
   has reached it) is untested. *)
SupActive(e) == sup[e] /\ (SupOutranksDouble \/ ~HasDoubleSig(AllHeld))

(* The OLD lift's chit still carries value on e: good (commit), not
   reversed, not superseded-and-active.  ONE formula, so a chit that is
   both reversed and superseded counts none ONCE (read-none-once by
   construction).  With the default SupOutranksDouble = TRUE, SupActive(e)
   = sup[e] and this is exactly the pre-13.66
   edge[e] = "commit" /\ ~recov[e] /\ ~sup[e]. *)
OldEdgeValue(e) == edge[e] = "commit" /\ ~recov[e] /\ ~SupActive(e)

(* The net value n takes from tally e: the old chit's unit while it
   stands, PLUS — complete branch, once the healing lift has committed —
   the NEW lift's unit on each internal edge (same giver -> receiver
   direction: the repair circuit re-runs the arc's internal legs). *)
ContributionS(n, e) ==
    (IF OldEdgeValue(e)
     THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
     ELSE 0)
  + (IF heal /\ e \in InternalEdges
     THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
     ELSE 0)

RECURSIVE SumContribS(_, _)
SumContribS(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionS(n, e) + SumContribS(n, S \ {e})

(* The abstract repair-route leg: one unit WinnerEnd -> LoserEnd, standing
   in for the whole healing route (which need not touch this circuit). *)
HealLegContrib(n) ==
    IF heal THEN (IF n = WinnerEnd THEN -1
                  ELSE IF n = LoserEnd THEN 1 ELSE 0)
    ELSE 0

BalS(n) == SumContribS(n, { e \in TallyEdges : n \in e }) + HealLegContrib(n)

--------------------------------------------------------------------------------
(* Quiescence predicates the conditional invariants hang on.                 *)
--------------------------------------------------------------------------------

(* The secession has fully landed: every internal edge superseded (void
   branch: every mutual supersession attached; complete branch: set
   atomically by CompleteHeal). *)
SecessionDone == \A e \in InternalEdges : sup[e]

(* The "deadbeats later commit" leg has fully settled: every edge the arc
   could NOT speak for carries the old lift's commit. *)
BoundaryCommitted == \A e \in NonArcEdges : edge[e] = "commit"

(* The old lift never committed outside the arc (still pending, or voided
   by the deadbeat's own NC). *)
NoOldCommitOutside == \A e \in NonArcEdges : edge[e] # "commit"

--------------------------------------------------------------------------------
(* Invariants.                                                               *)
--------------------------------------------------------------------------------

SecedeSigs == [signer: ArcMembers, face: {SecedeFace}]

TypeInvariantS ==
    /\ held \in [Nodes -> SUBSET (Signature \cup SecedeSigs)]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) :
           msg.to \in Nodes /\ msg.sigs \subseteq (Signature \cup SecedeSigs)
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed
    /\ edge \in [TallyEdges -> {"pending", "commit", "void"}]
    /\ recov \in [TallyEdges -> BOOLEAN]
    /\ sup \in [TallyEdges -> BOOLEAN]
    /\ heal \in BOOLEAN

(* A10's rank rule touches ONLY internal edges: the supersession never
   lands on a boundary or deadbeat edge — those keep their pending chits
   and can still settle if the deadbeats act (ProbeNoLateSettle's witness
   shows they really do). *)
SupOnlyInternal == \A e \in TallyEdges : sup[e] => e \in InternalEdges

(* Partial agreement does nothing: no supersession and no healing lift
   exists unless EVERY arc member's secede signature exists.  (The attach/
   heal guards require the full set in the actor's view; signatures are
   unforgeable, so the facts exist globally.) *)
SecessionNeedsUnanimity ==
    ((\E e \in TallyEdges : sup[e]) \/ heal) => AllSeceded(AllHeld)

(* THE HEADLINE, part 1 — the arc interior is SQUARE once the secession
   has landed, whatever the old lift later does: its members' edges are
   all internal (superseded; and under heal the new lift's +1/-1 cancel). *)
InteriorSquare ==
    SecessionDone => \A n \in ArcInterior : BalS(n) = 0

(* THE HEADLINE, part 2 — if the original lift LATER COMMITS, exactly the
   arc's two end nodes hold a one-sided imbalance, EQUAL AND OPPOSITE,
   owed between them: the winner and loser swap roles on the boundary
   (WinnerEnd gave to its deadbeat and is short one unit; LoserEnd
   received from its deadbeat and is ahead one unit).  Identical in both
   branches — the healing lift's leg cancels against the internal edges'
   new-lift value, leaving the same boundary residue.
   NOTE: the antecedent needs BOTH boundary edges committed, not one.  A
   deadbeat that votes C, pushes the proof to ONE partner, then crashes
   (no fairness here) leaves a reachable PARTIAL boundary: that one edge
   commits, the other stays pending forever.  The one-unit residue then
   sits between the DEADBEAT and that single end node (e.g. D=-1, E=+1,
   C=0 on the N5 carrier) rather than between the two ends — still
   contained (deadbeat + its direct partner) and unit-bounded (UnitRangeS,
   RemoteSquare hold), which is why this invariant is correctly scoped to
   the full-settle case and not asserted mid-boundary. *)
EndsEqualOpposite ==
    (SecessionDone /\ BoundaryCommitted) =>
        (BalS(WinnerEnd) = -1 /\ BalS(LoserEnd) = 1)

(* THE HEADLINE, part 3 — while the old lift does NOT commit outside the
   arc, a landed secession leaves the WHOLE arc square: the void branch
   moves no value at all; the complete branch squares everyone (interior
   passes value through, the ends settle over the healing leg). *)
SecededArcSquare ==
    (SecessionDone /\ NoOldCommitOutside) =>
        \A n \in ArcMembers : BalS(n) = 0

(* CONTAINMENT (design.md principle 5): once the secession has landed, no
   REMOTE party — not a deadbeat, not a deadbeat's direct partner — is
   anything but square, whatever the deadbeats later do.  Non-vacuous
   only where RemoteParties # {} (each companion module pins it). *)
RemoteSquare ==
    SecessionDone => \A n \in RemoteParties : BalS(n) = 0

(* Everyone is within one unit of square in EVERY reachable state — the
   UnitRangeA shape.  The mid-secession transient (an arc member whose
   receive edge is already superseded while its give edge still carries
   the old commit) bottoms out at -1, the same one-unit floor as the
   recovery wave's mid-wave transient. *)
UnitRangeS == \A n \in Nodes : BalS(n) \in -1..1

(* The mid-secession shortfall always sits at the short party's OWN
   unsuperseded edge: a remote party below square has an incident
   internal edge whose supersession it may itself attach (once the
   evidence reaches it) — the harm is self-curable, never stranded at a
   third party. *)
ShortSitsAtOwnEdge ==
    \A n \in RemoteParties :
        BalS(n) >= 0 \/ \E e \in InternalEdges : n \in e /\ ~sup[e]

--------------------------------------------------------------------------------
(* Action properties.                                                        *)
--------------------------------------------------------------------------------

(* The mutual supersession is FINAL: two-signed, never undone.  With
   OldEdgeValue reading ~sup[e], this is what makes a seceded edge's
   "value none" permanent — the contrast with the one-sided (receiver-
   only) timeout release, which the leading mix lets a commit proof
   re-assert. *)
SupStable  == [][\A e \in TallyEdges : sup[e] => sup'[e]]_varsS

(* The healing lift's commit is final too (it is a lift commit). *)
HealStable == [][heal => heal']_varsS

(* The supersession's VALUE effect is stable: a seceded edge that reads
   value-none keeps reading none (ClosedStep's ClosedStable, restated at
   the value layer).  Expected to HOLD under sup-wins — sup and SupActive
   are then the same monotone flag — and to be VIOLATED under proof-wins:
   the double-signature proof re-opens a superseded committed edge, the
   exact witness the ranking switch exists to surface (reported as the
   measured behaviour, not a bug). *)
SecessionValueStable ==
    [][\A e \in InternalEdges :
          (sup[e] /\ ~OldEdgeValue(e)) => ~(OldEdgeValue(e)')]_varsS

--------------------------------------------------------------------------------
(* Vacuity / reachability probes (deliberately FALSE "invariants", checked  *)
(* from scratch .cfgs; each VIOLATION is a witness).  ProbeNoRecovery       *)
(* (inherited) is instead checked as a HOLDS invariant here: with           *)
(* RecoveryEnabled = FALSE no recovery chit may ever appear.                *)
--------------------------------------------------------------------------------

(* The secession really lands (every internal edge superseded). *)
ProbeNoSecessionDone == ~SecessionDone

(* The key leg really happens: the deadbeat commits late and the boundary
   settles AFTER the secession has landed — the exact antecedent
   EndsEqualOpposite conditions on. *)
ProbeNoLateSettle == ~(SecessionDone /\ BoundaryCommitted)

(* Partial agreement is really reachable (some member signed, another did
   not) — the state SecessionNeedsUnanimity guards against. *)
ProbeNoPartialSecede ==
    ~(\E m1, m2 \in ArcMembers :
        SecededBy(m1, AllHeld) /\ ~SecededBy(m2, AllHeld))

(* The late-commit race STRANDS a partial secession: one member seceded
   while another's view already classifies commit — it can never sign, so
   the arc stays in the original lift (which then settles normally). *)
ProbeNoCommitStrand ==
    ~(\E m1, m2 \in ArcMembers :
        /\ SecededBy(m1, AllHeld)
        /\ ~SecededBy(m2, AllHeld)
        /\ Classify(held[m2]) = "commit")

(* A superseded internal edge really meets the old lift's commit (either
   order) — the "disregard a late commit" state; its value is none by
   OldEdgeValue, and UnitRangeS/InteriorSquare hold through it. *)
ProbeNoSupOnCommitted ==
    ~(\E e \in InternalEdges : sup[e] /\ edge[e] = "commit")

(* The clean leg: the deadbeat voids instead (deadline NC), every tally
   voids — secession was never needed, and a signed secede fact coexists
   with the all-void rest. *)
ProbeNoCleanVoid ==
    ~(/\ \E m \in ArcMembers : SecededBy(m, AllHeld)
      /\ \A e \in TallyEdges : edge[e] = "void")

(* Complete branch: the healing lift really commits. *)
ProbeNoHeal == ~heal

(* Diagnostic decompositions of ProbeNoCommitStrand (scratch-only). *)
ProbeDiagA ==
    ~(\E m \in ArcMembers :
        Classify(held[m]) = "commit" /\ ~SecededBy(m, AllHeld))
ProbeDiagB ==
    ~(\E m \in ArcMembers :
        /\ SecededBy(m, AllHeld)
        /\ \E m2 \in ArcMembers : Classify(held[m2]) = "commit")

================================================================================
