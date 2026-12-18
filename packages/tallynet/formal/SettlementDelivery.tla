-------------------------- MODULE SettlementDelivery --------------------------
(***************************************************************************)
(* Directional, TIERED delivery refinement of Settlement.tla — the three   *)
(* ways a finished lift's result travels back to the parties,              *)
(* docs/lift-model.md § Spreading the result (R26-R32):                    *)
(*                                                                         *)
(*   R27 bound to propagate (self-interest): the result flows ONE          *)
(*       direction around the chain, from each party to the partner that   *)
(*       gave it value — DPush over the directed ResultEdges, replacing    *)
(*       Settlement's broadcast Push.                                      *)
(*   R28 obliged to answer (role): an honest third-party voter (referee)   *)
(*       answers anyone on the lift who asks — Pull, mirroring             *)
(*       fetchOutcome/serveRecord (tallynet docs/design.md § Record        *)
(*       availability).                                                    *)
(*   R32 may answer (contact point): a member that published a reachable   *)
(*       address can be pushed to AND pulled from by any record holder —   *)
(*       ContactPoints appears in both DPushTargets and Pull's answerer    *)
(*       set (design.md § Contact points).                                 *)
(*                                                                         *)
(* Settlement's broadcast Push is a sound over-approximation for the       *)
(* safety invariants (any peer, so strictly more reachable deliveries),    *)
(* but it cannot model a silent node breaking the propagation circuit —    *)
(* R31, the claim the DeliverSilent* configs observe.  Everything here is  *)
(* ADDITIVE: Settlement.tla, its Spec/Next and every existing config are   *)
(* untouched; the actions below reuse Settlement's state variables, and    *)
(* DNext imports Settlement's actions unchanged, swapping DPush for Push   *)
(* and adding Pull.                                                        *)
(*                                                                         *)
(* REFEREES ARE NOT DPush TARGETS.  In Settlement, Peers(n) makes every    *)
(* referee reachable to and from everyone, so the broadcast Push feeds     *)
(* referees automatically.  Here a referee receives record material only   *)
(* if it is also a contact point — mirroring design.md: "a voter-only      *)
(* referee rides no tally link", it is reached at its published address,   *)
(* and "for the single-non-cooperating-member guarantee ... the            *)
(* originator and every voter must publish a contact point".  The          *)
(* DeliverSilentReferee config therefore puts its referee in               *)
(* ContactPoints; the R28 tier it tests is the ANSWER (the pull from the   *)
(* referee), the contact point is only how the referee was fed.            *)
(*                                                                         *)
(* NOTE: ByzEquivocate/ByzVoteEquivocate still inject over Peers(b) (the   *)
(* broadcast reach).  The DeliverSilent* configs keep Byzantine = {}, so   *)
(* both are quiescent here; a future byzantine-under-tiered-delivery       *)
(* config must first decide what injection reach a byzantine node gets.    *)
(***************************************************************************)

EXTENDS Settlement

CONSTANTS
    ResultEdges,   \* directed <<from, to>> pairs: the self-interest
                   \* propagation direction (R27) — ONE orientation of the
                   \* route, from each party to the partner that gave it
                   \* value (the companion module documents which)
    ContactPoints, \* SUBSET Nodes: members that published a reachable
                   \* address in the proposal (R32)
    AllowPull      \* TRUE enables the referee/contact-point answer (R28/R32)

ASSUME ResultEdges \subseteq (Nodes \X Nodes)
ASSUME ContactPoints \subseteq Nodes
ASSUME AllowPull \in BOOLEAN

(* Who a self-interested node sends to: its ResultEdges successor(s) — the
   partner that gave it value, where recording the result serves n's own
   interest (R27) — plus every published contact point (the R32 courtesy
   push; a contact point is reachable BOTH ways, pushed to here and pulled
   from in Pull).  A node is never its own target (the \ {n} guards), and
   referees are NOT targets unless they are also contact points (module
   comment above). *)
DPushTargets(n) == { m \in Nodes \ {n} : <<n, m>> \in ResultEdges }
                       \cup (ContactPoints \ {n})

(* Directional self-interest push (R27): n sends everything it holds, but
   only to a DPushTargets(n) member — so DPush can, by construction, never
   enqueue a message to a node outside DPushTargets(n).  Deliver is
   unchanged and still delivers ANY in-flight message (the wire stays
   nondeterministic); the tier restricts who a node chooses to SEND to.
   Same dedup/subset guards as Settlement's Push — sound state-space
   pruning, not protocol knowledge. *)
DPush(n) ==
    /\ n \notin down
    /\ held[n] # {}
    /\ \E m \in DPushTargets(n) :
        LET msg == [to |-> m, sigs |-> held[n]] IN
            /\ ~(held[n] \subseteq held[m])
            /\ ~BagIn(msg, net)
            /\ net' = net (+) SetToBag({msg})
    /\ UNCHANGED <<held, decision, now, down, edge>>

(* The R28/R32 pull: n fetches a reachable answerer's merged copy and
   unions it in — fetchOutcome/serveRecord (design.md § Record
   availability; "union merge is idempotent, so a pull is always safe").
   Answerers are the referees (obliged to answer, R28) and the published
   contact points (committed to answer, R32).  Synchronous — no net
   message, mirroring fetchOutcome's request/reply.  The subset guard
   keeps a redundant re-pull non-stuttering; idempotence would make it a
   held-no-op anyway. *)
Pull(n) ==
    /\ AllowPull
    /\ n \notin down
    /\ \E a \in (Referees \cup ContactPoints) \ {n} :
        /\ a \notin down
        /\ ~(held[a] \subseteq held[n])
        /\ held' = [held EXCEPT ![n] = @ \cup held[a]]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* The delivery Next: Settlement's actions imported unchanged, with the
   directional DPush in place of the broadcast Push, plus Pull. *)
DNext ==
    \/ \E p \in Participants : Promise(p) \/ HonestRefuse(p)
    \/ \E v \in Voters : Vote(v) \/ DeadlineVote(v) \/ RefuseVote(v)
    \/ \E b \in Byzantine : ByzEquivocate(b) \/ ByzVoteEquivocate(b)
    \/ \E n \in Nodes : DPush(n) \/ Pull(n) \/ Finalize(n) \/ Crash(n)
    \/ Deliver
    \/ Drop
    \/ Tick

DSpec == Init /\ [][DNext]_vars

(* Scope limit: DSpec is SAFETY + reachability only.  The always-eventually
   strengthening ("the remote party ALWAYS eventually obtains the outcome
   under fairness") is liveness; it needs the 13.46 discipline (tiny,
   constraint-free exhaustive graphs) and would also need the recovery-loop
   retransmit driver (design.md § Record availability, onRecoveryTick),
   which this model does not include — recorded as a limit in README.md
   § Findings, not attempted here. *)

================================================================================
