-------------------------------- MODULE Silence --------------------------------
(***************************************************************************)
(* The SILENCE-RECOVERY candidate (plan 13.4895, foundation ticket         *)
(* 13.48951): what a party stuck in a stalled lift may do when a party in  *)
(* the middle stops answering, modelled as a THREE-KIND append-only chit   *)
(* ledger over the commit-wins + recovery base.  The rule under test       *)
(* (lift-model ids R22/R27/R30/R31, C9/C11/C13, H1):                       *)
(*                                                                         *)
(*   - TIMEOUT REVERSAL.  Past its own deadline, a party on the payer      *)
(*     side of the stall may attach a REVERSING chit to a pending tally    *)
(*     where IT GIVES value, releasing that reserved capacity (the H1      *)
(*     unreserve).  Its partner may then do the same on its next tally —   *)
(*     the wave runs payer -> silence.                                     *)
(*   - RE-ASSERTION.  If contact returns and the valid commit set finally  *)
(*     arrives, it ratifies a RE-ASSERTING chit in the original direction  *)
(*     — value moves after all.  (The capacity-reuse/overlift accounting   *)
(*     is the tallynet-formal-silence-overlift sibling; this module        *)
(*     models only the value effect.)                                      *)
(*   - APPEND-ONLY, EVIDENCE-RANKED.  Chits are only appended, never       *)
(*     removed or flipped; each kind lands at most once per tally.  A      *)
(*     tally's net value follows from the strongest evidence attached: a   *)
(*     COMMIT RATIFICATION OUTRANKS A TIMEOUT, so a timeout can never      *)
(*     reverse a chit a commit set already ratified (AttachTimeout's       *)
(*     edge # "commit" guard), and a re-assertion (commit after a          *)
(*     timeout) restores the value (RuleEffectS below).  This is the one   *)
(*     real difference from RecoveryDoubleReverse, whose rule says a late  *)
(*     commit does NOT un-reverse — see the NOTE at its ledger             *)
(*     declaration pointing here.                                          *)
(*                                                                         *)
(* THE LEDGER.  One new variable over Recovery (the RecoveryDoubleReverse  *)
(* shape, kind set widened):                                               *)
(*   ledger : [TallyEdges ->                                               *)
(*                Seq([kind: {"orig","reverse","reassert"}, by: Nodes])]   *)
(* append-only.  "orig" is the lift chit turning good with no reverse      *)
(* chit yet present (ratified before any timeout); "reverse" is the one    *)
(* timeout-reversal chit; "reassert" is the chit turning good AFTER a      *)
(* reverse is present (the commit set that returned with contact).  recov  *)
(* stays alongside as the reverse-chit digest, exactly as                  *)
(* RecoveryDoubleReverse keeps it, so WaveReached and the geometry         *)
(* invariants work unchanged; LedgerRecovConsistentS pins the              *)
(* correspondence.                                                         *)
(*                                                                         *)
(* THE TIMEOUT LICENCE is LOCAL and PER-TALLY — no referee, no global      *)
(* clock fact, no XStar-style offender boundary: just the acting party's   *)
(* own deadline (now >= Expire; the single global clock plus               *)
(* nondeterministic action timing is the C11 bounded-skew abstraction —    *)
(* Vote is deliberately not clock-guarded, so a late commit can always     *)
(* race a timeout) and the tally's own un-ratified state                   *)
(* (edge # "commit").  The repair boundary is therefore EMERGENT: tallies  *)
(* ratified before their timeout stand, tallies that timed out first are   *)
(* reversed — contrast AttachRecovery (boundary at the equivocator) and    *)
(* PayeeReferee's AttachExpired (boundary fixed at the payee, licence a    *)
(* referee's global clock fact).  Only the GIVER attaches (it is freeing   *)
(* its own reserved credit — the H1 actor), unlike AttachRecovery's        *)
(* either-endpoint rule; ~recov[e] keeps the reversal single               *)
(* (the double-timeout race is a no-op, the simplest of the ticket's two   *)
(* options — the multiplicity question itself was settled by               *)
(* RecoveryDoubleReverse: redundant reverse chits move nobody).            *)
(*                                                                         *)
(* "SILENCE" AS A MECHANISM.  A silent party is one that stops             *)
(* propagating: the transient case (withhold-then-reveal) is any           *)
(* Push/Deliver/Tick schedule in which a node simply has not pushed yet —  *)
(* BFS covers every such schedule — and the permanent case is the same     *)
(* schedule continued forever (the Crashed/down mechanism exists for it,   *)
(* but a crashed node only DISABLES actions, so it adds no reachable       *)
(* chit-layer state a never-scheduled node does not already produce; the   *)
(* base configs keep Crashed = {}).  No "silent" constant is needed.       *)
(* The byzantine withhold-then-reveal TIMING question is the overlift      *)
(* sibling's; abuse and who-is-short enumeration are the containment       *)
(* sibling's.                                                              *)
(*                                                                         *)
(* THE VALUE FUNCTION AND WHY IT CONVERGES.  Value moves on a tally iff    *)
(* it carries ANY commit ratification (orig or reassert), regardless of    *)
(* whether a timeout reversal is also present: a reverse chit is           *)
(* VALUE-INERT here (its payoff is the H1 capacity layer, which this       *)
(* module does not represent — the overlift sibling does).  The net on a   *)
(* tally is then a function of "did a commit set ever ratify it" ALONE,    *)
(* so whatever order the evidence arrived in, every reconnected party      *)
(* computes the same net: ConvergesS (BalS from the full ledger equals     *)
(* the commit-present net in every reachable state).  This is              *)
(* RecoveryDoubleReverse.ReverseIdempotent generalised to the 3-kind       *)
(* ledger — stated fresh rather than reused because the digest changes     *)
(* from "commit and not reversed" to "commit present".                     *)
(*                                                                         *)
(* AttachRecoveryS (the equivocation licence) stays a disjunct for         *)
(* structural fidelity to RNext, with the ledger append added (the         *)
(* AttachRecoveryL shape); it is INERT in the base configs (no             *)
(* equivocation is producible there).  NOTE for a future config that       *)
(* arms it: an equivocation reversal of an ALREADY-COMMITTED chit (which   *)
(* AttachRecovery allows — that is its point) would be value-inert under   *)
(* RuleEffectS, i.e. the silence rule's commit-outranks ranking would      *)
(* swallow the equivocation unwind.  How the two licences rank against     *)
(* each other is the capstone ticket's cross-rule question                 *)
(* (tallynet-formal-silence-recovery), deliberately not decided here.      *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier: AttachTimeout, FinalizeS/RefinalizeS   *)
(* (the re-assertion) all stay live after every node has decision-locked,  *)
(* so "all decided" is not a frontier (the commit-wins hazard, twice       *)
(* over).  Bound the space by the finite signature set + TimeLimit.  The   *)
(* add-a-variable trap applies: every inherited action is wrapped with     *)
(* UNCHANGED ledger (one missing conjunct silently voids every property);  *)
(* scratch-SilencePinned.cfg is the regression.                            *)
(***************************************************************************)

EXTENDS Recovery, Integers, Sequences, FiniteSets, TLC

VARIABLE
    ledger  \* [TallyEdges -> Seq([kind: {"orig","reverse","reassert"},
            \*                     by: Nodes])], append-only.  The full
            \* per-tally chit record; recov remains the reverse-chit digest.

varsS == <<held, decision, net, now, down, edge, recov, ledger>>

ChitS == [kind: {"orig", "reverse", "reassert"}, by: Nodes]

OrigIdxsS(e)     == { i \in DOMAIN ledger[e] : ledger[e][i].kind = "orig" }
RevIdxsS(e)      == { i \in DOMAIN ledger[e] : ledger[e][i].kind = "reverse" }
ReassertIdxsS(e) == { i \in DOMAIN ledger[e] : ledger[e][i].kind = "reassert" }

HasOrigS(e)     == OrigIdxsS(e) # {}
HasReverseS(e)  == RevIdxsS(e) # {}
HasReassertS(e) == ReassertIdxsS(e) # {}

--------------------------------------------------------------------------------
(* The ledger-derived value layer: commit present -> value moves.           *)
--------------------------------------------------------------------------------

(* The rule's effect: value moves iff ANY commit ratification is attached —
   original or re-asserted — no matter whether a timeout reversal is also
   present (commit outranks timeout).  Contrast RecoveryDoubleReverse's
   RuleEffect (HasOrig /\ no reverse): same ledger states, opposite verdict
   on the reverse-then-commit tally — ProbeCommitLosesToTimeout below pins
   that the difference is load-bearing. *)
RuleEffectS(e) == HasOrigS(e) \/ HasReassertS(e)

ContributionS(n, e) ==
    IF RuleEffectS(e)
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContribS(_, _)
SumContribS(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionS(n, e) + SumContribS(n, S \ {e})

BalS(n) == SumContribS(n, { e \in TallyEdges : n \in e })

(* The COMMIT-PRESENT digest net: the same value read straight off the edge
   status, ignoring the ledger entirely.  ConvergesS pins BalS = BalCP in
   every reachable state — the order-independence/convergence verdict. *)
ContributionCP(n, e) ==
    IF edge[e] = "commit"
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContribCP(_, _)
SumContribCP(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionCP(n, e) + SumContribCP(n, S \ {e})

BalCP(n) == SumContribCP(n, { e \in TallyEdges : n \in e })

--------------------------------------------------------------------------------
(* Actions: the timeout reversal, the orig/reassert-appending finalisation  *)
(* wrappers, the ledger-carrying equivocation attach, and every other       *)
(* inherited action pinned.                                                 *)
--------------------------------------------------------------------------------

(* The timeout reversal (R30/H1).  Local, per-tally licence: the acting
   party's own deadline has passed (now >= Expire — the C11 local clock
   under the global-clock abstraction, see the header) and the tally it
   GIVES value on is not ratified (edge # "commit" — the evidence ranking:
   a timeout never reverses a ratified chit).  ~HasReassertS is belt over
   that brace (a reassert implies the edge committed, which the edge guard
   already excludes — kept from the ticket sketch so the ranking is stated
   twice independently).  ~recov[e] keeps the reversal single; WaveReached
   (Recovery's, unchanged) gates the payer -> silence wave order.  Unlike
   AttachRecovery, only the GIVER attaches: the reversal is the giver
   freeing its own reserved credit.

   NOTE: the guard set does NOT require a promise (or any held set) on the
   tally — AttachTimeout fires even when held[n] = {} and no lift was ever
   proposed on e (the vacuity probes witness exactly this: the reverse chit
   attaches with every held set empty).  Value-inert here (Contribution and
   RuleEffectS are 0 on a tally with no ratification either way, so
   convergence/progress are unaffected), so it is deliberately left
   unguarded in this module.  But the overlift/capacity sibling
   (tallynet-formal-silence-overlift) models the H1 RESERVED capacity a
   promise sets aside: there, "freeing reserved credit" on a tally that
   reserved none is meaningless, so that module must add a promise/pending
   guard (e.g. held carries n's promise face on e) before AttachTimeout's
   capacity effect is sound. *)
AttachTimeout(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ now >= Expire
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ n = Giver(e)
         /\ edge[e] # "commit"
         /\ ~HasReassertS(e)
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov'  = [recov  EXCEPT ![e] = TRUE]
         /\ ledger' = [ledger EXCEPT ![e] =
                          Append(@, [kind |-> "reverse", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge>>

(* Recovery's equivocation-licensed attach with the ledger append folded in
   (the AttachRecoveryL shape).  Inert in the base configs — no
   equivocation is producible there (Byzantine = {}, AllowVoteEquiv =
   FALSE), so HasProof is FALSE and ReversibleEdges = {} throughout
   (GeometryInv* per config) — kept as a disjunct for structural fidelity
   to RNext.  See the header NOTE on the cross-licence ranking. *)
AttachRecoveryS(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ HasProof(held[n])
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ e \in ReversibleEdges
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov'  = [recov  EXCEPT ![e] = TRUE]
         /\ ledger' = [ledger EXCEPT ![e] =
                          Append(@, [kind |-> "reverse", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge>>

(* The edges this finalisation turns to commit get their ratification
   entry: "orig" if no reverse chit is present (ratified before any
   timeout), "reassert" if one is (the commit set that returned with
   contact — the rule's re-assertion).  recov is unprimed and pinned on
   this step, so reading it unprimed is reading the attach-time state. *)
LedgerAfterCommit(n) ==
    [e \in TallyEdges |->
        IF edge'[e] = "commit" /\ edge[e] # "commit"
        THEN Append(ledger[e],
                [kind |-> IF recov[e] THEN "reassert" ELSE "orig", by |-> n])
        ELSE ledger[e]]

FinalizeS(n) ==
    /\ Finalize(n)
    /\ UNCHANGED recov
    /\ ledger' = LedgerAfterCommit(n)

RefinalizeS(n) ==
    /\ Refinalize(n)
    /\ UNCHANGED recov
    /\ ledger' = LedgerAfterCommit(n)

(* Every other inherited action pins ledger (the add-a-variable trap: one
   missing conjunct and TLC flips ledger freely, silently voiding every
   property; scratch-SilencePinned.cfg is the regression).  The R-suffix
   forms already pin recov. *)
PromiseS(p)           == PromiseR(p)           /\ UNCHANGED ledger
HonestRefuseS(p)      == HonestRefuseR(p)      /\ UNCHANGED ledger
VoteS(v)              == VoteR(v)              /\ UNCHANGED ledger
DeadlineVoteS(v)      == DeadlineVoteR(v)      /\ UNCHANGED ledger
RefuseVoteS(v)        == RefuseVoteR(v)        /\ UNCHANGED ledger
ByzEquivocateS(b)     == ByzEquivocateR(b)     /\ UNCHANGED ledger
ByzVoteEquivocateS(b) == ByzVoteEquivocateR(b) /\ UNCHANGED ledger
PushS(n)              == PushR(n)              /\ UNCHANGED ledger
RefinalizeVoidS(n)    == RefinalizeVoidR(n)    /\ UNCHANGED ledger
CrashS(n)             == CrashR(n)             /\ UNCHANGED ledger
DeliverS              == DeliverR              /\ UNCHANGED ledger
DropS                 == DropR                 /\ UNCHANGED ledger
TickS                 == TickR                 /\ UNCHANGED ledger

SInit ==
    /\ RInit
    /\ ledger = [e \in TallyEdges |-> <<>>]

SNext ==
    \/ \E p \in Participants : PromiseS(p) \/ HonestRefuseS(p)
    \/ \E v \in Voters : VoteS(v) \/ DeadlineVoteS(v) \/ RefuseVoteS(v)
    \/ \E b \in Byzantine : ByzEquivocateS(b) \/ ByzVoteEquivocateS(b)
    \/ \E n \in Nodes :
           PushS(n) \/ FinalizeS(n) \/ RefinalizeS(n) \/ RefinalizeVoidS(n)
           \/ CrashS(n) \/ AttachRecoveryS(n) \/ AttachTimeout(n)
    \/ DeliverS
    \/ DropS
    \/ TickS

SSpec == SInit /\ [][SNext]_varsS

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

(* TLC cannot evaluate membership in Seq(S); spell the function type out.
   The length bound is 2, TIGHTER than the ticket sketch's 3, and it is a
   real claim: the reverse chit lands at most once (~recov[e] in both
   attaches), and orig/reassert are together at most one entry because an
   edge transitions to "commit" at most once (Finalize writes pending
   edges only, Refinalize flips non-commit to commit, and commit is
   permanent under commit-wins — CommitStable). *)
TypeInvariantS ==
    /\ TypeInvariantR
    /\ DOMAIN ledger = TallyEdges
    /\ \A e \in TallyEdges :
          /\ Len(ledger[e]) <= 2
          /\ \A i \in DOMAIN ledger[e] : ledger[e][i] \in ChitS

(* THE CONVERGENCE VERDICT: in every reachable state the ledger-derived net
   equals the commit-present net — no reverse chit and no evidence order
   ever changes a tally's value.  Everyone who reconnects and replays the
   (append-only) ledger computes the same net the edge status already
   shows, whatever order the chits landed in. *)
ConvergesS == \A n \in Nodes : BalS(n) = BalCP(n)

(* Ledger/digest consistency: a ratification entry exists iff the edge
   committed, and a reverse entry exists iff recov is set. *)
LedgerCommitConsistentS ==
    \A e \in TallyEdges : RuleEffectS(e) <=> edge[e] = "commit"
LedgerRecovConsistentS ==
    \A e \in TallyEdges : recov[e] <=> HasReverseS(e)

(* Each chit kind at most once per tally, and the two ratification kinds
   are mutually exclusive (orig = ratified before any timeout, reassert =
   ratified after one — an edge commits once, under exactly one of the
   two). *)
KindOnceS ==
    \A e \in TallyEdges :
        /\ Cardinality(OrigIdxsS(e)) <= 1
        /\ Cardinality(RevIdxsS(e)) <= 1
        /\ Cardinality(ReassertIdxsS(e)) <= 1
        /\ ~(HasOrigS(e) /\ HasReassertS(e))

(* A re-assertion presupposes its timeout: every reassert entry sits after
   a reverse entry on the same tally (the evidence order the rule names). *)
ReassertAfterReverseS ==
    \A e \in TallyEdges :
        HasReassertS(e) =>
            /\ HasReverseS(e)
            /\ \A i \in RevIdxsS(e) : \A j \in ReassertIdxsS(e) : i < j

(* The ledger is append-only: no entry is ever removed or rewritten. *)
LedgerAppendOnlyS ==
    [][\A e \in TallyEdges :
          /\ Len(ledger'[e]) >= Len(ledger[e])
          /\ \A i \in DOMAIN ledger[e] : ledger'[e][i] = ledger[e][i]]_varsS

(* The settled headline, on the ledger-derived net (Recovery's
   SettledNoHonestShort reads Bal, whose "commit and not reversed" digest
   the silence rule deliberately replaces — a reasserted tally is reversed
   AND moves value, so the inherited form is reachably false here by the
   rule's own intent).  WaveDone is Recovery's: every chit stands good and
   every equivocation-reversible tally is reversed — with no equivocation
   producible that second conjunct is vacuous and WaveDone is "the lift
   committed fully".  The timeout-only ending (a tally that never commits)
   is deliberately NOT covered by this invariant: who ends short there is
   the containment sibling's enumeration, and no guard below forces both
   sides of a node to settle together. *)
NoHonestShortS == \A n \in Honest : BalS(n) >= Intended(n)

SettledNoHonestShortS == WaveDone => NoHonestShortS

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each     *)
(* VIOLATION is a reachability witness — the green verdicts above are       *)
(* meaningless without them).                                               *)
--------------------------------------------------------------------------------

(* A timeout reversal really attaches.  The violating trace is also the
   PROGRESS witness (R30/H1): TLC's shortest counterexample contains no
   vote, no finalisation and no referee — Tick past Expire, then
   AttachTimeout — i.e. a stalled honest giver frees its own credit with
   nobody else acting.  In the pinned regression cfg this must HOLD. *)
ProbeNoTimeout == ~(\E e \in TallyEdges : HasReverseS(e))

(* The wave moved at least one hop: two tallies carry reverse chits. *)
ProbeNoTimeoutWave ==
    ~(\E e1, e2 \in TallyEdges :
        e1 # e2 /\ HasReverseS(e1) /\ HasReverseS(e2))

(* A re-assertion really happens: a commit set lands on an already
   timed-out tally and the value moves after all.  The witnessed state is
   the same reverse-then-commit state RecoveryDoubleReverse's
   ProbeNoLateOrig pins — the two modules agree on the STATE and differ
   only in RuleEffect (there the late commit does not un-reverse; here it
   does). *)
ProbeNoReassert == ~(\E e \in TallyEdges : HasReassertS(e))

(* The ranking is load-bearing: the NAIVE "timeout wins" semantics — value
   moves only while no reverse chit is present, i.e. exactly
   RecoveryDoubleReverse's RuleEffect — agrees with the silence rule on
   every tally.  Deliberately FALSE: the violation is a reasserted tally,
   where timeout-wins would zero the value the commit set ratified.  If
   this ever HELD, the reassert kind would be dead weight and the rule
   indistinguishable from pure recovery. *)
TimeoutWinsEffectS(e) == RuleEffectS(e) /\ ~HasReverseS(e)

ProbeCommitLosesToTimeout ==
    \A e \in TallyEdges : TimeoutWinsEffectS(e) <=> RuleEffectS(e)

--------------------------------------------------------------------------------
(* Containment-study additions (13.48952).  Unlike the vacuity probes above  *)
(* these are expected to HOLD — a violation is a finding, not a witness.     *)
--------------------------------------------------------------------------------

(* THE EVIDENCE RANKING CANNOT BE CIRCUMVENTED (C9, the false-timeout
   question): no reverse chit ever lands on an already-ratified tally — a
   party cannot sign a timeout on a tally whose record already carries the
   commit set.  Stated over the ledger, independently of AttachTimeout's
   edge # "commit" guard: "orig" is exactly "ratified with no reverse yet
   present", a ratification stays (the edge never leaves "commit" under
   commit-wins), so a reverse AFTER an orig would need the guard to fail;
   a reverse BEFORE the ratification makes the ratification land as
   "reassert", not "orig".  Hence orig and reverse are mutually exclusive.
   If this is ever VIOLATED the guard is wrong — that is a bug report
   against the rule, not vacuity.  (The reverse-first ordering is pinned
   separately by ReassertAfterReverseS.) *)
ProbeNoTimeoutAfterCommit ==
    \A e \in TallyEdges : ~(HasOrigS(e) /\ HasReverseS(e))

(* Every reverse chit is signed by the tally's GIVER — the party freeing
   its own reserved credit (H1), never its partner.  Consequence for the
   silence geometry: the timeout wave cannot cross a party that never acts,
   because the reverse chit on a silent giver's tally would need that
   giver's own signature.  NOTE: with the equivocation licence ARMED this
   is FALSE by design (AttachRecoveryS lets either endpoint attach, the
   receiver included — see its header comment); check it only in configs
   where no equivocation is producible (every 13.4895* config so far). *)
ReverseByGiverS ==
    \A e \in TallyEdges :
        \A i \in RevIdxsS(e) : ledger[e][i].by = Giver(e)

================================================================================
