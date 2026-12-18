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
(* The RefusalRule constant selects which classifier the actions use:      *)
(* "current" is ClassifyCurrent (the code as it runs today, any-NP->void   *)
(* checked first); "corrected" is ClassifyCorrected (lift-model R20/R23/   *)
(* R24: a refusal is grounds for voters to cancel, settlement only by a    *)
(* deciding majority); "commitwins" is ClassifyCommitWins (the candidate   *)
(* trial-settlement rule: commit checked first, a voter's C counts even    *)
(* when its NC is also seen, and void is PROVISIONAL — see Refinalize);    *)
(* "voidwins" is ClassifyVoidWins (13.487's MIRROR of commit-wins, built   *)
(* for comparison only: void checked first, permanent; commit provisional  *)
(* — see RefinalizeVoid).  A further candidate, "recovery" (13.488), is    *)
(* NOT a classifier arm: it is commit-wins plus an append-only             *)
(* recovery-chit layer, modelled additively in Recovery.tla (which EXTENDS *)
(* this module and adds the one variable recov); recovery configs set      *)
(* RefusalRule = "commitwins".                                             *)
(* Containment (the ContainN5 configs) and voter-rule                      *)
(* sweeps are checked configurations; liveness under fairness is LiveSpec  *)
(* and the Live* configs (PROPERTY Resolves; see the liveness section).    *)
(* The mechanisms those need — referee (non-participant) voters, crashed   *)
(* nodes, message loss, deadline voting — exist here even where a checked  *)
(* configuration keeps them quiescent.                                     *)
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
    CommitNeed, \* # of distinct commit votes (over Voters) that settles commit
    VoidNeed,   \* # of distinct void  votes (over Voters) that settles void
    TimeLimit,  \* global tick horizon
    Expire,     \* the deadline tick: at/after it un-voted voters may vote NC
    AllowLoss,  \* TRUE enables the message-drop action
    AllowVoteEquiv, \* TRUE enables byzantine VOTE equivocation (C and NC)
    RefusalRule,    \* "current" | "corrected" | "commitwins" | "voidwins":
                    \* which classifier the actions use (and whether
                    \* Refinalize / RefinalizeVoid is enabled)
    AllowHonestRefuse, \* TRUE enables the HonestRefuse action (R21 / abort)
    NetGC           \* TRUE drops in-flight messages made redundant by a
                    \* delivery (a state-space optimisation; see Deliver)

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

(* Two absolute vote counts, one per side, free of any strict-majority floor:
   a side settles when its distinct-voter tally reaches the side's count.
   Each is in 1..V (V = Cardinality(Voters)): a side reaches unanimity at = V,
   and neither may be 0 — a "majority of zero" would settle nothing (the
   CorrectedSoleReferee degenerate-referee finding).  The counts are a strict
   generalisation of the old symmetric fraction-plus-floor strict majority
   (settlesUnder): set CommitNeed = VoidNeed = floor(V/2)+1 to reproduce it
   exactly.  They can also express rules settlesUnder (discovery/types.ts)
   cannot — asymmetric (CommitNeed # VoidNeed), or sub-majority (e.g. 2 over
   4 voters), which the voting-rules sweep needs.  NO strict-majority floor
   is ASSUMEd. *)
ASSUME CommitNeed \in 1..Cardinality(Voters)
ASSUME VoidNeed   \in 1..Cardinality(Voters)

ASSUME TimeLimit \in Nat
ASSUME Expire \in Nat
ASSUME AllowLoss \in BOOLEAN
ASSUME AllowVoteEquiv \in BOOLEAN
ASSUME RefusalRule \in {"current", "corrected", "commitwins", "voidwins"}
ASSUME AllowHonestRefuse \in BOOLEAN
ASSUME NetGC \in BOOLEAN

--------------------------------------------------------------------------------

(* Message reachability: route-adjacent participants exchange messages over
   their tally link; a polyline's two ends exchange messages over the closing
   payee->payer path; a referee is reachable to and from every node (voters
   are named in the record topology and every member pushes/pulls to them). *)
CycleEdges == UNION { { <<c[i], c[NextIndexIn(i, c)]>> : i \in DOMAIN c } : c \in Cycles }
PolyEdges  == UNION { { <<p[i], p[i + 1]>> : i \in 1..(Len(p) - 1) } : p \in Polylines }
PolyClosing == { <<p[Len(p)], p[1]>> : p \in Polylines }
MsgEdges == CycleEdges \cup PolyEdges \cup PolyClosing

(* The TALLY edges: route adjacencies that are real tallies — one shared
   record either partner may finalise (tallynet design.md principle 3).  The
   polyline CLOSING link is a payee->payer message path, not a tally, so it
   is excluded.  Unordered pairs: the tally is one record, not two ends. *)
TallyEdges == { {d[1], d[2]} : d \in (CycleEdges \cup PolyEdges) }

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
    down,     \* the subset of Crashed that has actually crashed
    edge      \* [TallyEdges -> {"pending","commit","void"}]: each shared
              \* tally record, settled ONCE by whichever endpoint finalises
              \* first.  A pure observer: written only in Finalize, gates
              \* no action.

vars == <<held, decision, net, now, down, edge>>

--------------------------------------------------------------------------------
(* The settlement classifiers.  Actions go through the Classify indirection *)
(* (selected by RefusalRule); ClassifyCurrent is the under-test reference.  *)
(* ClassifyCurrent mirrors getRecordState's TERMINAL outcomes in its exact  *)
(* order (the ordering is load-bearing):                                    *)
(*   1. any NP among the promises -> void, checked first        (:657-659)  *)
(*   2. void majority -> void, even on an incomplete promise set (:689)     *)
(*   3. promise set complete /\ commit majority -> commit        (:713-717) *)
(*   4. else pending.                                                       *)
(* The settle test is a count threshold, SettlesCommit/SettlesVoid: a side  *)
(* settles when its distinct-voter tally reaches the side's absolute count   *)
(* (CommitNeed / VoidNeed).  Symmetric counts (= floor(V/2)+1) reproduce the *)
(* old settlesUnder strict majority (discovery/types.ts :182-184) exactly.   *)
(* Under asymmetry (CommitNeed # VoidNeed) a held set could satisfy BOTH     *)
(* sides at once (only when the rule fails to keep them disjoint); both      *)
(* classifiers check void FIRST, so such a node locks void — a modelling     *)
(* choice, not a protocol claim.  A split between two NODES (Atomicity), not *)
(* which branch one node takes, is what a bad rule is caught by.             *)
(* Under equivocation = "neither" a voter holding both C and NC is counted  *)
(* in NEITHER tally, but its weight STAYS in the total (:685-691, :714):    *)
(* set-difference on the counts, Cardinality(Voters) unchanged.             *)
--------------------------------------------------------------------------------

SettlesCommit(count) == count >= CommitNeed
SettlesVoid(count)   == count >= VoidNeed

Cset(H)  == { s.signer : s \in { x \in H : x.face = "C"  /\ x.signer \in Voters } }
NCset(H) == { s.signer : s \in { x \in H : x.face = "NC" /\ x.signer \in Voters } }
Equiv(H) == Cset(H) \cap NCset(H)
CommitCount(H) == Cardinality(Cset(H) \ Equiv(H))
VoidCount(H)   == Cardinality(NCset(H) \ Equiv(H))

PromiseComplete(H) == \A p \in Participants : Sig(p, "P") \in H

ClassifyCurrent(H) ==
    IF \E s \in H : s.face = "NP"                              THEN "void"
    ELSE IF SettlesVoid(VoidCount(H))                          THEN "void"
    ELSE IF PromiseComplete(H) /\ SettlesCommit(CommitCount(H)) THEN "commit"
    ELSE "pending"

(* The CORRECTED rule (lift-model R20/R23/R24; tallynet design.md principle 3
   and "the voter model"): ClassifyCurrent minus the any-NP clause.  A refusal
   is grounds for the VOTERS to cancel (see RefuseVote), never a node-level
   settlement by itself; settlement is only by a deciding majority. *)
ClassifyCorrected(H) ==
    IF SettlesVoid(VoidCount(H))                              THEN "void"
    ELSE IF PromiseComplete(H) /\ SettlesCommit(CommitCount(H)) THEN "commit"
    ELSE "pending"

(* The COMMIT-WINS rule (plan 13.487; lift-model R25/R26: a deciding commit
   block proves itself no matter who delivered it, and either tally partner
   may record it).  Three deltas from ClassifyCorrected:
     - commit is checked FIRST;
     - a voter's C counts for commit even when its NC is also seen, and its
       NC counts for void only while no C from it is seen (per-voter, C
       beats NC) — so the counts are NOT the "neither" set-difference pair;
     - void is PROVISIONAL: the Refinalize action (below) re-locks a
       void-decided node to commit when its held set later classifies
       commit.  Commit stays permanent (CommitStable, below). *)
CommitCountCW(H) == Cardinality(Cset(H))                 \* C wins: equivocator's C counts
VoidCountCW(H)   == Cardinality(NCset(H) \ Cset(H))      \* NC counts only while no C from same voter

ClassifyCommitWins(H) ==
    IF PromiseComplete(H) /\ SettlesCommit(CommitCountCW(H)) THEN "commit"
    ELSE IF SettlesVoid(VoidCountCW(H))                      THEN "void"
    ELSE "pending"

(* The VOID-WINS rule (13.487): the exact MIRROR of commit-wins on the vote
   layer, built so the two finality choices can be compared on evidence.
   The duality is the swap C <-> NC, commit <-> void, CommitNeed <-> VoidNeed
   applied to ClassifyCommitWins and Refinalize: void is checked FIRST, a
   voter's NC counts for void even when its C is also seen, its C counts for
   commit only while no NC from it is seen, and COMMIT is provisional — the
   RefinalizeVoid action re-locks a commit-decided node to void when a void
   proof (a deciding NC count — votes prove themselves just as a commit
   block does) reaches it.  The duality is NOT total: PromiseComplete stays
   attached to the commit side in both rules (void never needed promises —
   it is the abort direction), so results driven by the PROMISE layer (NP,
   incomplete promise sets) do not map under the swap; every vote-layer
   result does.  Comparison mechanism only — no code or design doc proposes
   this rule. *)
VoidCountVW(H)   == Cardinality(NCset(H))                \* NC wins: equivocator's NC counts
CommitCountVW(H) == Cardinality(Cset(H) \ NCset(H))      \* C counts only while no NC from same voter

ClassifyVoidWins(H) ==
    IF SettlesVoid(VoidCountVW(H))                            THEN "void"
    ELSE IF PromiseComplete(H) /\ SettlesCommit(CommitCountVW(H)) THEN "commit"
    ELSE "pending"

Classify(H) == CASE RefusalRule = "current"    -> ClassifyCurrent(H)
                 [] RefusalRule = "corrected"  -> ClassifyCorrected(H)
                 [] RefusalRule = "commitwins" -> ClassifyCommitWins(H)
                 [] RefusalRule = "voidwins"   -> ClassifyVoidWins(H)

(* Delivery observer (13.47): n holds a deciding signature block — enough to
   settle on its own (docs/lift-model.md R26: the block proves itself, usable
   no matter who delivered it).  Read by the SettlementDelivery configs; no
   existing config references it, and it gates nothing. *)
HoldsOutcome(n) == Classify(held[n]) \in {"commit", "void"}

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
    /\ edge = [e \in TallyEdges |-> "pending"]

(* An honest participant signs its promise (at most one promise face ever). *)
Promise(p) ==
    /\ p \in Participants \ Byzantine
    /\ p \notin down
    /\ ~HasPromiseFace(p)
    /\ held' = [held EXCEPT ![p] = @ \cup {Sig(p, "P")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* An honest participant may REFUSE instead of promising — lift-model R21
   ("a participant may refuse at any time before it promises").  This is
   also the originator's abort (design.md: abort signs the originator's NP
   only on a record it seeded without having promised) — the model does not
   single out the originator; signing NP before any P IS the abort.  Like
   Promise it only mutates held and relies on Push to propagate. *)
HonestRefuse(p) ==
    /\ AllowHonestRefuse
    /\ p \in Participants \ Byzantine
    /\ p \notin down
    /\ ~HasPromiseFace(p)                 \* at most one promise face ever
    /\ held' = [held EXCEPT ![p] = @ \cup {Sig(p, "NP")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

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
    /\ Classify(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "C")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* An honest un-voted voter past its deadline votes void — castCommit's
   expired path, enabled with or without a complete promise set. *)
DeadlineVote(v) ==
    /\ v \in Voters \ Byzantine
    /\ v \notin down
    /\ ~HasVoteFace(v)
    /\ now >= Expire
    /\ Classify(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "NC")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* An honest voter holding a refusal that has NOT yet seen the complete
   promise set votes void — lift-model R20's honest-voter behaviour.  Enabled
   under BOTH rules (it is voter behaviour, independent of the node
   classifier); it is what lets the corrected rule reach a void MAJORITY from
   refusals, since ClassifyCorrected no longer voids on a lone NP. *)
RefuseVote(v) ==
    /\ v \in Voters \ Byzantine
    /\ v \notin down
    /\ ~HasVoteFace(v)
    /\ \E s \in held[v] : s.face = "NP"   \* holds a refusal (only participants sign NP)
    /\ ~PromiseComplete(held[v])          \* "has not yet seen the complete promise set" (R20)
    /\ Classify(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "NC")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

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
    /\ UNCHANGED <<decision, now, down, edge>>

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
    /\ UNCHANGED <<decision, now, down, edge>>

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
    /\ UNCHANGED <<held, decision, now, down, edge>>

(* Message GC, gated by NetGC (a state-space optimisation, FALSE by default
   so a config reproduces 13.1's exact reachable states).  Drops every
   in-flight message whose sigs the target already holds.  SOUND for the
   checked invariants: delivering such a message is a held-no-op under
   union-merge, and its only other effect — blocking an identical re-Push via
   Push's ~BagIn dedup guard — is vacuous: a Push(n) blocked by that message
   has msg.sigs = held[n], and redundancy (held[n] \subseteq held[to]) means
   Push's own ~(held[n] \subseteq held[m]) guard fails anyway.  So the reachable
   projections of <<held, decision, edge, now, down>> — everything the
   invariants read — are identical with GC on or off; only the protocol-
   irrelevant lingering of stale subset messages in net is collapsed. *)
GCed(b, h) ==
    LET keep == { m \in BagToSet(b) : ~(m.sigs \subseteq h[m.to]) }
    IN [m \in keep |-> b[m]]

(* Nondeterministic delivery: any in-flight message, in any order. *)
Deliver ==
    /\ \E msg \in BagToSet(net) :
        /\ msg.to \notin down
        /\ held' = [held EXCEPT ![msg.to] = @ \cup msg.sigs]
        /\ net' = IF NetGC THEN GCed(net (-) SetToBag({msg}), held')
                           ELSE net (-) SetToBag({msg})
    /\ UNCHANGED <<decision, now, down, edge>>

(* Message loss, gated by AllowLoss. *)
Drop ==
    /\ AllowLoss
    /\ \E msg \in BagToSet(net) :
        net' = net (-) SetToBag({msg})
    /\ UNCHANGED <<held, decision, now, down, edge>>

(* The release lock (releaseOnce :884-905): written once, from pending only —
   first finalisation wins; a later NP reaching held[n] never changes it.
   Restricted to honest nodes: a byzantine node's local "decision" is not a
   protocol output (it can claim anything), and the atomicity property is a
   claim about what the protocol does to nodes that follow it.
   The edge write is folded in so it is atomic with the node lock: each
   still-pending incident tally edge takes n's decision — the shared record
   is settled ONCE, by whichever endpoint finalises first. *)
Finalize(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "pending"
    /\ Classify(held[n]) \in {"commit", "void"}
    /\ decision' = [decision EXCEPT ![n] = Classify(held[n])]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] = "pending" THEN Classify(held[n]) ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

(* Commit-wins only: VOID IS PROVISIONAL.  A node that locked void re-locks
   commit when its held set later classifies commit (it now holds a deciding
   commit block — the proof binds it, lift-model R25/R26).  This is the ONLY
   un-freeze in the model, and it is void->commit only: commit stays
   permanent (CommitStable), and Finalize is untouched (first-wins, from
   pending only), so the "current"/"corrected" configs are byte-identical in
   effect — under them the first conjunct is false and this action never
   fires.  The edge update flips n's incident non-commit edges (pending OR
   void) to commit and leaves an already-committed edge alone: "commit wins"
   at the shared tally record too — either partner may present the proof,
   and a racing commit already on the record is never re-written.
   The recovery candidate (13.488, Recovery.tla) builds on this rule
   unchanged: its reversals live in a separate append-only recov layer
   over the VALUE of a committed chit, never in decision/edge. *)
Refinalize(n) ==
    /\ RefusalRule = "commitwins"
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "void"
    /\ Classify(held[n]) = "commit"
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "commit" THEN "commit" ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

(* Void-wins only: COMMIT IS PROVISIONAL — Refinalize's exact mirror
   (commit <-> void swapped throughout).  Strictly commit->void, guarded on
   RefusalRule = "voidwins", so it is vacuous under the other three rules
   and every existing config is byte-identical in effect.  The edge update
   flips n's incident non-void edges to void and leaves an already-void
   edge alone ("void wins" at the shared record; a racing void is never
   re-written — VoidStable / EdgeNoClobber's dual). *)
RefinalizeVoid(n) ==
    /\ RefusalRule = "voidwins"
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "commit"
    /\ Classify(held[n]) = "void"
    /\ decision' = [decision EXCEPT ![n] = "void"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "void" THEN "void" ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

(* A node from the Crashed set stops forever (mechanism for later configs). *)
Crash(n) ==
    /\ n \in Crashed \ down
    /\ down' = down \cup {n}
    /\ UNCHANGED <<held, decision, net, now, edge>>

Tick ==
    /\ now < TimeLimit
    /\ now' = now + 1
    /\ UNCHANGED <<held, decision, net, down, edge>>

Next ==
    \/ \E p \in Participants : Promise(p) \/ HonestRefuse(p)
    \/ \E v \in Voters : Vote(v) \/ DeadlineVote(v) \/ RefuseVote(v)
    \/ \E b \in Byzantine : ByzEquivocate(b) \/ ByzVoteEquivocate(b)
    \/ \E n \in Nodes : Push(n) \/ Finalize(n) \/ Refinalize(n) \/ RefinalizeVoid(n) \/ Crash(n)
    \/ Deliver
    \/ Drop
    \/ Tick

Spec == Init /\ [][Next]_vars

--------------------------------------------------------------------------------
(* Liveness (13.46).  Everything below is ADDITIVE: Spec, Next, vars and    *)
(* every invariant above are untouched, and every safety config keeps using *)
(* Spec.  LiveSpec = Spec + Fairness, so LiveSpec refines Spec and the      *)
(* safety results carry over unchanged.                                     *)
--------------------------------------------------------------------------------

(* Deliver, parameterised by TARGET, so fairness can be stated per target:
   WF on "some message reaches m" forces a persistently-waiting honest node
   to receive.  A genuine sub-case of Deliver (same guard, same effect,
   msg.to pinned to m), used ONLY to state Fairness — it is NOT a new Next
   disjunct.  Per-target weak fairness suffices to drain every needed
   message to every honest node: held sets only GROW, Push re-offers the
   full held set whenever a peer lacks it, and the signature set is finite,
   so there are finitely many distinct messages.  A single WF_vars(Deliver)
   would be too weak — one message could starve while another is served
   forever. *)
DeliverTo(m) ==
    /\ \E msg \in BagToSet(net) :
        /\ msg.to = m
        /\ m \notin down
        /\ held' = [held EXCEPT ![m] = @ \cup msg.sigs]
        /\ net' = IF NetGC THEN GCed(net (-) SetToBag({msg}), held')
                           ELSE net (-) SetToBag({msg})
    /\ UNCHANGED <<decision, now, down, edge>>

(* Fairness only on HONEST actions and on delivery TO honest nodes.
   Byzantine nodes get NO fairness — a byzantine voter is free to stay
   silent forever, which is exactly the lift-model C13 "votes cast cannot
   reach a deciding majority" case the Live break configs exercise; placing
   fairness on ByzEquivocate/ByzVoteEquivocate would force byzantine action
   and mis-witness those cases.  WF_vars(Tick) forces the clock up to
   TimeLimit so DeadlineVote becomes enabled; Tick self-disables at
   TimeLimit, so weak fairness is satisfiable (only required while
   enabled) — every live config must keep TimeLimit >= Expire or
   DeadlineVote never fires.  WF_vars(Finalize(n)) is required: without it
   a node could reach a decidable held set and never lock (a false
   liveness failure).  WF_vars(Refinalize(n)) is its commit-wins
   counterpart — a void-locked node holding a commit proof eventually
   re-locks; under "current"/"corrected" Refinalize is never enabled, so
   the conjunct is vacuous and LiveSpec is unchanged for existing live
   configs.  WF_vars(RefinalizeVoid(n)) is the "voidwins" mirror, vacuous
   under the other three rules for the same reason. *)
Fairness ==
    /\ \A p \in Participants \ Byzantine : WF_vars(Promise(p))
    /\ \A v \in Voters \ Byzantine :
           WF_vars(Vote(v)) /\ WF_vars(DeadlineVote(v)) /\ WF_vars(RefuseVote(v))
    /\ \A n \in Honest : WF_vars(Push(n)) /\ WF_vars(Finalize(n)) /\ WF_vars(Refinalize(n))
                             /\ WF_vars(RefinalizeVoid(n))
    /\ \A m \in Honest : WF_vars(DeliverTo(m))
    /\ WF_vars(Tick)

LiveSpec == Init /\ [][Next]_vars /\ Fairness

HonestParticipants == Participants \ Byzantine

(* docs/lift-model.md C13, positive half: every honest participant
   eventually finalises (commit or void).  A plain <> over a
   stuttering-insensitive state predicate; decisions never un-lock
   (Finalize writes from "pending" only), so once reached it stays.
   Checked under LiveSpec:
   - holds where a deciding majority is always reachable (LiveResolve,
     LiveResolveRace);
   - must FAIL — the lasso is the witness, not a bug — in exactly C13's
     excluded cases: a silent deciding voter set (LiveBreakSilent) and an
     honest deadline-race stalemate under a hardened rule (LiveStalemate).
   LIVENESS CONFIGS MUST NOT USE ANY CONSTRAINT (ExploreFrontier): a state
   constraint cuts the graph TLC runs its liveness SCC search over, which
   can both miss real counterexamples and report spurious ones.  Bound the
   space by the finite signature set + TimeLimit alone, and do not enable
   AllowLoss (no retransmit is modelled, so unbounded loss defeats fair
   delivery for a modelling reason, not a protocol one). *)
Resolves == <>(\A p \in HonestParticipants : decision[p] # "pending")

--------------------------------------------------------------------------------
(* Commit-wins properties (13.486).  Additive: nothing above references    *)
(* them, and no existing config checks them.                               *)
--------------------------------------------------------------------------------

(* COMMIT IS PERMANENT, for any number of equivocators and under all three
   rules: Finalize writes from pending only, Refinalize is void->commit
   only, and nothing else writes decision.  An ACTION property (a reversal
   is a two-state event, invisible to any state invariant), checked during
   state generation — valid under -simulate as well as BFS, and needing no
   SCC search and no state constraint. *)
CommitStep   == \A n \in Honest : decision[n] = "commit" => decision'[n] = "commit"
CommitStable == [][CommitStep]_vars

(* n's own held set classifies commit — n holds a self-proving deciding
   commit block (lift-model R25/R26).  STABLE once true under commit-wins:
   held only grows, PromiseComplete is monotone, Cset only grows (so
   CommitCountCW only grows), and ClassifyCommitWins checks commit FIRST —
   no later signature can un-classify the set.  That stability is what
   makes ConvergesCommit's antecedent well-posed. *)
HoldsCommitProof(n) == Classify(held[n]) = "commit"

(* THE SPLIT HEALS (commit-wins convergence): once ANY honest node holds a
   commit proof, every honest participant eventually locks commit — a
   void-locked party re-locks via Refinalize when the proof reaches it.
   A leads-to over LiveSpec: fair Push re-offers the growing held set, fair
   DeliverTo drains it to every honest node, and fair Finalize/Refinalize
   lock the result.  Liveness discipline applies (model-checking mode only,
   NO state constraint) — and note ExploreFrontier's soundness argument does
   NOT survive commit-wins even for safety runs: a void-decided node still
   has a live Refinalize, so "all honest nodes decided" is not a frontier. *)
ConvergesCommit ==
    (\E p \in Honest : HoldsCommitProof(p)) ~> (\A p \in HonestParticipants : decision[p] = "commit")

(* Vacuity probe for the commit-wins configs (deliberately FALSE
   "invariant", same convention as the per-config Probe* operators —
   generic here because the flip is topology-independent): checked from a
   scratch .cfg under Spec in -simulate, its VIOLATION witnesses a state
   where Refinalize is enabled — an honest node locked void while its held
   set now classifies commit.  A green CommitStable/ConvergesCommit verdict
   is meaningful only alongside this witness. *)
ProbeNoFlip == ~(\E n \in Honest : decision[n] = "void" /\ Classify(held[n]) = "commit")

--------------------------------------------------------------------------------
(* Void-wins mirror properties (13.487).  Additive, the exact duals of the  *)
(* commit-wins block above under the swap C <-> NC, commit <-> void,        *)
(* CommitNeed <-> VoidNeed; only VoidWins* configs reference them.          *)
--------------------------------------------------------------------------------

(* VOID IS PERMANENT under void-wins: Finalize writes from pending only,
   RefinalizeVoid is commit->void only, Refinalize is disabled (its guard
   names "commitwins"), and nothing else writes decision.  CommitStable's
   dual; under "voidwins" CommitStable itself is expected to FAIL — the
   reversal of a commit is the rule's point. *)
VoidStep   == \A n \in Honest : decision[n] = "void" => decision'[n] = "void"
VoidStable == [][VoidStep]_vars

(* n's own held set classifies void — n holds a self-proving deciding void
   block (a deciding NC count; votes prove themselves just as a commit
   block does).  STABLE once true under void-wins: held only grows, NCset
   only grows (so VoidCountVW only grows), and ClassifyVoidWins checks void
   FIRST — the dual of HoldsCommitProof's stability argument. *)
HoldsVoidProof(n) == Classify(held[n]) = "void"

(* THE SPLIT HEALS TO VOID (void-wins convergence): ConvergesCommit's
   mirror — once any honest node holds a void proof, every honest
   participant eventually locks void.  Same liveness discipline
   (model-checking mode only, NO state constraint; ExploreFrontier is
   unsound under void-wins for the mirrored reason — a commit-decided node
   still has a live RefinalizeVoid). *)
ConvergesVoid ==
    (\E p \in Honest : HoldsVoidProof(p)) ~> (\A p \in HonestParticipants : decision[p] = "void")

(* VoidSafety's dual: a commit lock is legitimate only if CommitNeed
   distinct voters cast C.  Counted over Cset (voters that signed C), not
   Cset \ NCset, for the same reason VoidSafety counts NCset: a
   later-arriving equivocating NC cannot retroactively invalidate a
   decision that WAS a deciding commit count when it locked (Cset only
   grows; SettlesCommit is upward-closed).  Expected to hold under ALL
   FOUR rules — every classifier's commit arm requires SettlesCommit over
   a subset of Cset — but only the void-wins configs check it (under the
   other rules VoidSafety was the side at risk). *)
CommitSafety ==
    \A n \in Honest : decision[n] = "commit" => SettlesCommit(Cardinality(Cset(held[n])))

(* ProbeNoFlip's mirror (deliberately FALSE "invariant"): its VIOLATION
   witnesses a state where RefinalizeVoid is enabled — an honest node
   locked commit while its held set now classifies void.  A green
   VoidStable/ConvergesVoid verdict is meaningful only alongside it. *)
ProbeNoVoidFlip == ~(\E n \in Honest : decision[n] = "commit" /\ Classify(held[n]) = "void")

--------------------------------------------------------------------------------

TypeInvariant ==
    /\ held \in [Nodes -> SUBSET Signature]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) : msg \in [to: Nodes, sigs: SUBSET Signature]
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed
    /\ edge \in [TallyEdges -> {"pending", "commit", "void"}]

(* docs/lift-model.md C8 (a lift's outcome is fixed and consistent across the
   whole chain) — the negation of a refusal split (R20's guarantee that a
   participant signing both a promise and a refusal can at worst stall the
   lift, not split it).  Asserted over the LOCKED decision, not over
   Classify(held): the steady state converges to all-void under the
   "neither" rule — the bug lives in the transient locked-commit state. *)
Atomicity ==
    ~ \E m, n \in Participants : decision[m] = "commit" /\ decision[n] = "void"

(* C8 at tally-edge granularity + C5 (harm contained to a direct partner's
   edge).  Once an edge is settled and an endpoint has locked, they agree —
   the shared record is one value.  Under the current rule's refusal split,
   edge {A,B} is set by whichever of A/B locks first, and the other endpoint
   then locks the opposite outcome -> violated.  13.3 (containment) builds on
   the edge variable. *)
EdgeAtomicity ==
    \A e \in TallyEdges : \A n \in e :
        (n \in Honest /\ edge[e] # "pending" /\ decision[n] # "pending") => edge[e] = decision[n]

(* The byzantine node(s) and their direct tally partners — the neighbourhood
   docs/lift-model.md C5 says harm may fall on (a byzantine node's own edges
   and its immediate partners').  VACUITY TRAP: on a ring of N <= 4 EVERY
   node is in this neighbourhood of a single byzantine node, so the
   containment invariants below pass vacuously there — they separate from
   Atomicity/EdgeAtomicity only once the topology carries an edge REMOTE
   from every byzantine node (N >= 5 ring; see the ContainN5* configs). *)
ByzNbhd == Byzantine \cup { n \in Nodes : \E b \in Byzantine : {n, b} \in TallyEdges }

(* C5: a split (two honest nodes locking opposite outcomes) never reaches a
   node outside the byzantine neighbourhood.  Strictly WEAKER than
   Atomicity: it tolerates a split as long as both locking nodes are
   byzantine-adjacent, and only fails when harm propagates to a REMOTE
   honest party.  C6 (a deciding voter majority may STALL the lift for every
   participant) does not weaken this: a stall is pending, not a split, so it
   leaves Containment untouched — Containment forbids inconsistent LOCKS,
   not pending state. *)
Containment ==
    ~ \E m, n \in Honest :
        /\ decision[m] = "commit"
        /\ decision[n] = "void"
        /\ (m \notin ByzNbhd \/ n \notin ByzNbhd)

(* The tally edges remote from every byzantine node: both endpoints outside
   ByzNbhd.  Empty on N <= 4 rings with one byzantine node (the vacuity trap
   above); TLC evaluates it per state, so a config's module comment should
   pin the expected value for its topology. *)
RemoteEdges == { e \in TallyEdges : \A n \in e : n \notin ByzNbhd }

(* C5 at tally-edge granularity — the shared-record view, parallel to
   EdgeAtomicity but restricted to the remote edges, so a violation names
   the exact remote edge the harm reached. *)
EdgeContainment ==
    \A e \in RemoteEdges : \A n \in e :
        (n \in Honest /\ edge[e] # "pending" /\ decision[n] # "pending") => edge[e] = decision[n]

(* R20/R24 and design.md "the voter model": settlement only by a deciding
   count of votes.  A void lock is legitimate only if VoidNeed distinct
   voters cast NC.  Counted over NCset (voters that signed NC), NOT
   NCset \ Equiv, so a later-arriving equivocating C that moves a voter into
   Equiv (lowering the live "neither" VoidCount) cannot retroactively
   invalidate a decision that WAS a deciding void count when it locked (NCset
   only grows; SettlesVoid is upward-closed, and
   SettlesVoid(VoidCount) => SettlesVoid(Cardinality(NCset))).  Under the
   current rule a node voids via the any-NP clause with NCset = {} ->
   SettlesVoid(0) = FALSE (VoidNeed >= 1) -> violated. *)
VoidSafety ==
    \A n \in Honest : decision[n] = "void" => SettlesVoid(Cardinality(NCset(held[n])))

================================================================================
