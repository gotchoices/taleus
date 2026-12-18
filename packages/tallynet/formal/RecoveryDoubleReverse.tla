-------------------------- MODULE RecoveryDoubleReverse ------------------------
(***************************************************************************)
(* ABUSE CASE 4 (13.4882): A TALLY REVERSED TWICE, AND A COMMIT ARRIVING   *)
(* AT AN ALREADY-REVERSED TALLY.  Same topology as the 13.488 headline     *)
(* (linear <<A, B, C, D>>, Voters {A, B, C}, Byzantine {C} = X at          *)
(* position 3, strict majority 2/3, commit-wins base, "equiv-any").        *)
(*                                                                         *)
(* THE LEDGER.  The base model's recov boolean cannot even EXPRESS chit    *)
(* multiplicity, so this module — and only this module, per the ticket:    *)
(* the base configs keep their smaller state — adds the one richer         *)
(* variable:                                                               *)
(*   ledger : [TallyEdges -> Seq([kind: {"orig","reverse"}, by: Nodes])]   *)
(* append-only; an "orig" entry is the lift chit TURNING GOOD (written     *)
(* when Finalize/Refinalize sets the edge to commit — a voided edge's chit *)
(* never became good, so it gets no entry), a "reverse" entry is one       *)
(* recovery chit.  recov stays alongside as the base model's digest, and   *)
(* the consistency invariants pin the correspondence                       *)
(* (LedgerOrigConsistent, LedgerRecovConsistent, OrigOnce).  Bounds: at    *)
(* most one orig and at most TWO reverse chits per tally (the attach       *)
(* guard), enough to witness every multiplicity/order case while keeping   *)
(* the state finite.                                                       *)
(*                                                                         *)
(* THE RULE UNDER TEST: a reversal on equivocation proof is PERMANENT —    *)
(* the strongest evidence.  A tally's value effect is a function of        *)
(* {did the chit turn good} x {is any reverse chit attached} ONLY:         *)
(*   - a SECOND reverse chit (two payer-side holders racing — both honest  *)
(*     endpoints may attach here, the ~recov guard is replaced by the      *)
(*     count bound) changes NOTHING (ReverseIdempotent: the ledger-derived *)
(*     balance equals the recov-derived balance in every state;            *)
(*     RedundantReverseNoBalChange: the redundant-attach STEP moves no     *)
(*     node's balance);                                                    *)
(*   - a LATER COMMIT arriving at an already-reversed tally (reachable: an *)
(*     edge locks void provisionally, is reversed — attaching never reads  *)
(*     the edge status — then Refinalize commits it: the orig entry lands  *)
(*     AFTER the reverse entry) does NOT un-reverse it: the effect stays   *)
(*     zero.  Un-reversing on stronger-still evidence would be the         *)
(*     RE-ASSERTION of the silence sibling ticket, deliberately NOT in     *)
(*     this rule — see the NOTE at the ledger declaration.                 *)
(* The two NAIVE ledger semantics a real implementation might slip into    *)
(* are pinned as deliberately-FALSE probes, each violation the state that  *)
(* breaks them: PARITY ("each reverse flips the value") is broken by the   *)
(* second reverse chit (it would RESTORE the stolen value), LAST-WINS      *)
(* ("the newest chit speaks") is broken by the late orig (it would        *)
(* un-reverse).  The rule's own semantics survive both states unchanged —  *)
(* that is the whole verdict: double-reversal and reversal-then-commit are *)
(* no-ops, not attacks, so long as reversal is idempotent and permanent.   *)
(*                                                                         *)
(* Checked (SPECIFICATION LSpec): INVARIANTS TypeInvariantL,               *)
(* LedgerOrigConsistent, LedgerRecovConsistent, OrigOnce,                  *)
(* ReverseIdempotent, SettledNoHonestShort, XBearsAmount, GeometryInvDR,   *)
(* WaveOrderedDR, PayeeSideNeverReversedDR, ReversedStaysReversible,       *)
(* VoidSafety; PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone,  *)
(* LedgerAppendOnly, RedundantReverseNoBalChange.  Expected: ALL HOLD.     *)
(* Scratch probes (violations = witnesses): ProbeNoDoubleReverse (two      *)
(* DIFFERENT holders' reverse chits on one tally), ProbeNoLateOrig (orig   *)
(* after reverse), ProbeParityFaithful and ProbeLastWinsFaithful (the      *)
(* naive semantics really diverge, exactly at those two states).           *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       RecoveryDoubleReverse.tla                                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, Sequences, FiniteSets, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The ledger variable and its derived forms.                                *)
--------------------------------------------------------------------------------

VARIABLE
    ledger  \* [TallyEdges -> Seq([kind: {"orig","reverse"}, by: Nodes])],
            \* append-only.  NOTE: there is deliberately NO "unreverse"
            \* kind — re-asserting a reversed chit on later commit evidence
            \* is the silence ticket's re-assertion question, explicitly
            \* outside the pure recovery rule; if a run here ever seems to
            \* want one, that is a pointer there, not a change here.

varsL == <<held, decision, net, now, down, edge, recov, ledger>>

Chit == [kind: {"orig", "reverse"}, by: Nodes]

OrigIdxs(e) == { i \in DOMAIN ledger[e] : ledger[e][i].kind = "orig" }
RevIdxs(e)  == { i \in DOMAIN ledger[e] : ledger[e][i].kind = "reverse" }
RevCount(e) == Cardinality(RevIdxs(e))
HasOrig(e)  == OrigIdxs(e) # {}

--------------------------------------------------------------------------------
(* Actions: attach gains a ledger append and loses the ~recov guard (up to  *)
(* two reverse chits may land); Finalize/Refinalize record the chit         *)
(* turning good; every other inherited action pins ledger.                  *)
--------------------------------------------------------------------------------

AttachRecoveryL(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ HasProof(held[n])
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ e \in ReversibleEdges
         /\ WaveReached(e)
         /\ RevCount(e) < 2    \* multiplicity bound: one redundant chit
         /\ recov' = [recov EXCEPT ![e] = TRUE]
         /\ ledger' = [ledger EXCEPT ![e] =
                          Append(@, [kind |-> "reverse", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge>>

(* The edges this finalisation turns to commit get their orig entry; edges
   it turns to void get none (the chit never became good). *)
FinalizeL(n) ==
    /\ Finalize(n)
    /\ UNCHANGED recov
    /\ ledger' = [e \in TallyEdges |->
                     IF edge'[e] = "commit" /\ edge[e] # "commit"
                     THEN Append(ledger[e], [kind |-> "orig", by |-> n])
                     ELSE ledger[e]]

RefinalizeL(n) ==
    /\ Refinalize(n)
    /\ UNCHANGED recov
    /\ ledger' = [e \in TallyEdges |->
                     IF edge'[e] = "commit" /\ edge[e] # "commit"
                     THEN Append(ledger[e], [kind |-> "orig", by |-> n])
                     ELSE ledger[e]]

PromiseL(p)           == PromiseR(p)           /\ UNCHANGED ledger
HonestRefuseL(p)      == HonestRefuseR(p)      /\ UNCHANGED ledger
VoteL(v)              == VoteR(v)              /\ UNCHANGED ledger
DeadlineVoteL(v)      == DeadlineVoteR(v)      /\ UNCHANGED ledger
RefuseVoteL(v)        == RefuseVoteR(v)        /\ UNCHANGED ledger
ByzEquivocateL(b)     == ByzEquivocateR(b)     /\ UNCHANGED ledger
ByzVoteEquivocateL(b) == ByzVoteEquivocateR(b) /\ UNCHANGED ledger
PushL(n)              == PushR(n)              /\ UNCHANGED ledger
RefinalizeVoidL(n)    == RefinalizeVoidR(n)    /\ UNCHANGED ledger
CrashL(n)             == CrashR(n)             /\ UNCHANGED ledger
DeliverL              == DeliverR              /\ UNCHANGED ledger
DropL                 == DropR                 /\ UNCHANGED ledger
TickL                 == TickR                 /\ UNCHANGED ledger

LInit ==
    /\ RInit
    /\ ledger = [e \in TallyEdges |-> <<>>]

LNext ==
    \/ \E p \in Participants : PromiseL(p) \/ HonestRefuseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v) \/ RefuseVoteL(v)
    \/ \E b \in Byzantine : ByzEquivocateL(b) \/ ByzVoteEquivocateL(b)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ CrashL(n) \/ AttachRecoveryL(n)
    \/ DeliverL
    \/ DropL
    \/ TickL

LSpec == LInit /\ [][LNext]_varsL

--------------------------------------------------------------------------------
(* The ledger-derived value semantics and the properties.                    *)
--------------------------------------------------------------------------------

(* The rule's effect: the chit moves value iff it turned good and carries NO
   reverse chit — multiplicity beyond one and entry ORDER are irrelevant. *)
RuleEffect(e) == HasOrig(e) /\ RevCount(e) = 0

ContributionL(n, e) ==
    IF RuleEffect(e)
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContribL(_, _)
SumContribL(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionL(n, e) + SumContribL(n, S \ {e})

BalL(n) == SumContribL(n, { e \in TallyEdges : n \in e })

(* TLC cannot evaluate membership in Seq(S); spell the function type out. *)
TypeInvariantL ==
    /\ TypeInvariantR
    /\ DOMAIN ledger = TallyEdges
    /\ \A e \in TallyEdges :
          /\ Len(ledger[e]) <= 3
          /\ \A i \in DOMAIN ledger[e] : ledger[e][i] \in Chit

(* The ledger and the base model's digest agree, in every state. *)
LedgerOrigConsistent  == \A e \in TallyEdges : HasOrig(e) <=> edge[e] = "commit"
LedgerRecovConsistent == \A e \in TallyEdges : recov[e] <=> RevCount(e) >= 1
OrigOnce              == \A e \in TallyEdges : Cardinality(OrigIdxs(e)) <= 1

(* THE VERDICT: the balance derived from the full chit sequence equals the
   balance derived from the boolean digest, in every reachable state —
   value is a function of {chit good, any reversal} only, invariant to how
   many reverse chits a tally carries and to the order they landed in. *)
ReverseIdempotent == \A n \in Nodes : BalL(n) = Bal(n)

(* The ledger is append-only: no entry is ever removed or rewritten. *)
LedgerAppendOnly ==
    [][\A e \in TallyEdges :
          /\ Len(ledger'[e]) >= Len(ledger[e])
          /\ \A i \in DOMAIN ledger[e] : ledger'[e][i] = ledger[e][i]]_varsL

(* The redundant second chit moves nobody's balance (the step form of
   idempotence — this would catch a model where a second attach flipped
   recov back off, which ReverseIdempotent alone would miss only if both
   derivations broke identically). *)
RedundantReverseNoBalChange ==
    [][(\E e \in TallyEdges : RevCount(e) >= 1 /\ (RevCount(e))' > RevCount(e))
          => (\A n \in Nodes : (Bal(n))' = Bal(n))]_varsL

(* Geometry/wave guards, as in RecoveryVoteEquiv (same topology). *)
GeometryInvDR ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrderedDR == recov[{B, C}] => recov[{A, B}]

PayeeSideNeverReversedDR == ~recov[{C, D}] /\ RevCount({C, D}) = 0

(* Deliberately FALSE probes (one scratch .cfg each; violation = witness):
   ProbeNoDoubleReverse — two DIFFERENT holders' reverse chits on one tally;
   ProbeNoLateOrig      — a commit (orig) landing after a reversal;
   ProbeParityFaithful  — the "each reverse flips" semantics agree with the
                          rule (violated at the double reverse: parity would
                          RESTORE the reversed value);
   ProbeLastWinsFaithful — the "newest chit speaks" semantics agree
                          (violated at the late orig: last-wins would
                          UN-REVERSE). *)
ProbeNoDoubleReverse ==
    ~(\E e \in TallyEdges :
        \E i, j \in RevIdxs(e) : i # j /\ ledger[e][i].by # ledger[e][j].by)

ProbeNoLateOrig ==
    ~(\E e \in TallyEdges :
        \E i \in RevIdxs(e), j \in OrigIdxs(e) : i < j)

ParityEffect(e)   == HasOrig(e) /\ RevCount(e) % 2 = 0
LastWinsEffect(e) == Len(ledger[e]) > 0
                        /\ ledger[e][Len(ledger[e])].kind = "orig"

ProbeParityFaithful ==
    \A e \in TallyEdges : ParityEffect(e) <=> RuleEffect(e)

ProbeLastWinsFaithful ==
    \A e \in TallyEdges : LastWinsEffect(e) <=> RuleEffect(e)

==============================================================================
