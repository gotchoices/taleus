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
(*     (double reversal, reversal-of-reversal) are the abuse ticket's.     *)
(*   - THE OFFENDER'S POSITION DECIDES: an equivocator X divides the       *)
(*     route.  On the PAYEE's side of X the chits stand (a complete valid  *)
(*     commit set prevails; the double vote alone never manufactures a     *)
(*     chit).  On the PAYER's side of X they may be reversed, in a WAVE    *)
(*     that starts at the payer and runs downstream, stopping at X.        *)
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
(* polyline p, edge {p[i], p[i+1]} has GIVER p[i] and RECEIVER p[i+1].     *)
(* Bal(n) sums each incident tally's contribution: +1/-1 when the          *)
(* original chit is good (edge = "commit") and NOT reversed, else 0.       *)
(* Intended(n) is the COMMITTED lift's outcome (-1 payer, +1 payee,        *)
(* 0 else), so NoHonestShort (Bal >= Intended for every honest node) is    *)
(* NOT a plain state invariant — three reachable transients break it by    *)
(* design, none of them damage:                                            *)
(*   1. the payee sits at Bal = 0 < +1 until its own tally commits         *)
(*      (including the clean all-void outcome, where nobody owes anyone);  *)
(*   2. a party's downstream tally can commit before its upstream one      *)
(*      (settlement is per-tally; Finalize on the far endpoint writes      *)
(*      only that endpoint's incident edges);                              *)
(*   3. MID-WAVE, the honest giver whose upstream tally was just reversed  *)
(*      is short until it reverses its own downstream tally (WaveReached   *)
(*      gates exactly this; a node that stalls there harms only itself).   *)
(* The checked headline is therefore SettledNoHonestShort: WHEN the        *)
(* original chits all stand and the wave has fully run (WaveDone), no      *)
(* honest party is short.  XBearsAmount pins the damage: in that same      *)
(* quiescent state the equivocator's balance is -1.                        *)
(*                                                                         *)
(* SCOPE.  Polyline routes with every equivocator a participant (the       *)
(* plan's "every voter is a participant" variant).  Cycle direction (the   *)
(* originator is both ends) and multi-equivocator positions are            *)
(* tallynet-formal-recovery-positions; byzantine recovery abuse (X         *)
(* attaching chits, double reversal, reviving a dead lift) is              *)
(* tallynet-formal-recovery-abuse; referee equivocators (no route          *)
(* position) are tallynet-formal-recovery-referees-writeup.  AttachRecovery *)
(* is restricted to Honest here — what a byzantine holder can do with a    *)
(* recovery chit is the abuse ticket's subject — so the wave stopping at   *)
(* X is enforced BOTH by ReversibleEdges geometry (the protocol claim,     *)
(* checked by the per-config geometry invariants) and by that guard.       *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier under recovery: recov is monotone but   *)
(* AttachRecovery stays live after every node has decision-locked, so      *)
(* "all decided" is not a frontier (the commit-wins Refinalize hazard,     *)
(* again).  Liveness (the wave eventually completes) is the positions      *)
(* ticket; this module defines no fairness of its own.                     *)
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
(* polyline the direction payer -> payee is the sequence order; Payer/     *)
(* Payee/Intended carry POLYLINE semantics only (on a cycle the originator *)
(* is both ends — the positions ticket's job, together with the 2-ring     *)
(* ambiguity of Giver/Receiver below).                                     *)
--------------------------------------------------------------------------------

RouteSeq == CHOOSE r \in Cycles \cup Polylines : TRUE

Pos(n) == CHOOSE i \in DOMAIN RouteSeq : RouteSeq[i] = n

Payer == RouteSeq[1]
Payee == RouteSeq[Len(RouteSeq)]

(* The directed giver->receiver pairs underlying the unordered TallyEdges.
   On routes with >= 3 nodes each tally edge matches exactly one pair. *)
DirEdges == CycleEdges \cup PolyEdges

Giver(e)    == (CHOOSE d \in DirEdges : {d[1], d[2]} = e)[1]
Receiver(e) == (CHOOSE d \in DirEdges : {d[1], d[2]} = e)[2]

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

(* The COMMITTED lift's outcome per node (polyline semantics).  See the
   header: Bal >= Intended is a claim about the settled-and-recovered
   steady state, not about every reachable state. *)
Intended(n) == IF n = Payer THEN -1 ELSE IF n = Payee THEN 1 ELSE 0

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

(* The route-participant equivocators whose double votes EXIST anywhere
   (an equivocator's own held set carries both faces from the moment it
   signs them, so this is "the equivocators the model has produced").
   Restricted to Participants: a referee equivocator has no route position
   and does not divide the route (the referees ticket's subject). *)
ProducedEquivs == (UNION { Equivs(held[n]) : n \in Nodes }) \cap Participants

(* The nearest-to-payee produced equivocator: the greatest route position. *)
XStar == CHOOSE x \in ProducedEquivs : \A y \in ProducedEquivs : Pos(y) <= Pos(x)

(* A tally edge is REVERSIBLE iff it lies strictly on the payer's side of
   XStar: its receiver's route position is <= XStar's.  XStar's own
   payee-side giving tally has receiver position > Pos(XStar), so it is
   NEVER reversible — that is where the wave stops, and what makes X bear
   the amount. *)
ReversibleEdges ==
    IF ProducedEquivs = {} THEN {}
    ELSE { e \in TallyEdges : Pos(Receiver(e)) <= Pos(XStar) }

(* The wave order: reversal starts at the payer and runs downstream toward
   X.  A non-payer giver may reverse its downstream tally only once its own
   upstream (payer-side) tally is reversed — i.e. once it is itself short.
   (e is unused on a polyline; kept in the signature for the positions
   ticket's cycle geometry.) *)
WaveReached(n, e) ==
    \/ n = Payer
    \/ \E u \in TallyEdges : Receiver(u) = n /\ recov[u]

--------------------------------------------------------------------------------
(* The recovery action, and Settlement's actions wrapped to pin recov.      *)
--------------------------------------------------------------------------------

(* A holder with proof of equivocation attaches a recovery chit to the
   reversible tally where IT gave value, in wave order.  No signature from
   its partner is needed (the proof licenses it); showing the proof to the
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
         /\ n = Giver(e)
         /\ e \in ReversibleEdges
         /\ ~recov[e]
         /\ WaveReached(n, e)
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
   payer side was reversed. *)
XBearsAmount == (ProducedEquivs # {} /\ WaveDone) => Bal(XStar) = -1

(* Reversal is append-only: a recovery chit, once attached, is never
   undone.  An action property; with AttachRecovery disabled (the pinned
   scratch run) it also certifies every wrapped action pins recov. *)
RecoveryStable == [][\A e \in TallyEdges : recov[e] => recov'[e]]_varsR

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

================================================================================
