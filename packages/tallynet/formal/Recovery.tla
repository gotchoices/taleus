------------------------------- MODULE Recovery --------------------------------
(***************************************************************************)
(* The RECOVERY settlement candidate (13.488): commit-wins at the chit     *)
(* layer, plus an append-only RECOVERY (reversing) chit a tally holder may *)
(* attach once it holds PROOF OF EQUIVOCATION — some voter signed both a   *)
(* commit vote C and a void vote NC.  The idea under test:                 *)
(*                                                                         *)
(*   - A lift chit is GOOD as soon as a valid commit signature set is      *)
(*     attached (ClassifyCommitWins — nothing waits for a window).         *)
(*   - The ledger on a tally is APPEND-ONLY: the original chit is never    *)
(*     removed; a recovery chit REVERSES its value effect.  Here the       *)
(*     ledger is edge[e] (the original chit's status, inherited) plus      *)
(*     recov[e] (the one reversal) — richer per-tally chit sequences       *)
(*     (double reversal, a commit arriving at a reversed tally) live only  *)
(*     in RecoveryDoubleReverse.tla's ledger variable (13.4882).           *)
(*   - THE OFFENDER'S POSITION DECIDES: an equivocator X divides the       *)
(*     route.  On the PAYEE's side of X the chits stand (a complete valid  *)
(*     commit set prevails; the double vote alone never manufactures a     *)
(*     chit).  On the PAYER's side of X they may be reversed, in a WAVE    *)
(*     that starts at the payer and runs toward the payee, stopping at X. *)
(*     Expected (checked, not assumed): X gave value and never receives    *)
(*     it back, so X bears the amount; honest intermediaries end even;     *)
(*     the payee is paid.                                                  *)
(*                                                                         *)
(* This module EXTENDS Settlement and adds ONE variable, recov — the      *)
(* "recovery" behaviour is the extra recov layer over the "commitwins"    *)
(* classifier, NOT a fifth Classify arm.  Recovery configs therefore set   *)
(* RefusalRule = "commitwins" (the base the plan says to test first; the   *)
(* alternative base "corrected", and whether X's own C should count,       *)
(* are revisited in the abuse/write-up tickets).  Settlement.tla is        *)
(* untouched except for two pointer comments, so every existing config     *)
(* keeps its state footprint and verdict.                                  *)
(*                                                                         *)
(* VALUE LAYER.  The lift moves one unit of value payer->payee; on         *)
(* polyline p, edge {p[i], p[i+1]} has GIVER p[i] and RECEIVER p[i+1];     *)
(* on a cycle the wrap edge {c[Len], c[1]} has giver c[Len].  Bal(n) sums  *)
(* each incident tally's contribution: +1/-1 when the original chit is     *)
(* good (edge = "commit") and NOT reversed, else 0.  Intended(n) is the    *)
(* COMMITTED lift's outcome (-1 payer, +1 payee, 0 else on a polyline;     *)
(* 0 for EVERYONE on a cycle — each member pays one unit and receives      *)
(* one), so NoHonestShort (Bal >= Intended for every honest node) is       *)
(* NOT a plain state invariant — three reachable transients break it by    *)
(* design, none of them damage:                                            *)
(*   1. the payee sits at Bal = 0 < +1 until its own tally commits         *)
(*      (including the clean all-void outcome, where nobody owes anyone);  *)
(*   2. a party's payee-side tally can commit before its payer-side one    *)
(*      (settlement is per-tally; Finalize on the far endpoint writes      *)
(*      only that endpoint's incident edges);                              *)
(*   3. MID-WAVE, the honest giver whose payer-side tally was just reversed*)
(*      is short until it reverses its own payee-side tally (WaveReached   *)
(*      gates exactly this; a node that stalls there harms only itself).   *)
(* The checked headline is therefore SettledNoHonestShort: WHEN the        *)
(* original chits all stand and the wave has fully run (WaveDone), no      *)
(* honest party is short.  XBearsAmount pins the damage: in that same      *)
(* quiescent state the equivocator's balance is -1.                        *)
(*                                                                         *)
(* SCOPE.  Polyline AND cycle routes, participant equivocators in every    *)
(* seat, any number of equivocators (the nearest-to-payee one, XStar, sets *)
(* the boundary; see BoundaryPos for the cycle-originator case), and —     *)
(* 13.4883 — a REFEREE equivocator, anchored at its nominator's route      *)
(* position via the Nominator map (RecoveryReferee; the nominator, not the *)
(* referee, ends short there).  Byzantine recovery abuse                   *)
(* (13.4882) is the four abuse configs: RecoveryCollude (a byzantine       *)
(* holder attaching chits — its ByzAttachRecovery action lives there),     *)
(* RecoveryWithhold (late reveal), RecoveryDeadLift (reviving a dead lift, *)
(* the RecoveryProof sweep), RecoveryDoubleReverse (chit multiplicity).    *)
(* AttachRecovery is                                                       *)
(* restricted to Honest HERE — the byzantine attach is additive in the     *)
(* collusion config — so the wave stopping at X is enforced BOTH by        *)
(* ReversibleEdges geometry (the protocol claim, checked by the per-config *)
(* geometry invariants) and by that guard.                                 *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier under recovery: recov is monotone but   *)
(* AttachRecovery stays live after every node has decision-locked, so      *)
(* "all decided" is not a frontier (the commit-wins Refinalize hazard,     *)
(* again).  Liveness (the wave eventually completes; who can stall it) is  *)
(* the silence ticket, tallynet-formal-silence-recovery; this module       *)
(* defines no fairness of its own.                                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, Sequences, FiniteSets, TLC

CONSTANTS
    RecoveryProof,   \* "equiv-any" | "equiv-submajority" | "void-set":
                     \* what evidence lets a holder attach a recovery chit
    RecoveryEnabled  \* TRUE enables AttachRecovery; recovery configs set it
                     \* TRUE, and it exists only here, so no existing
                     \* Settlement config ever mentions it

ASSUME RecoveryProof \in {"equiv-any", "equiv-submajority", "void-set"}
ASSUME RecoveryEnabled \in BOOLEAN

VARIABLE
    recov   \* [TallyEdges -> BOOLEAN], MONOTONE (FALSE -> TRUE only):
            \* whether a recovery (reversing) chit is attached to that
            \* tally.  Append-only and idempotent — the equivocation proof
            \* is permanent evidence, so nothing un-reverses an edge.

varsR == <<held, decision, net, now, down, edge, recov>>

--------------------------------------------------------------------------------
(* Route geometry.  Exactly one route exists (Settlement's ASSUME).  On a  *)
(* polyline the direction payer -> payee is the sequence order.  On a      *)
(* CYCLE the originator RouteSeq[1] is both ends: value flows              *)
(* RouteSeq[1] -> ... -> RouteSeq[k] -> RouteSeq[1] (the wrap edge), so    *)
(* Payer = Payee = the originator and Intended is 0 for everyone (each     *)
(* ring member pays one unit and receives one).  The 2-ring ambiguity of   *)
(* Giver/Receiver remains out of scope (routes here have >= 3 nodes).      *)
--------------------------------------------------------------------------------

RouteSeq == CHOOSE r \in Cycles \cup Polylines : TRUE

IsCycle == Cycles # {}

Pos(n) == CHOOSE i \in DOMAIN RouteSeq : RouteSeq[i] = n

Payer == RouteSeq[1]
Payee == IF IsCycle THEN RouteSeq[1] ELSE RouteSeq[Len(RouteSeq)]

(* The directed giver->receiver pairs underlying the unordered TallyEdges.
   On routes with >= 3 nodes each tally edge matches exactly one pair. *)
DirEdges == CycleEdges \cup PolyEdges

Giver(e)    == (CHOOSE d \in DirEdges : {d[1], d[2]} = e)[1]
Receiver(e) == (CHOOSE d \in DirEdges : {d[1], d[2]} = e)[2]

(* The RECEIVER INDEX of a tally edge: where along the value flow the edge
   DELIVERS, counted 2..Len (polyline) or 2..Len+1 (cycle — the wrap edge
   {RouteSeq[k], RouteSeq[1]} delivers at k+1, the flow's END, not at the
   originator's sequence position 1).  Uniform Pos(Giver) + 1 is what makes
   the cyclic case an index comparison rather than an arc computation: the
   naive Pos(Receiver(e)) is the wrap BUG — it scores the wrap edge 1,
   putting it on the payer's side of every boundary. *)
\* NOTE: RIdx/Giver/Receiver are partial — Giver CHOOSEs over DirEdges
\* (route edges only), so they are undefined for a tally edge NOT on the
\* route, and ReversibleEdges iterates ALL TallyEdges.  Every config here
\* pins TallyEdges = exactly the route edges (per-config ASSUME), so this
\* is sound today; a future config with an off-route tally must extend
\* DirEdges (or guard RIdx) first.
RIdx(e) == Pos(Giver(e)) + 1

--------------------------------------------------------------------------------
(* The value layer: "short" as a checked quantity.                          *)
--------------------------------------------------------------------------------

(* The net value n takes from tally e: the original chit transfers one unit
   giver -> receiver iff it is good (edge = "commit") and not reversed;
   pending, void, or reversed transfers nothing.  A recovery chit attached
   before the original chit is good is thereby harmless: Contribution is
   already 0 there (the "reviving a dead lift" boundary the abuse ticket
   builds on). *)
Contribution(n, e) ==
    IF edge[e] = "commit" /\ ~recov[e]
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContrib(_, _)
SumContrib(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN Contribution(n, e) + SumContrib(n, S \ {e})

Bal(n) == SumContrib(n, { e \in TallyEdges : n \in e })

(* The COMMITTED lift's outcome per node.  On a cycle every member pays one
   unit and receives one, so everyone's intended net is 0 (the originator
   included — it is both payer and payee).  See the header: Bal >= Intended
   is a claim about the settled-and-recovered steady state, not about every
   reachable state. *)
Intended(n) ==
    IF IsCycle THEN 0
    ELSE IF n = Payer THEN -1 ELSE IF n = Payee THEN 1 ELSE 0

--------------------------------------------------------------------------------
(* Equivocation proof and the positional reversible set.                    *)
--------------------------------------------------------------------------------

(* The equivocators holder-view H can prove: voters whose C and NC are both
   in H (Settlement's Equiv). *)
Equivs(H) == Equiv(H)

(* What evidence licenses a recovery chit.  This ticket's configs use
   "equiv-any" (any proven equivocator); the other two are defined now so
   the knob exists, and are swept in the write-up ticket:
   "equiv-submajority" — some proven equivocator is PIVOTAL (without its C
   the held commit count no longer settles); "void-set" — a deciding void
   count, no equivocation needed. *)
HasProof(H) ==
    CASE RecoveryProof = "equiv-any"         -> Equivs(H) # {}
      [] RecoveryProof = "equiv-submajority" ->
             \E x \in Equivs(H) : ~SettlesCommit(Cardinality(Cset(H) \ {x}))
      [] RecoveryProof = "void-set"          -> SettlesVoid(Cardinality(NCset(H)))

(* REFEREE ANCHORING (13.4883).  A referee is a voter with no route
   position (Referees == Voters \ Participants), so its double vote cannot
   divide the route by itself.  The rule under test: a nominated referee is
   anchored at THE ROUTE POSITION OF THE PARTICIPANT THAT NOMINATED IT — a
   nominator answers for the referee it chose.  Nominator maps each
   nominated referee to its nominating participant; the DEFAULT below is
   the empty map ("no referee"), so every config that does not override it
   — every pre-13.4883 config, scratch cfgs included — is untouched.  A
   referee config overrides the definition from its cfg
   (CONSTANT Nominator <- NominatorValue, e.g. R :> N — TLC definition
   override).  An UN-nominated referee equivocator anchors nowhere and
   never enters ProducedEquivs: under "equiv-any" its double vote still
   satisfies HasProof, but it sets no boundary, so alone it licenses no
   reversal (ReversibleEdges stays empty — the licence needs a positioned
   offender). *)
Nominator == [r \in {} |-> r]

ASSUME /\ DOMAIN Nominator \subseteq Referees
       /\ \A r \in DOMAIN Nominator : Nominator[r] \in Participants

(* The POSITIONED equivocators whose double votes EXIST anywhere (an
   equivocator's own held set carries both faces from the moment it signs
   them, so this is "the equivocators the model has produced").  A
   participant carries its own route position; a nominated referee is
   anchored at its nominator's (BoundaryPos below).  An un-nominated
   referee has no position and is excluded — see the Nominator comment. *)
ProducedEquivs == (UNION { Equivs(held[n]) : n \in Nodes })
                      \cap (Participants \cup DOMAIN Nominator)

(* An equivocator's BOUNDARY position: where it divides the route, measured
   on the same scale as RIdx.  A nominated REFEREE anchors at its
   nominator's position (13.4883) — the boundary falls at the nominator,
   exactly as if the nominator itself had equivocated.  One special case: a
   CYCLE's originator is both payer and payee, and when IT equivocates (or
   its referee does) the dividing point is its PAYEE identity — the flow's
   end, Len + 1 — so everything is on the payer's side and every edge may
   be reversed (the plan's explicit case).  Everywhere else the boundary is
   the anchor's plain route position. *)
BoundaryPos(x) ==
    LET a == IF x \in Participants THEN x ELSE Nominator[x]
    IN IF IsCycle /\ a = RouteSeq[1] THEN Len(RouteSeq) + 1 ELSE Pos(a)

(* The nearest-to-payee produced equivocator — the greatest boundary
   position.  Unique as a POSITION always; unique as a NODE except when a
   referee and its own nominator both equivocate (they share an anchor —
   CHOOSE then picks one deterministically, and XStarPos is unaffected; no
   checked config pairs them).  Only evaluated under ProducedEquivs # {}. *)
XStar == CHOOSE x \in ProducedEquivs :
             \A y \in ProducedEquivs : BoundaryPos(y) <= BoundaryPos(x)

(* The repair boundary as a number, with sentinel 0 ("below the payer")
   while no equivocator is yet produced.  held sets only grow and faces are
   never removed, so ProducedEquivs only grows and XStarPos is MONOTONE
   NON-DECREASING toward the payee — new evidence only ever moves the
   boundary payee-ward (BoundaryMonotone below), which is why no reversal
   ever has to be undone whatever order the offenders are discovered in. *)
XStarPos == IF ProducedEquivs = {} THEN 0 ELSE BoundaryPos(XStar)

(* A tally edge is REVERSIBLE iff it delivers at or before the boundary:
   RIdx(e) <= XStarPos.  XStar's own payee-side giving tally delivers past
   the boundary, so it is NEVER reversible — that is where the wave stops,
   and what makes X bear the amount.  No empty-set branch is needed: every
   edge has RIdx >= 2 > 0 = the no-equivocator sentinel.  Because XStarPos
   is monotone, this set only GROWS — a reversed edge stays reversible
   (ReversedStaysReversible below). *)
ReversibleEdges == { e \in TallyEdges : RIdx(e) <= XStarPos }

(* The wave order, per EDGE: reversal starts at the route's first tally
   (RIdx = 2) and runs toward the payee, to X — an edge may be reversed only
   once the edge one step toward the payer is.  (The giver-centric reading — a
   giver reverses its payee-side tally once its own payer-side tally is
   reversed, i.e. once it is itself short — is this same relation; the
   edge form also covers the first edge of a cycle whose giver is the
   equivocating originator.) *)
WaveReached(e) ==
    \/ RIdx(e) = 2
    \/ \E u \in TallyEdges : RIdx(u) = RIdx(e) - 1 /\ recov[u]

--------------------------------------------------------------------------------
(* The recovery action, and Settlement's actions wrapped to pin recov.      *)
--------------------------------------------------------------------------------

(* A holder with proof of equivocation attaches a recovery chit to a
   reversible tally IT IS AN ENDPOINT OF, in wave order.  Either honest
   endpoint may attach: the tally is one shared record either partner may
   write (the Finalize / Refinalize precedent), and the giver — the party
   the reversal makes whole — is not always available: the first edge of a
   cycle whose ORIGINATOR equivocates is given by X itself, and an edge
   BETWEEN two equivocators (two-equivocator routes) has a byzantine giver;
   in both the honest RECEIVER attaches, against its own balance, because
   the protocol says the payer's side unwinds.  No signature from the
   partner is needed (the proof licenses it); showing the proof to the
   partner is the existing gossip (Push/Deliver) — attaching mutates only
   recov.  ~recov[e] makes a second attach on the same tally a no-op
   (idempotent: two endpoints reverse the same edge once).  Note the edge's
   settlement status is NOT read: reversing a not-yet-good chit is allowed
   and harmless (Contribution is 0 either way). *)
AttachRecovery(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ HasProof(held[n])
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ e \in ReversibleEdges
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov' = [recov EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge>>

(* Every inherited action, wrapped with UNCHANGED recov so the new variable
   is pinned on every step of the base protocol (the add-a-variable trap:
   one missing conjunct and TLC flips recov freely, silently voiding every
   property; the scratch pinned run — RecoveryEnabled = FALSE, invariant
   ProbeNoRecovery expected to HOLD — is the regression for this). *)
PromiseR(p)           == Promise(p)           /\ UNCHANGED recov
HonestRefuseR(p)      == HonestRefuse(p)      /\ UNCHANGED recov
VoteR(v)              == Vote(v)              /\ UNCHANGED recov
DeadlineVoteR(v)      == DeadlineVote(v)      /\ UNCHANGED recov
RefuseVoteR(v)        == RefuseVote(v)        /\ UNCHANGED recov
ByzEquivocateR(b)     == ByzEquivocate(b)     /\ UNCHANGED recov
ByzVoteEquivocateR(b) == ByzVoteEquivocate(b) /\ UNCHANGED recov
PushR(n)              == Push(n)              /\ UNCHANGED recov
FinalizeR(n)          == Finalize(n)          /\ UNCHANGED recov
RefinalizeR(n)        == Refinalize(n)        /\ UNCHANGED recov
RefinalizeVoidR(n)    == RefinalizeVoid(n)    /\ UNCHANGED recov
CrashR(n)             == Crash(n)             /\ UNCHANGED recov
DeliverR              == Deliver              /\ UNCHANGED recov
DropR                 == Drop                 /\ UNCHANGED recov
TickR                 == Tick                 /\ UNCHANGED recov

RInit ==
    /\ Init
    /\ recov = [e \in TallyEdges |-> FALSE]

RNext ==
    \/ \E p \in Participants : PromiseR(p) \/ HonestRefuseR(p)
    \/ \E v \in Voters : VoteR(v) \/ DeadlineVoteR(v) \/ RefuseVoteR(v)
    \/ \E b \in Byzantine : ByzEquivocateR(b) \/ ByzVoteEquivocateR(b)
    \/ \E n \in Nodes :
           PushR(n) \/ FinalizeR(n) \/ RefinalizeR(n) \/ RefinalizeVoidR(n)
           \/ CrashR(n) \/ AttachRecovery(n)
    \/ DeliverR
    \/ DropR
    \/ TickR

RSpec == RInit /\ [][RNext]_varsR

--------------------------------------------------------------------------------
(* Properties.                                                              *)
--------------------------------------------------------------------------------

(* Settlement's TypeInvariant extended over recov (TLA+ cannot redefine an
   inherited name, hence the R suffix). *)
TypeInvariantR ==
    /\ TypeInvariant
    /\ recov \in [TallyEdges -> BOOLEAN]

(* The headline quantity, cite-able bare form: no honest party worse than
   its committed-lift intention.  NOT a state invariant — see the header's
   three transients.  Checked via SettledNoHonestShort below. *)
NoHonestShort == \A n \in Honest : Bal(n) >= Intended(n)

(* The wave has fully run: every original chit stands good and every
   reversible tally is reversed.  With no equivocation produced,
   ReversibleEdges = {} and this is just "the lift committed cleanly". *)
WaveDone ==
    /\ \A e \in TallyEdges : edge[e] = "commit"
    /\ \A e \in ReversibleEdges : recov[e]

(* THE HEADLINE (C4/C5 at the value layer): once the chits stand and the
   wave has fully run, no honest party ends worse than it bargained for.
   The equivocator is not Honest, so its Bal = -1 is allowed. *)
SettledNoHonestShort == WaveDone => NoHonestShort

(* THE DAMAGE LANDS ON THE CHEATER: in that same quiescent state the
   nearest-to-payee equivocator bears the amount — it gave value on its
   payee-side tally (which stands: not reversible) and its receipt on the
   payer side was reversed.  Presumes XStar is a PARTICIPANT: a referee
   XStar has no tally (Bal = 0 structurally), so the referee config checks
   NominatorBears — the anchor position pays — in place of this. *)
XBearsAmount == (ProducedEquivs # {} /\ WaveDone) => Bal(XStar) = -1

(* Reversal is append-only: a recovery chit, once attached, is never
   undone.  An action property; with AttachRecovery disabled (the pinned
   scratch run) it also certifies every wrapped action pins recov. *)
RecoveryStable == [][\A e \in TallyEdges : recov[e] => recov'[e]]_varsR

(* BOUNDARY MONOTONICITY — the convergence claim: new evidence only ever
   moves the repair boundary toward the payee, never back.  Faces are never
   removed and held sets only grow, so ProducedEquivs only grows and the
   max over it is non-decreasing; a model that recomputed the boundary off
   a shrinking set, or took the MIN (nearest-to-payer) equivocator, would
   violate this and force reversals to be undone when a nearer-to-payee
   offender surfaced late.  With RecoveryStable + ReversedStaysReversible
   this is the "no reversal is ever undone, whatever the discovery order"
   guarantee. *)
BoundaryMonotone == [][XStarPos' >= XStarPos]_varsR

(* Every attached reversal stays justified: recov[e] only while e is (still)
   reversible.  An attach requires e \in ReversibleEdges at attach time, and
   ReversibleEdges only grows (XStarPos monotone), so this is a state
   invariant — the complement of PayeeSideNeverReversed-style per-config
   guards, stated generically. *)
ReversedStaysReversible == \A e \in TallyEdges : recov[e] => e \in ReversibleEdges

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each
   VIOLATION is a reachability witness — a green SettledNoHonestShort /
   XBearsAmount verdict is meaningless without them):
   ProbeNoRecovery    — a recovery chit really gets attached;
   ProbeNoWave        — it is passed on at least once (two tallies
                        reversed: the wave moved);
   ProbeNoFullRecovery — the full headline state is reached: equivocation
                        produced, every chit good, wave fully run — the
                        exact antecedent SettledNoHonestShort/XBearsAmount
                        condition on. *)
ProbeNoRecovery == ~(\E e \in TallyEdges : recov[e])
ProbeNoWave ==
    ~(\E e1, e2 \in TallyEdges : e1 # e2 /\ recov[e1] /\ recov[e2])
ProbeNoFullRecovery == ~(ProducedEquivs # {} /\ WaveDone)

(* 13.4883 proof-strength discriminator (deliberately FALSE "invariant",
   scratch .cfg under "equiv-any" only): its VIOLATION witnesses a state
   where an honest holder's OWN VIEW shows the lift honestly sound — a
   commit quorum among the non-byzantine votes alone — while HasProof still
   licenses it to reverse.  That is the "equiv-any" hazard: ONE late double
   vote lets a lone voter force the unwind of an otherwise-sound lift.
   Under "equiv-submajority" the same view carries no proof, closed-form:
   Cset \ {x} contains the honest quorum, so SettlesCommit still holds and
   x is not pivotal.  Under "void-set" at exclusivity
   (CommitNeed + VoidNeed > V) a deciding NC count cannot coexist in one
   view with an honest commit quorum.  Both argued in the README § 13.4883
   proof-strength table; only the "equiv-any" violation needs a run. *)
ProbeNoSoundUndoLicence ==
    ~(\E n \in Honest :
        /\ SettlesCommit(Cardinality(Cset(held[n]) \ Byzantine))
        /\ HasProof(held[n]))

================================================================================
