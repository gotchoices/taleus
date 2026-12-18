------------------------------- MODULE SeqSign --------------------------------
(***************************************************************************)
(* MODEL B (lift-rules.md Appendix A10, "Sequential signing around the     *)
(* circle"): each participant signs over the signatures before it, so its  *)
(* vote has ONE SLOT; every participant must sign.  The commit decider is  *)
(* chain(link) complete — a link at every slot, each extending the         *)
(* previous — replacing the vote classifier entirely.                      *)
(*                                                                         *)
(* FACT ENCODING.  A link is a signed fact living INSIDE Settlement's held *)
(* sets and message bag, shaped like a Signature with three extra fields:  *)
(*   [signer, face |-> "L", slot, tag, pred]                               *)
(* - slot  : the signer's route position (slot i's signer IS RouteSeq[i]). *)
(* - tag   : which of the signer's (at most two) content-distinct links    *)
(*           this is.  Honest signers produce one link ever (tag 1); a     *)
(*           byzantine slot may produce both tags.  (slot, tag) identifies *)
(*           a link fact uniquely — the model's stand-in for the content   *)
(*           hash.                                                         *)
(* - pred  : the TAG of the slot-(i-1) link this one extends (0 at the     *)
(*           base, slot 1).  "Signs over link(i-1)" is order-free: a link  *)
(*           is VALID IN A SET iff the set also holds the named            *)
(*           predecessor (GroundedIn below) — arrival order is never       *)
(*           recorded (lift-rules.md section "Facts form a set").          *)
(* Settlement's vote counters (Cset/NCset/PromiseComplete) filter by face  *)
(* and by exact record equality, so link records are invisible to them,    *)
(* and Push/Deliver/net carry links unchanged: NO NEW VARIABLE is added.   *)
(*                                                                         *)
(* IDENTITY AND THE "HARMLESS RE-SIGN".  Facts are content-addressed: a    *)
(* re-sign that duplicates a link's content byte-for-byte IS the same      *)
(* fact, and a set cannot hold it twice — it is unrepresentable here, and  *)
(* that is the model's answer to the fork/re-sign distinction.  Any two    *)
(* DISTINCT link facts at one slot (different tag) are two different       *)
(* contents a successor must choose between, so they fork the hash chain   *)
(* whether their pred fields agree (two versions over one history) or      *)
(* differ (two histories).  double(slot i) is therefore simply "two        *)
(* distinct link facts at slot i" (HasDouble) — no false-positive risk,    *)
(* PROVIDED the implementation identifies a link by its signed content and *)
(* not by signature bytes (randomized ECDSA bytes over identical content   *)
(* would otherwise make an honest retransmit look like a double).  See the *)
(* findings note.                                                          *)
(*                                                                         *)
(* THE CHAIN DECIDER.  ChainClassify(H): commit iff H holds a GROUNDED     *)
(* slot-N link (a complete consistent chain — following pred from slot N   *)
(* reaches the base through one link per slot); void iff a deciding NC     *)
(* count (the B+A2 timekeeper variant below; unreachable in pure Model B   *)
(* configs); else pending.  Commit is checked FIRST (a complete chain is a *)
(* self-proving commit block, the R25/R26 shape).  FinalizeS/RefinalizeS   *)
(* use ChainClassify; Settlement's Finalize/Refinalize/Vote/RefuseVote/    *)
(* HonestRefuse/ByzEquivocate/ByzVoteEquivocate are NOT in SNext, so no    *)
(* stray vote.commit / vote.void path can also decide the lift —           *)
(* NoStrayFaces asserts their absence as an invariant.                     *)
(*                                                                         *)
(* THE B+A2 VARIANT (bounded wait).  Pure Model B has no void decider at   *)
(* all: an unsigned slot leaves the lift pending forever (absence, A10 —   *)
(* resolved only by an agreed timeout, not tested).  The B+A2 configs add  *)
(* A5's timekeeper referee: Voters = one referee, DeadlineVoteS lets it    *)
(* sign NC at/after Expire while its view is still pending, and VoidNeed   *)
(* NCs settle void.  Pure-B configs keep Voters nonempty (Settlement       *)
(* ASSUMEs it) but set Expire > TimeLimit so DeadlineVoteS never enables.  *)
(* ChainWins selects the reconciliation when a withheld chain surfaces     *)
(* AFTER the deadline void: TRUE enables RefinalizeS (void -> commit on a  *)
(* held complete chain — the commit-wins shape), FALSE keeps first-wins    *)
(* locks (expected: the late reveal splits honest parties — Atomicity      *)
(* fails; that is a finding, not a bug).                                   *)
(*                                                                         *)
(* BYZANTINE SLOTS.  ByzSignLink signs one link per invocation (either     *)
(* tag, extending any held predecessor) and injects THAT LINK ALONE to     *)
(* each peer as separate messages (the ByzEquivocate shape), so selective  *)
(* reveal and withholding are both reachable by delivery nondeterminism.   *)
(* A byzantine slot is not required to have promised — an over-            *)
(* approximation that only widens byzantine behaviour (the decider never   *)
(* reads promises).  Nothing is forged: every link bears the acting        *)
(* node's own signer id, and a pred can only name a link the signer HOLDS  *)
(* (you cannot name the hash of a fact you have not seen).                 *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier — under ChainWins a void-decided node   *)
(* keeps a live RefinalizeS (the commit-wins hazard), and even without it  *)
(* the stalled chain keeps the last slot live until it signs; configs      *)
(* bound the space by the finite fact set + TimeLimit alone (TimeLimit 0   *)
(* in every committed config).  No fairness/liveness is defined: a stall   *)
(* is a reachable quiescent state, witnessed by probes, not a liveness     *)
(* claim.                                                                  *)
(***************************************************************************)

EXTENDS Settlement, Integers, Sequences, FiniteSets, TLC

CONSTANT
    ChainWins   \* TRUE enables RefinalizeS (void -> commit on a held
                \* complete chain); FALSE keeps every lock first-wins

ASSUME ChainWins \in BOOLEAN

--------------------------------------------------------------------------------
(* Route geometry (the Recovery.tla pattern).  Exactly one route exists.   *)
--------------------------------------------------------------------------------

RouteSeq == CHOOSE r \in Cycles \cup Polylines : TRUE
RouteLen == Len(RouteSeq)

SlotOf(p) == CHOOSE i \in DOMAIN RouteSeq : RouteSeq[i] = p

--------------------------------------------------------------------------------
(* Link facts.                                                              *)
--------------------------------------------------------------------------------

Link(i, t, pr) == [signer |-> RouteSeq[i], face |-> "L",
                   slot |-> i, tag |-> t, pred |-> pr]

LinkT == [signer: Participants, face: {"L"},
          slot: 1..RouteLen, tag: {1, 2}, pred: 0..2]

IsLink(x) == "slot" \in DOMAIN x

Links(H) == { x \in H : IsLink(x) }

LinksAt(H, i) == { l \in Links(H) : l.slot = i }

(* The set of facts that exist anywhere: a link lands in its signer's held
   set the moment it is signed, so the union of held sets covers every fact
   ever created (in-flight copies are duplicates of held ones). *)
AllHeld == UNION { held[n] : n \in Nodes }

(* l is VALID IN H ("grounded"): following pred back from l reaches the
   base through links H holds — slot 1 is the base (pred 0, no
   predecessor).  Monotone in H: more facts never un-ground a link. *)
RECURSIVE GroundedIn(_, _)
GroundedIn(H, l) ==
    IF l.slot = 1 THEN l.pred = 0
    ELSE \E p \in LinksAt(H, l.slot - 1) :
             p.tag = l.pred /\ GroundedIn(H, p)

(* A complete consistent chain in H, identified by its slot-N head: the
   head's pred names a unique predecessor ((slot, tag) identifies a fact),
   so distinct heads <=> distinct chains.  On a ring the head's signer is
   the member whose link closes the loop back to the base; on a polyline
   the head is the payee's link and the "loop" closes only as the
   payee -> payer closing MESSAGE path delivering the complete chain
   (PolyClosing — no closing tally exists). *)
CompleteChainHeads(H) == { l \in LinksAt(H, RouteLen) : GroundedIn(H, l) }

HasCompleteChain(H) == CompleteChainHeads(H) # {}

TwoChains(H) == Cardinality(CompleteChainHeads(H)) >= 2

(* double(slot i, link): two distinct link facts at one slot — the
   attributable proof face the recovery layer consumes (both bear the
   slot's own signer id).  See the header on why ANY distinct pair counts. *)
HasDouble(H, i) == \E l1, l2 \in LinksAt(H, i) : l1 # l2

--------------------------------------------------------------------------------
(* The chain decider.                                                       *)
--------------------------------------------------------------------------------

(* Commit first: a held complete chain is a self-proving commit block
   (R25/R26 shape) and HasCompleteChain is monotone in H, so a commit
   classification never un-classifies.  The void arm exists for the B+A2
   timekeeper variant only (a deciding NC count over Voters); in pure
   Model B configs no NC can ever be signed and the arm is dead. *)
ChainClassify(H) ==
    IF HasCompleteChain(H)                      THEN "commit"
    ELSE IF SettlesVoid(Cardinality(NCset(H)))  THEN "void"
    ELSE "pending"

--------------------------------------------------------------------------------
(* Actions.  All state lives in Settlement's variables, so inherited       *)
(* actions need no wrapping; SNext simply selects which ones exist.        *)
--------------------------------------------------------------------------------

(* An honest participant signs ITS slot's link: it has promised, has never
   linked (extends only ONE chain — at most one link ever), and — above the
   base — holds a predecessor link to extend.  Holding BOTH forks of a
   predecessor, it nondeterministically extends one (both branches are
   explored; each single trace extends exactly one).  Mutates held only;
   Push propagates, like Promise. *)
SignLink(p) ==
    /\ p \in Participants \ Byzantine
    /\ p \notin down
    /\ Sig(p, "P") \in held[p]
    /\ ~\E l \in Links(held[p]) : l.signer = p
    /\ LET i == SlotOf(p) IN
        IF i = 1
        THEN held' = [held EXCEPT ![p] = @ \cup {Link(1, 1, 0)}]
        ELSE \E q \in LinksAt(held[p], i - 1) :
                 held' = [held EXCEPT ![p] = @ \cup {Link(i, 1, q.tag)}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* A byzantine slot signs one link per invocation: either tag not yet used
   (at most two content-distinct links — (slot, tag) is the content hash),
   extending ANY predecessor link it holds (or the base).  The link is
   injected ALONE to each peer as separate in-flight messages (the
   ByzEquivocate shape), so a run may reveal one fork to one party and the
   other to another, or neither (withholding = the messages never
   deliver).  No promise is required of the cheat (header note). *)
ByzSignLink(b) ==
    /\ b \in Byzantine \cap Participants
    /\ b \notin down
    /\ LET i == SlotOf(b) IN
        \E t \in {1, 2} :
            /\ ~\E l \in Links(held[b]) : l.signer = b /\ l.tag = t
            /\ \E pr \in IF i = 1 THEN {0}
                         ELSE { q.tag : q \in LinksAt(held[b], i - 1) } :
                 LET lnk == Link(i, t, pr) IN
                     /\ held' = [held EXCEPT ![b] = @ \cup {lnk}]
                     /\ net' = net (+) SetToBag(
                            { [to |-> m, sigs |-> {lnk}] : m \in Peers(b) })
    /\ UNCHANGED <<decision, now, down, edge>>

(* B+A2 only: the timekeeper referee, past the deadline and still seeing a
   pending lift, signs NC.  The guard reads ChainClassify (not Settlement's
   Classify): a referee already holding the complete chain never voids.
   Pure-B configs set Expire > TimeLimit, so this never enables there. *)
DeadlineVoteS(v) ==
    /\ v \in Voters \ Byzantine
    /\ v \notin down
    /\ ~HasVoteFace(v)
    /\ now >= Expire
    /\ ChainClassify(held[v]) = "pending"
    /\ held' = [held EXCEPT ![v] = @ \cup {Sig(v, "NC")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* The release lock over the chain decider — Settlement's Finalize with
   ChainClassify in place of Classify (same first-wins, honest-only, edge
   fold-in semantics). *)
FinalizeS(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "pending"
    /\ ChainClassify(held[n]) \in {"commit", "void"}
    /\ decision' = [decision EXCEPT ![n] = ChainClassify(held[n])]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] = "pending"
                   THEN ChainClassify(held[n]) ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

(* ChainWins only: VOID IS PROVISIONAL against a surfacing chain — a
   void-decided node re-locks commit when its held set holds a complete
   chain (Settlement's Refinalize shape over the chain decider).  With
   ChainWins = FALSE this never fires and both locks are first-wins. *)
RefinalizeS(n) ==
    /\ ChainWins
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "void"
    /\ HasCompleteChain(held[n])
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "commit" THEN "commit" ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

SNext ==
    \/ \E p \in Participants : Promise(p) \/ SignLink(p)
    \/ \E b \in Byzantine : ByzSignLink(b)
    \/ \E v \in Voters : DeadlineVoteS(v)
    \/ \E n \in Nodes : Push(n) \/ FinalizeS(n) \/ RefinalizeS(n) \/ Crash(n)
    \/ Deliver
    \/ Drop
    \/ Tick

SSpec == Init /\ [][SNext]_vars

--------------------------------------------------------------------------------
(* Invariants and properties.                                               *)
--------------------------------------------------------------------------------

TypeInvariantS ==
    /\ held \in [Nodes -> SUBSET (Signature \cup LinkT)]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) :
           msg.to \in Nodes /\ msg.sigs \subseteq (Signature \cup LinkT)
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed
    /\ edge \in [TallyEdges -> {"pending", "commit", "void"}]
    /\ \A l \in Links(AllHeld) :
           /\ l.signer = RouteSeq[l.slot]        \* a slot is signed only by its member
           /\ (l.slot = 1) <=> (l.pred = 0)      \* exactly the base has no predecessor

(* No stray settlement path: the chain replaces the votes.  No commit vote,
   no refusal, no promise double-face can ever exist (the only faces any
   SNext action signs are P, NC and "L"; NC only via DeadlineVoteS). *)
NoStrayFaces ==
    \A s \in AllHeld : IsLink(s) \/ s.face \in {"P", "NC"}

(* An honest participant extends only one chain: at most one link ever.
   Guard-enforced; kept as a cheap regression invariant. *)
HonestExtendOne ==
    \A p \in Participants \ Byzantine :
        Cardinality({ l \in Links(AllHeld) : l.signer = p }) <= 1

(* THE CORE SAFETY CLAIM (A10's hypothesis, as the developer wrote it: "one
   honest participant prevents two conflicting complete chains"): no two
   distinct complete chains exist anywhere.  Expected to HOLD with zero
   equivocators and with an equivocator at any NON-last slot (the honest
   successor is the firewall); expected to FAIL when the LAST slot
   equivocates — two grounded heads, no successor exists to filter them. *)
NoTwoChains == ~TwoChains(AllHeld)

(* ATTRIBUTABILITY, the unconditional form: two distinct complete chains
   imply some slot produced two distinct links — the double(slot, link)
   proof face exists (in the offender's own held set at least; reaching
   HONEST hands is ProbeNoDoubleInHonest's witness).  Holds structurally:
   distinct heads differ as facts, and if their pred-paths first differ at
   slot i the two slot-i links are the double. *)
TwoChainsImplyDouble ==
    TwoChains(AllHeld) => \E i \in 1..RouteLen : HasDouble(AllHeld, i)

(* The commit lock is self-proving (R25/R26 analogue): an honest node locked
   commit iff its OWN held set carries a complete chain.  Stable: held only
   grows and GroundedIn is monotone, so the proof never degrades. *)
ChainCommitSafety ==
    \A n \in Honest : decision[n] = "commit" => HasCompleteChain(held[n])

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", checked from scratch    *)
(* cfgs; each VIOLATION is a reachability witness).                         *)
--------------------------------------------------------------------------------

(* A complete chain really forms and reaches an honest holder. *)
ProbeNoChain == ~\E n \in Honest : HasCompleteChain(held[n])

(* Two distinct complete chains really coexist (the last-slot double). *)
ProbeNoSplit == NoTwoChains

(* The last-signer stall is reachable: every slot but the last has signed
   and no slot-N link exists anywhere.  Terminality is structural, not
   probed: only RouteSeq[N] can sign slot N, so with that node crashed (or
   byzantine and silent) NO continuation completes the chain — the
   reachable no-commit terminal A10 predicts (absence; resolved only by an
   agreed timeout, which pure Model B does not have). *)
ProbeNoStall ==
    ~(/\ \A i \in 1..(RouteLen - 1) : LinksAt(AllHeld, i) # {}
      /\ LinksAt(AllHeld, RouteLen) = {})

(* The double proof assembles in an HONEST party's hands (gossip). *)
ProbeNoDoubleInHonest ==
    ~\E n \in Honest : \E i \in 1..RouteLen : HasDouble(held[n], i)

(* The mid-chain equivocator really signs both links (firewall non-vacuity:
   NoTwoChains' green must coexist with a produced double). *)
ProbeNoDouble == ~\E i \in 1..RouteLen : HasDouble(AllHeld, i)

(* B+A2: the bounded-wait void rest is reachable — every honest participant
   locked void off the timekeeper's deadline NC (the withhold no longer
   stalls forever). *)
ProbeNoVoidRest ==
    ~\A p \in Participants \ Byzantine : decision[p] = "void"

(* B+A2 + ChainWins: the timed flip is reachable — an honest node locked
   void while its held set now carries the complete chain (RefinalizeS
   enabled; the withholder revealed late).  The ProbeNoFlip shape. *)
ProbeNoLateFlip ==
    ~\E n \in Honest : decision[n] = "void" /\ HasCompleteChain(held[n])

================================================================================
