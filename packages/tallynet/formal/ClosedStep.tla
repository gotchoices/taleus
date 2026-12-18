------------------------------ MODULE ClosedStep ------------------------------
(***************************************************************************)
(* MODEL C (lift-rules.md Appendix A10, "An optional 'closed' step"): after *)
(* a void, every PARTICIPANT may sign "I accept this as closed"; a FULL set *)
(* of closed signatures makes the void FINAL — even under commit-wins,      *)
(* where a void is otherwise provisional and a later commit proof flips it  *)
(* (Settlement's Refinalize).  This is "finality by agreement": the multi-  *)
(* party form of the two-partner timeout.                                   *)
(*                                                                         *)
(* SUBSTRATE.  EXTENDS Settlement with RefusalRule = "commitwins" (set in   *)
(* every companion .cfg): the void-provisional kernel — ClassifyCommitWins  *)
(* (commit checked first, a voter's C counts even beside its NC, void       *)
(* provisional), CommitStable (commit never reverses), ConvergesCommit (a   *)
(* void heals to commit wherever a commit proof travels).  Model C adds a   *)
(* closed layer ON TOP and REPLACES Settlement's raw Refinalize with a      *)
(* closure-guarded RefinalizeC in the next-state relation (CNext); every    *)
(* other Settlement action is reused unchanged.                             *)
(*                                                                         *)
(* FACT ENCODING.  A closed signature is a fact [signer, face |-> "CL"]     *)
(* living INSIDE Settlement's held sets and message bag — the same shape as *)
(* a Signature but with a face value OUTSIDE Settlement's {P,NP,C,NC}, so   *)
(* Settlement's vote/promise counters (Cset/NCset/PromiseComplete all       *)
(* filter by face) never see it, and Push/Deliver/net carry it unchanged.   *)
(* NO NEW VARIABLE (the SeqSign.tla link pattern).  Honest closures carry a *)
(* void basis by the SignClosed guard; byzantine ones (ByzSignClosed) do    *)
(* not — the ungrounded-closed probe.                                       *)
(*                                                                         *)
(* THE LICENCE "requires: lift outcome = void".  An HONEST participant may  *)
(* sign closed only while ITS OWN held set classifies the lift void         *)
(* (SignClosed's guard).  A VALIDATOR treats the void as final only when it *)
(* both (a) holds every participant's closed signature (AllSignedClosed)    *)
(* AND (b) holds the void BASIS — a deciding count of NC votes              *)
(* (VoidBasis, counted over NCset the self-proving way VoidSafety counts     *)
(* it, so it is monotone and a later commit proof cannot retract it).       *)
(* VoidFinal = AllSignedClosed /\ VoidBasis.  Requiring the basis is what   *)
(* makes an honest validator REJECT an ungrounded closed: a byzantine       *)
(* closed signature with no NC count behind it cannot manufacture finality. *)
(*                                                                         *)
(* THE RANKING SWITCH (A10's open design question).  Once VoidFinal, a      *)
(* later commit proof must not flip the node — BUT does closure outrank a   *)
(* later DOUBLE-SIGNATURE proof (a voter that signed both C and NC — the    *)
(* attributable fraud face), or stay below it?  ClosureOutranksDouble is a  *)
(* constant (the LateRanking two-value treatment in Local.tla):             *)
(*   TRUE  — closure is ABSOLUTELY final: even the fraud proof is blocked.  *)
(*   FALSE — closure outranks an ordinary commit proof but stays BELOW the  *)
(*           double-signature proof: a proof carrying an equivocating       *)
(*           voter's pivotal C still flips the closed void (the fraud       *)
(*           evidence re-opens it).                                         *)
(* An ORDINARY (no-equivocation) commit proof is blocked under BOTH values  *)
(* — FlipAllowed reduces to ~VoidFinal when HasDoubleSig is false — so the  *)
(* switch bites only on the fraud proof, exactly A10's question.  The model *)
(* checks both and REPORTS; it does not pick one (the finality-vs-proof     *)
(* decision is shared with the secession ticket).                           *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier (README: unsound under commit-wins — a   *)
(* void-decided node keeps a live RefinalizeC; and closure RE-freezing the  *)
(* node is the same shape).  The finality/convergence claims run on 2-party *)
(* carriers (ClosedKernel, exhaustive); larger carriers are bounded + sim + *)
(* witness, the commit-wins budget (README's commit-wins and liveness       *)
(* notes).  SignClosed is NOT given fairness — closure is OPTIONAL, and     *)
(* forcing it would hide the cheap-doubt case (one withheld closed leaves   *)
(* the void provisional forever).                                           *)
(***************************************************************************)

EXTENDS Settlement, Integers, FiniteSets, TLC

CONSTANT
    ClosureOutranksDouble   \* TRUE: closure outranks even a double-signature
                            \* proof (void absolutely final once VoidFinal).
                            \* FALSE: closure stays below the double-signature
                            \* proof (a fraud proof still flips a closed void).

ASSUME ClosureOutranksDouble \in BOOLEAN

--------------------------------------------------------------------------------
(* The closed fact.                                                         *)
--------------------------------------------------------------------------------

ClosedFace == "CL"

Closed(p) == Sig(p, ClosedFace)            \* [signer |-> p, face |-> "CL"]

IsClosed(x) == x.face = ClosedFace

ClosedBy(p, H) == Closed(p) \in H

(* The union of every held set: a closed fact lands in its signer's held set
   the moment it is signed, so this covers every closed fact ever created
   (in-flight copies are duplicates of held ones).  The SeqSign.tla AllHeld. *)
AllHeld == UNION { held[n] : n \in Nodes }

--------------------------------------------------------------------------------
(* The finality predicate.                                                  *)
--------------------------------------------------------------------------------

(* Every participant has signed closed (as seen in H). *)
AllSignedClosed(H) == \A p \in Participants : ClosedBy(p, H)

(* The void BASIS the licence's "lift outcome = void" rests on: a deciding
   count of NC votes.  Counted over NCset (voters that signed NC), NOT
   NCset \ Cset — the self-proving, monotone count VoidSafety uses, so a
   later commit proof (which may move a voter into Equiv and lower the live
   "neither" VoidCountCW) cannot retract the basis once it holds. *)
VoidBasis(H) == SettlesVoid(Cardinality(NCset(H)))

(* VOID IS FINAL in H: every participant closed AND a genuine void basis.
   Requiring the basis is the licence check — an honest validator never
   freezes on ungrounded closures alone. *)
VoidFinal(H) == AllSignedClosed(H) /\ VoidBasis(H)

(* The attributable double-signature (fraud) proof face: some voter signed
   both C and NC (Settlement's Equiv).  A commit proof that counts such a
   voter's C is a double-signature proof. *)
HasDoubleSig(H) == Equiv(H) # {}

--------------------------------------------------------------------------------
(* Actions.  All state lives in Settlement's variables; CNext selects which *)
(* inherited actions exist and swaps Refinalize -> RefinalizeC.             *)
--------------------------------------------------------------------------------

(* An honest participant signs closed — the licence "requires: lift outcome
   = void": its OWN held set must currently classify the lift void.  Signs
   at most once.  Mutates held only; Push propagates (like Promise). *)
SignClosed(p) ==
    /\ p \in Participants \ Byzantine
    /\ p \notin down
    /\ ~ClosedBy(p, held[p])
    /\ Classify(held[p]) = "void"
    /\ held' = [held EXCEPT ![p] = @ \cup {Closed(p)}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

(* A byzantine participant signs closed WITHOUT the void basis — the
   ungrounded-closed probe (A10's edge case: a closed signed when the
   signer's own set does not classify void).  Injected to peers so it
   reaches honest validators; the question the probe answers is whether an
   honest validator accepts it (it does not — VoidFinal requires VoidBasis,
   so an ungrounded closed cannot manufacture finality). *)
ByzSignClosed(b) ==
    /\ b \in Byzantine \cap Participants
    /\ b \notin down
    /\ ~ClosedBy(b, held[b])
    /\ held' = [held EXCEPT ![b] = @ \cup {Closed(b)}]
    /\ net' = net (+) SetToBag(
           { [to |-> m, sigs |-> {Closed(b)}] : m \in Peers(b) })
    /\ UNCHANGED <<decision, now, down, edge>>

(* Whether n's void->commit flip is allowed when its held set classifies
   commit.  Allowed while the void is not yet final; once final, allowed
   only under the proof-wins ranking and only for a double-signature proof. *)
FlipAllowed(n) ==
    \/ ~VoidFinal(held[n])
    \/ (~ClosureOutranksDouble /\ HasDoubleSig(held[n]))

(* Settlement's Refinalize, re-guarded by the closed layer: a void-decided
   node re-locks commit when its held set classifies commit AND the flip is
   allowed (void not final, or the fraud exception).  Once VoidFinal under
   the closure-wins ranking, FlipAllowed is false and the void is final —
   this is the only change from Settlement's Refinalize.  The edge write is
   Settlement's (flip incident non-commit edges to commit). *)
RefinalizeC(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "void"
    /\ Classify(held[n]) = "commit"
    /\ FlipAllowed(n)
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "commit" THEN "commit" ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>

CNext ==
    \/ \E p \in Participants : Promise(p) \/ HonestRefuse(p) \/ SignClosed(p)
    \/ \E v \in Voters : Vote(v) \/ DeadlineVote(v) \/ RefuseVote(v)
    \/ \E b \in Byzantine : ByzEquivocate(b) \/ ByzVoteEquivocate(b) \/ ByzSignClosed(b)
    \/ \E n \in Nodes : Push(n) \/ Finalize(n) \/ RefinalizeC(n) \/ Crash(n)
    \/ Deliver
    \/ Drop
    \/ Tick

CSpec == Init /\ [][CNext]_vars

--------------------------------------------------------------------------------
(* Liveness (for ConvergesCommit on the exhaustible kernel).  Mirror of     *)
(* Settlement's Fairness with WF on RefinalizeC in place of Refinalize, and *)
(* NO fairness on SignClosed (closure is optional).                         *)
--------------------------------------------------------------------------------

CFairness ==
    /\ \A p \in Participants \ Byzantine : WF_vars(Promise(p))
    /\ \A v \in Voters \ Byzantine :
           WF_vars(Vote(v)) /\ WF_vars(DeadlineVote(v)) /\ WF_vars(RefuseVote(v))
    /\ \A n \in Honest : WF_vars(Push(n)) /\ WF_vars(Finalize(n)) /\ WF_vars(RefinalizeC(n))
    /\ \A m \in Honest : WF_vars(DeliverTo(m))
    /\ WF_vars(Tick)

CLiveSpec == Init /\ [][CNext]_vars /\ CFairness

--------------------------------------------------------------------------------
(* Invariants and properties.  CommitStable, ConvergesCommit and VoidSafety *)
(* are Settlement's (formulas over decision/held/Classify, independent of   *)
(* the next-state relation), reused under CSpec/CLiveSpec.                   *)
--------------------------------------------------------------------------------

(* Closed facts widen the held-set type with the "CL" face. *)
ClosedSig == [signer: Participants, face: {ClosedFace}]

TypeInvariantC ==
    /\ held \in [Nodes -> SUBSET (Signature \cup ClosedSig)]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) :
           msg.to \in Nodes /\ msg.sigs \subseteq (Signature \cup ClosedSig)
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed
    /\ edge \in [TallyEdges -> {"pending", "commit", "void"}]

(* THE MODEL C FINALITY CLAIM: once an honest node has locked void and its
   view is VoidFinal, its decision never changes — a later commit proof does
   NOT flip it.  An ACTION property (a reversal is a two-state event, as
   CommitStable is), valid under -simulate as well as BFS.  Expected to HOLD
   under the closure-wins ranking and to FAIL under proof-wins (the double-
   signature proof flips the closed void — the point of the switch). *)
ClosedStep   == \A n \in Honest :
                    (decision[n] = "void" /\ VoidFinal(held[n])) => decision'[n] = "void"
ClosedStable == [][ClosedStep]_vars

(* The licence is faithful on the honest side: an honest node's closed
   signature always carries a void basis (SignClosed's guard; and NCset is
   monotone, so the basis persists even after the held set flips to classify
   commit).  Holds. *)
HonestClosedGrounded ==
    \A p \in Participants \ Byzantine :
        ClosedBy(p, held[p]) => SettlesVoid(Cardinality(NCset(held[p])))

(* Finality is never manufactured from ungrounded closures: wherever an
   honest node treats the void as final, a deciding NC count really backs it.
   Holds by construction of VoidFinal — a cheap regression that the finality
   predicate carries the basis an honest validator requires. *)
NoUngroundedFinality ==
    \A n \in Honest : VoidFinal(held[n]) => SettlesVoid(Cardinality(NCset(held[n])))

--------------------------------------------------------------------------------
(* Vacuity / reachability probes (deliberately FALSE "invariants", checked  *)
(* from scratch .cfgs; each VIOLATION is a witness).                        *)
--------------------------------------------------------------------------------

(* Closure really completes with a genuine void basis (VoidFinal reachable). *)
ProbeNoVoidFinal == ~\E n \in Honest : VoidFinal(held[n])

(* The honest-race HEAL fires: a non-final void whose held set classifies
   commit — RefinalizeC will re-lock it (the commit-wins convergence shape,
   non-vacuity for ConvergesCommit). *)
ProbeNoHeal ==
    ~\E n \in Honest :
        decision[n] = "void" /\ ~VoidFinal(held[n]) /\ Classify(held[n]) = "commit"

(* The late commit proof is BLOCKED: a void-FINAL node whose held set
   classifies commit — the proof arrived after closure and did not flip it
   (the Model C finality witness; the ProbeNoFlip shape, closure arm). *)
ProbeNoBlockedProof ==
    ~\E n \in Honest :
        decision[n] = "void" /\ VoidFinal(held[n]) /\ Classify(held[n]) = "commit"

(* The permanent honest SPLIT closure can introduce: one participant locked
   commit, another void.  Under the closure-wins ranking a void-final node
   stays void while a party that flipped BEFORE its own view reached
   VoidFinal holds commit — the doubt window made permanent. *)
ProbeNoClosedSplit ==
    ~\E m, n \in Honest \cap Participants :
        decision[m] = "commit" /\ decision[n] = "void"

(* The DOUBT WINDOW: a party signed closed and then ended commit — flipped
   after committing to accept the void (its view was not yet VoidFinal, or,
   under proof-wins, a double-signature proof reached it after closure). *)
ProbeNoDoubtFlip ==
    ~\E p \in Participants \ Byzantine :
        ClosedBy(p, held[p]) /\ decision[p] = "commit"

(* CHEAP DOUBT: one withheld closed leaves the void provisional FOREVER — a
   participant signed closed while a crashed participant never will, so
   AllSignedClosed is structurally unreachable and the void can never be
   declared final. *)
ProbeNoProvForever ==
    ~\E p \in Participants :
        /\ ClosedBy(p, AllHeld)
        /\ \E q \in Participants : q \in down /\ ~ClosedBy(q, AllHeld)

(* The ungrounded closed is really modelled: a byzantine participant signed
   closed while its held set does NOT classify void (ByzSignClosed fired). *)
ProbeNoByzClosed ==
    ~\E b \in Byzantine \cap Participants :
        ClosedBy(b, held[b]) /\ Classify(held[b]) # "void"

===============================================================================
