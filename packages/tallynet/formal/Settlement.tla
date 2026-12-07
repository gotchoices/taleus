------------------------------ MODULE Settlement ------------------------------
(***************************************************************************)
(* Formal model of the TallyNet lift SETTLEMENT phase, at the level of     *)
(* signed facts.  Route discovery, value arithmetic and cryptography are   *)
(* abstracted away: the only state that matters is which signed faces each *)
(* node holds and what each node has irrevocably finalised.                *)
(*                                                                         *)
(* A signature is a pair [signer, face] with face in {P, NP, C, NC}        *)
(* (promise, refusal, commit-vote, void-vote).  "Unforgeable" is enforced  *)
(* structurally, not cryptographically: NO action may create a face        *)
(* bearing another node's signer id — every face an action creates bears   *)
(* the acting node's own id.  Byzantine nodes may EQUIVOCATE (sign both    *)
(* opposite faces of a phase) but can never forge.                         *)
(*                                                                         *)
(* The settlement rule mirrors the CODE as it runs today —                 *)
(* packages/tallynet/src/consensus/participant.ts getRecordState           *)
(* (:655-730) — not the design prose.  See ClassifyCurrent below.  The     *)
(* finalisation lock mirrors releaseOnce (:884-905): a node's decision is  *)
(* written exactly once, first finalisation wins, and a later-arriving     *)
(* refusal can never flip it.                                              *)
(*                                                                         *)
(* Structure (Cycles/Polylines constants and their ASSUMEs) borrowed from  *)
(* MyCHIPs DSR phase-1 Lifts.tla (:37-46); nothing else is ported.         *)
(*                                                                         *)
(* This module checks the CURRENT rule only.  Follow-up work introduces a  *)
(* RefusalRule constant selecting a corrected classifier (13.2),           *)
(* liveness/fairness and containment (13.3), and voter-rule sweeps (13.4). *)
(* The mechanisms those need — referee (non-participant) voters, crashed   *)
(* nodes, message loss, deadline voting — exist here even though the       *)
(* first checked configuration keeps them quiescent.                       *)
(***************************************************************************)

EXTENDS Integers, Sequences, FiniteSets, Bags, TLC

CONSTANTS
    Cycles,     \* circular-lift routes: set of rings (sequences of nodes)
    Polylines,  \* linear-lift routes: the closing link is a payee->payer
                \* message path, not a tally (DSR Lifts.tla :44-46)
    Voters,     \* nodes whose C/NC votes decide the lift; a voter may be a
                \* participant, or not (a REFEREE)
    Byzantine,  \* nodes that may equivocate (sign both faces of a phase)
    Crashed,    \* nodes that MAY crash (mechanism for later configs)
    ThreshNum,  \* method threshold numerator   (discovery/types.ts :107)
    ThreshDen,  \* method threshold denominator (default method is 1/2)
    TimeLimit,  \* global tick horizon
    Expire,     \* the deadline tick: at/after it un-voted voters may vote NC
    AllowLoss,  \* TRUE enables the message-drop action
    AllowVoteEquiv \* TRUE enables byzantine VOTE equivocation (C and NC)

NextIndexIn(i, ring) == (i % Len(ring)) + 1

Range(seq) == { seq[i] : i \in DOMAIN seq }

Participants == UNION { Range(r) : r \in Cycles \cup Polylines }

Nodes == Participants \cup Voters

Referees == Voters \ Participants

Honest == Nodes \ Byzantine

(* Route well-formedness, after DSR Lifts.tla :37-46. *)
ASSUME \A cycle \in Cycles :
    /\ Len(cycle) >= 2
    /\ \A i, j \in 1..Len(cycle) : i # j => cycle[i] # cycle[j]

ASSUME \A polyline \in Polylines :
    /\ Len(polyline) >= 2
    /\ \A i, j \in 1..Len(polyline) : i # j => polyline[i] # polyline[j]

(* One lift under analysis: exactly one route. *)
ASSUME Cardinality(Cycles) + Cardinality(Polylines) = 1

(* An empty voter set is rejected at validation (participant.ts :667-672). *)
ASSUME Voters # {}

ASSUME Byzantine \subseteq Nodes
ASSUME Crashed \subseteq Nodes

(* isValidMethod (discovery/types.ts :155-163): positive integers,
   1/2 <= ThreshNum/ThreshDen <= 1. *)
ASSUME /\ ThreshNum \in Nat \ {0}
       /\ ThreshDen \in Nat \ {0}
       /\ 2 * ThreshNum >= ThreshDen
       /\ ThreshNum <= ThreshDen

ASSUME TimeLimit \in Nat
ASSUME Expire \in Nat
ASSUME AllowLoss \in BOOLEAN
ASSUME AllowVoteEquiv \in BOOLEAN

--------------------------------------------------------------------------------

(* Message reachability: route-adjacent participants exchange messages over
   their tally link; a polyline's two ends exchange messages over the closing
   payee->payer path; a referee is reachable to and from every node (voters
   are named in the record topology and every member pushes/pulls to them). *)
CycleEdges == UNION { { <<c[i], c[NextIndexIn(i, c)]>> : i \in DOMAIN c } : c \in Cycles }
PolyEdges  == UNION { { <<p[i], p[i + 1]>> : i \in 1..(Len(p) - 1) } : p \in Polylines }
PolyClosing == { <<p[Len(p)], p[1]>> : p \in Polylines }
MsgEdges == CycleEdges \cup PolyEdges \cup PolyClosing

Peers(n) == { m \in Nodes \ {n} :
                \/ <<n, m>> \in MsgEdges
                \/ <<m, n>> \in MsgEdges
                \/ m \in Referees
                \/ n \in Referees }

Faces == {"P", "NP", "C", "NC"}

Signature == [signer: Nodes, face: Faces]

Sig(n, f) == [signer |-> n, face |-> f]

--------------------------------------------------------------------------------

VARIABLES
    held,     \* [node -> SUBSET Signature]: the merged signature set each
              \* node holds; grows by union as messages deliver
    decision, \* [node -> {"pending","commit","void"}]: the irrevocable
              \* finalisation (the release lock, releaseOnce :884-905)
    net,      \* bag of in-flight messages [to: Nodes, sigs: SUBSET Signature];
              \* nondeterministic delivery gives reorder/delay for free
    now,      \* discrete global clock, 0..TimeLimit
    down      \* the subset of Crashed that has actually crashed

vars == <<held, decision, net, now, down>>

--------------------------------------------------------------------------------
(* The settlement classifier — ONE named operator, the swap point for the   *)
(* corrected rule in follow-up work.  Mirrors getRecordState's TERMINAL     *)
(* outcomes in its exact order (the ordering is load-bearing):              *)
(*   1. any NP among the promises -> void, checked first        (:657-659)  *)
(*   2. void majority -> void, even on an incomplete promise set (:689)     *)
(*   3. promise set complete /\ commit majority -> commit        (:713-717) *)
(*   4. else pending.                                                       *)
(* Majority math is settlesUnder (discovery/types.ts :182-184).             *)
(* Under equivocation = "neither" a voter holding both C and NC is counted  *)
(* in NEITHER tally, but its weight STAYS in the total (:685-691, :714):    *)
(* set-difference on the counts, Cardinality(Voters) unchanged.             *)
--------------------------------------------------------------------------------

Settles(count) ==
    /\ count * 2 > Cardinality(Voters)
    /\ count * ThreshDen >= ThreshNum * Cardinality(Voters)

Cset(H)  == { s.signer : s \in { x \in H : x.face = "C"  /\ x.signer \in Voters } }
NCset(H) == { s.signer : s \in { x \in H : x.face = "NC" /\ x.signer \in Voters } }
Equiv(H) == Cset(H) \cap NCset(H)
CommitCount(H) == Cardinality(Cset(H) \ Equiv(H))
VoidCount(H)   == Cardinality(NCset(H) \ Equiv(H))

PromiseComplete(H) == \A p \in Participants : Sig(p, "P") \in H

ClassifyCurrent(H) ==
    IF \E s \in H : s.face = "NP"                      THEN "void"
    ELSE IF Settles(VoidCount(H))                      THEN "void"
    ELSE IF PromiseComplete(H) /\ Settles(CommitCount(H)) THEN "commit"
    ELSE "pending"

--------------------------------------------------------------------------------

(* Whether node n has already signed a face of the promise / vote phase. *)
HasPromiseFace(n) == \E s \in held[n] : s.signer = n /\ s.face \in {"P", "NP"}
HasVoteFace(n)    == \E s \in held[n] : s.signer = n /\ s.face \in {"C", "NC"}

Init ==
    /\ held = [n \in Nodes |-> {}]
    /\ decision = [n \in Nodes |-> "pending"]
    /\ net = EmptyBag
    /\ now = 0
    /\ down = {}

(* An honest participant signs its promise (at most one promise face ever). *)
Promise(p) ==
    /\ p \in Participants \ Byzantine
    /\ p \notin down
    /\ ~HasPromiseFace(p)
    /\ held' = [held EXCEPT ![p] = @ \cup {Sig(p, "P")}]
    /\ UNCHANGED <<decision, net, now, down>>

(* An honest voter holding the complete promise set, and seeing no settled or
   refused record, votes commit (castCommit's fresh path).  Deliberately NOT
   clock-guarded: a voter whose own clock runs behind may still commit-vote
   after the global Expire tick — together with DeadlineVote this is the
   bounded-skew window (lift-model C11: clocks need not agree). *)
Vote(v) ==
    /\ v \in Voters \ Byzantine
    /\ v \notin down
    /\ ~HasVoteFace(v)
    /\ PromiseComplete(held[v])
    /\ ClassifyCurrent(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "C")}]
    /\ UNCHANGED <<decision, net, now, down>>

(* An honest un-voted voter past its deadline votes void — castCommit's
   expired path, enabled with or without a complete promise set. *)
DeadlineVote(v) ==
    /\ v \in Voters \ Byzantine
    /\ v \notin down
    /\ ~HasVoteFace(v)
    /\ now >= Expire
    /\ ClassifyCurrent(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "NC")}]
    /\ UNCHANGED <<decision, net, now, down>>

(* A byzantine participant signs BOTH promise faces and injects each into
   separate messages, so the two faces travel independently (shape of DSR's
   MaliciouslyHandleLiftProposal, Lifts.tla :450-487 — but nothing is forged:
   both faces bear b's own signer id). *)
ByzEquivocate(b) ==
    /\ b \in Byzantine \cap Participants
    /\ b \notin down
    /\ ~HasPromiseFace(b)
    /\ held' = [held EXCEPT ![b] = @ \cup {Sig(b, "P"), Sig(b, "NP")}]
    /\ net' = net (+) SetToBag(
           { [to |-> m, sigs |-> {Sig(b, "P")}]  : m \in Peers(b) } \cup
           { [to |-> m, sigs |-> {Sig(b, "NP")}] : m \in Peers(b) })
    /\ UNCHANGED <<decision, now, down>>

(* A byzantine voter may likewise emit both vote faces — mechanism for the
   voter-rule sweeps in follow-up work, gated off in the refusal-split config
   so the found witness is driven by promise equivocation alone. *)
ByzVoteEquivocate(b) ==
    /\ AllowVoteEquiv
    /\ b \in Byzantine \cap Voters
    /\ b \notin down
    /\ ~HasVoteFace(b)
    /\ held' = [held EXCEPT ![b] = @ \cup {Sig(b, "C"), Sig(b, "NC")}]
    /\ net' = net (+) SetToBag(
           { [to |-> m, sigs |-> {Sig(b, "C")}]  : m \in Peers(b) } \cup
           { [to |-> m, sigs |-> {Sig(b, "NC")}] : m \in Peers(b) })
    /\ UNCHANGED <<decision, now, down>>

(* Self-interested propagation: a node sends everything it holds to a peer.
   The two guards are sound state-space pruning, not protocol knowledge:
   delivering a message whose sigs the target already holds is a no-op under
   union-merge, and a duplicate in-flight copy adds nothing. *)
Push(n) ==
    /\ n \notin down
    /\ held[n] # {}
    /\ \E m \in Peers(n) :
        LET msg == [to |-> m, sigs |-> held[n]] IN
            /\ ~(held[n] \subseteq held[m])
            /\ ~BagIn(msg, net)
            /\ net' = net (+) SetToBag({msg})
    /\ UNCHANGED <<held, decision, now, down>>

(* Nondeterministic delivery: any in-flight message, in any order. *)
Deliver ==
    /\ \E msg \in BagToSet(net) :
        /\ msg.to \notin down
        /\ held' = [held EXCEPT ![msg.to] = @ \cup msg.sigs]
        /\ net' = net (-) SetToBag({msg})
    /\ UNCHANGED <<decision, now, down>>

(* Message loss, gated by AllowLoss. *)
Drop ==
    /\ AllowLoss
    /\ \E msg \in BagToSet(net) :
        net' = net (-) SetToBag({msg})
    /\ UNCHANGED <<held, decision, now, down>>

(* The release lock (releaseOnce :884-905): written once, from pending only —
   first finalisation wins; a later NP reaching held[n] never changes it.
   Restricted to honest nodes: a byzantine node's local "decision" is not a
   protocol output (it can claim anything), and the atomicity property is a
   claim about what the protocol does to nodes that follow it. *)
Finalize(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "pending"
    /\ ClassifyCurrent(held[n]) \in {"commit", "void"}
    /\ decision' = [decision EXCEPT ![n] = ClassifyCurrent(held[n])]
    /\ UNCHANGED <<held, net, now, down>>

(* A node from the Crashed set stops forever (mechanism for later configs). *)
Crash(n) ==
    /\ n \in Crashed \ down
    /\ down' = down \cup {n}
    /\ UNCHANGED <<held, decision, net, now>>

Tick ==
    /\ now < TimeLimit
    /\ now' = now + 1
    /\ UNCHANGED <<held, decision, net, down>>

Next ==
    \/ \E p \in Participants : Promise(p)
    \/ \E v \in Voters : Vote(v) \/ DeadlineVote(v)
    \/ \E b \in Byzantine : ByzEquivocate(b) \/ ByzVoteEquivocate(b)
    \/ \E n \in Nodes : Push(n) \/ Finalize(n) \/ Crash(n)
    \/ Deliver
    \/ Drop
    \/ Tick

Spec == Init /\ [][Next]_vars

--------------------------------------------------------------------------------

TypeInvariant ==
    /\ held \in [Nodes -> SUBSET Signature]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) : msg \in [to: Nodes, sigs: SUBSET Signature]
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed

(* docs/lift-model.md C8 (a lift's outcome is fixed and consistent across the
   whole chain) — the negation of a refusal split (R20's guarantee that a
   participant signing both a promise and a refusal can at worst stall the
   lift, not split it).  Asserted over the LOCKED decision, not over
   ClassifyCurrent(held): the steady state converges to all-void under the
   "neither" rule — the bug lives in the transient locked-commit state. *)
Atomicity ==
    ~ \E m, n \in Participants : decision[m] = "commit" /\ decision[n] = "void"

================================================================================
