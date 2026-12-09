--------------------------------- MODULE Local ---------------------------------
(***************************************************************************)
(* The LOCAL-LIFT candidate, layer L0 (plan 13.4896, ticket 13.48961):     *)
(* can a lift be reduced to LOCAL realities — what each party decides for  *)
(* itself, plus the rights and duties it has with its DIRECT partners?     *)
(* A candidate under test, not a decision.  The rules (plan, rules 1-5):   *)
(*                                                                         *)
(*   1. Only the TERMINUS (payee) signs the outcome: its one C commits,    *)
(*      its one NC voids, and it may void early (before any C).            *)
(*   2. Commit propagates payee -> payer, 3. void payer -> payee: these    *)
(*      are the existing commit-wins edge mechanics (Finalize/Refinalize   *)
(*      + gossip), unchanged.                                              *)
(*   5. RELEASE, two-party (the L0 restriction): past Expire + Grace, on   *)
(*      a still-unratified tally, the RECEIVER may sign a release chit —   *)
(*      the receiver "signing the release" when its giver asks (the ask    *)
(*      is gossip; here it is simply the receiver's enabling condition).   *)
(*      A release frees the giver: the tally moves NO value, and a late    *)
(*      commit does NOT revive it (release outranks commit — the exact     *)
(*      OPPOSITE of Silence.tla's commit-outranks-timeout ranking, which   *)
(*      is why this module extends Recovery directly and does NOT reuse    *)
(*      Silence; the ranking here is RecoveryDoubleReverse's RuleEffect    *)
(*      verbatim, renamed).  Rule 4 (double signature) and the carried     *)
(*      release / confirmation are the L1/L2 sibling tickets.              *)
(*                                                                         *)
(* THE LEDGER.  One new variable over Recovery:                            *)
(*   rel : [TallyEdges -> Seq([kind: {"orig","release","reassert"},        *)
(*                             by: Nodes])]   append-only.                 *)
(* "orig" is the lift chit turning good (edge -> commit) with NO release   *)
(* present; "release" is the one two-party release chit, and in L0 its     *)
(* `by` is ALWAYS Receiver(e) (ReleaseByReceiverL); "reassert" exists in   *)
(* the kind set for the L2a sibling and is NEVER produced here             *)
(* (NoReassertL).  A commit that lands on an already-released tally        *)
(* appends NOTHING — the edge variable carries the ratification, the       *)
(* ledger's silence IS the ranking (LedgerCommitConsistentL pins           *)
(* HasOrigL <=> committed-with-no-release).  Release never lands after a   *)
(* commit (SignRelease's edge # "commit" guard + commit permanence), so    *)
(* orig and release are mutually exclusive on one tally                    *)
(* (ReleaseCommitExclusiveL — the Silence.ProbeNoTimeoutAfterCommit        *)
(* shape).                                                                 *)
(*                                                                         *)
(* THE VALUE RANKING (release wins):                                       *)
(*   RuleEffectL(e) == HasOrigL(e) /\ ~HasReleaseL(e)                      *)
(* — value moves iff a commit ratified the tally and no release is         *)
(* present.  BalCP (the raw commit-present digest, Silence's shape) and    *)
(* BalL legitimately DIVERGE on exactly one state: a tally released first  *)
(* and committed after (the in-flight race past Grace) — ConvergesL        *)
(* states the per-edge law that holds everywhere, and the divergence       *)
(* itself is the scratch ProbeDigestsAgreeL witness, the L0 weakness to    *)
(* report.                                                                 *)
(*                                                                         *)
(* THE RELEASE LICENCE is LOCAL and PER-TALLY: the acting party is the     *)
(* tally's own receiver, past the shared deadline plus a grace period      *)
(* (now >= Expire + Grace — the single global clock plus nondeterministic  *)
(* action timing is the C11 bounded-skew abstraction; Vote is              *)
(* deliberately not clock-guarded, so a commit IN FLIGHT can always race   *)
(* a release, whatever Grace is — Grace narrows the window, it cannot      *)
(* close it, and that is a finding, not a bug).  No wave order: releases   *)
(* on different tallies are independent two-party acts (contrast           *)
(* AttachTimeout's WaveReached).  The receiver's DUTY — respond to the     *)
(* ask by signing the release OR producing the commit — is honest-party    *)
(* behaviour: the "produce the commit" arm is the guard                    *)
(* Classify(held[n]) # "commit" (a receiver holding the proof ratifies,    *)
(* it does not release), and the "first seek the same release toward the   *)
(* payee" ordering is the SeekFirst switch (run with and without): when    *)
(* TRUE a receiver may release its giver only once its OWN give-tally is   *)
(* already released or committed.  A SILENT receiver => that tally never   *)
(* gets a release => it stays pending: that is the L0 trap the Break       *)
(* configs quantify (a giver whose upstream was released but whose         *)
(* downstream receiver is silent is stuck, and short if the commit then    *)
(* returns).                                                               *)
(*                                                                         *)
(* SIGNATURES ARE HELD, NOT GOD'S-EYE.  The per-tally rel ledger is the    *)
(* shared two-party record both endpoints hold (the edge/Finalize          *)
(* precedent) — visible to the tally's OWN endpoints only.  Nothing in L0  *)
(* carries a fact from one tally to another (the carried release is L1,    *)
(* the confirmation is L2); when those arrive they MUST travel through     *)
(* held/gossip, never a PayeeReferee-style god's-eye boolean — L0 sets     *)
(* the discipline by having no cross-tally fact at all.                    *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier: SignRelease (and commit-wins           *)
(* Refinalize) stay live after every node has decision-locked, so "all     *)
(* decided" is not a frontier.  The space is bounded by the finite         *)
(* signature set + TimeLimit alone (Grace adds no state — it only gates    *)
(* within the existing clock range; configs need Expire + Grace <=         *)
(* TimeLimit or the release window is unreachable).  The add-a-variable    *)
(* trap applies: every inherited action is wrapped with UNCHANGED rel      *)
(* (one missing conjunct silently voids every property);                   *)
(* scratch-LocalPinned.cfg is the regression (ReleaseEnabled = FALSE).     *)
(* recov stays INERT in every L0 config (RecoveryEnabled = FALSE), so      *)
(* Recovery's equivocation layer is structurally dead — RecovInertL pins   *)
(* it; how the release and the equivocation licences RANK against each     *)
(* other is the adversarial sibling's question, deliberately not decided   *)
(* here (note: an armed AttachRecovery would mask Bal but not BalL — the   *)
(* two value layers diverge; do not arm it without deciding the ranking).  *)
(***************************************************************************)

EXTENDS Recovery, Integers, Sequences, FiniteSets, TLC

CONSTANTS
    Grace,          \* ticks past Expire before a release may be signed —
                    \* "a grace period beyond the deadline, larger than
                    \* plausible clock skew" (plan rule 5)
    ReleaseEnabled, \* TRUE enables SignRelease; the pinned regression
                    \* config sets FALSE
    SeekFirst       \* TRUE gates a release on the receiver's own give-tally
                    \* being already released or committed (the honest
                    \* "first seek the same release toward the payee" order)

ASSUME Grace \in Nat
ASSUME ReleaseEnabled \in BOOLEAN
ASSUME SeekFirst \in BOOLEAN

VARIABLE
    rel     \* [TallyEdges -> Seq([kind: {"orig","release","reassert"},
            \*                     by: Nodes])], append-only.  The shared
            \* per-tally release/ratification record (see header).

varsL == <<held, decision, net, now, down, edge, recov, rel>>

ChitL == [kind: {"orig", "release", "reassert"}, by: Nodes]

OrigIdxsL(e)     == { i \in DOMAIN rel[e] : rel[e][i].kind = "orig" }
RelIdxsL(e)      == { i \in DOMAIN rel[e] : rel[e][i].kind = "release" }
ReassertIdxsL(e) == { i \in DOMAIN rel[e] : rel[e][i].kind = "reassert" }

HasOrigL(e)    == OrigIdxsL(e) # {}
HasReleaseL(e) == RelIdxsL(e) # {}

--------------------------------------------------------------------------------
(* The ledger-derived value layer: release wins.                             *)
--------------------------------------------------------------------------------

(* RecoveryDoubleReverse's RuleEffect, renamed: value moves iff the chit
   turned good AND no release chit is present.  Because orig is appended
   only with no release present and a release never lands after a commit,
   the second conjunct is belt over brace (ReleaseCommitExclusiveL) — kept
   so the ranking is stated where the value is computed. *)
RuleEffectL(e) == HasOrigL(e) /\ ~HasReleaseL(e)

ContributionL(n, e) ==
    IF RuleEffectL(e)
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContribL(_, _)
SumContribL(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionL(n, e) + SumContribL(n, S \ {e})

BalL(n) == SumContribL(n, { e \in TallyEdges : n \in e })

(* The raw COMMIT-PRESENT digest (Silence's BalCP shape): value read straight
   off the edge status, release-blind.  BalL = BalCP everywhere EXCEPT on a
   tally released first and committed after — the legitimate divergence the
   ranking creates (ProbeDigestsAgreeL witnesses it; ConvergesL below is the
   per-edge law that includes the release mask). *)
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
(* Actions: the two-party release, the orig-appending finalisation wrappers, *)
(* and every other inherited action pinned.                                  *)
--------------------------------------------------------------------------------

(* The honest "first seek toward the payee" order (SeekFirst = TRUE): n may
   release its giver only once every tally where n itself GIVES is already
   released or committed.  A polyline's payee gives on no tally, so it is
   unconstrained; on a cycle everyone gives on exactly one.  Stable once
   true (rel append-only, commit permanent), so SeekOrderedL below is a
   state invariant under SeekFirst.  NOTE: Giver is partial (defined for
   route edges only — Recovery's RIdx NOTE); every config pins TallyEdges =
   the route edges. *)
SeekFirstOK(n) ==
    \/ ~SeekFirst
    \/ \A f \in TallyEdges :
           Giver(f) = n => (HasReleaseL(f) \/ edge[f] = "commit")

(* RULE 5, the two-party release.  The RECEIVER of a still-unratified tally,
   past the deadline plus grace, signs the one release chit — freeing its
   giver at the cost of its own +1 on that tally.  Guards:
     - n = Receiver(e): L0's two-party restriction — ONLY the receiver's
       signature releases (a silent receiver => no release, ever: the L0
       trap).  The giver's "ask" is gossip, modelled as this enabling.
     - now >= Expire + Grace: the grace window (C11 bounded-skew — see
       header; Vote is not clock-guarded, so the in-flight race stays
       reachable at any Grace).
     - edge[e] # "commit": a release never lands on a ratified tally (the
       ranking's other face; note # "commit" also admits a VOID edge — a
       release there is value-inert either way, and commit-wins Refinalize
       can still flip such an edge to commit later, which is the race
       again).
     - Classify(held[n]) # "commit": the duty's "produce the commit" arm —
       a receiver holding the proof ratifies (Finalize/Refinalize) instead
       of signing away its own receipt.  A proof merely IN FLIGHT does not
       block the release: that is the race.
     - ~HasReleaseL(e): the release is single (KindOnceL).
     - SeekFirstOK(n): the optional honest ordering. *)
SignRelease(n) ==
    /\ ReleaseEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ now >= Expire + Grace
    /\ Classify(held[n]) # "commit"
    /\ SeekFirstOK(n)
    /\ \E e \in TallyEdges :
         /\ n = Receiver(e)
         /\ edge[e] # "commit"
         /\ ~HasReleaseL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "release", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov>>

(* The edges this finalisation turns to commit get their "orig" entry IFF no
   release is present — a commit landing on a released tally appends nothing
   (the ledger's silence is the ranking; the edge variable still records the
   ratification, which is where BalCP and BalL part ways).  rel is unprimed
   on the release test, i.e. the attach-time state (recov-pinning precedent
   from Silence.LedgerAfterCommit). *)
RelAfterCommit(n) ==
    [e \in TallyEdges |->
        IF edge'[e] = "commit" /\ edge[e] # "commit" /\ ~HasReleaseL(e)
        THEN Append(rel[e], [kind |-> "orig", by |-> n])
        ELSE rel[e]]

FinalizeL(n) ==
    /\ Finalize(n)
    /\ UNCHANGED recov
    /\ rel' = RelAfterCommit(n)

RefinalizeL(n) ==
    /\ Refinalize(n)
    /\ UNCHANGED recov
    /\ rel' = RelAfterCommit(n)

(* Recovery's equivocation-licensed attach, rel-pinned — kept as a disjunct
   for structural fidelity to RNext, and STRUCTURALLY DEAD in every L0
   config (RecoveryEnabled = FALSE; RecovInertL pins it).  See the header
   NOTE on the undecided cross-licence ranking before ever arming it. *)
AttachRecoveryL(n)    == AttachRecovery(n)    /\ UNCHANGED rel

(* Every other inherited action pins rel (the add-a-variable trap: one
   missing conjunct and TLC flips rel freely, silently voiding every
   property; scratch-LocalPinned.cfg is the regression).  The R-suffix
   forms already pin recov. *)
PromiseL(p)           == PromiseR(p)           /\ UNCHANGED rel
HonestRefuseL(p)      == HonestRefuseR(p)      /\ UNCHANGED rel
VoteL(v)              == VoteR(v)              /\ UNCHANGED rel
DeadlineVoteL(v)      == DeadlineVoteR(v)      /\ UNCHANGED rel
RefuseVoteL(v)        == RefuseVoteR(v)        /\ UNCHANGED rel
ByzEquivocateL(b)     == ByzEquivocateR(b)     /\ UNCHANGED rel
ByzVoteEquivocateL(b) == ByzVoteEquivocateR(b) /\ UNCHANGED rel
PushL(n)              == PushR(n)              /\ UNCHANGED rel
RefinalizeVoidL(n)    == RefinalizeVoidR(n)    /\ UNCHANGED rel
CrashL(n)             == CrashR(n)             /\ UNCHANGED rel
DeliverL              == DeliverR              /\ UNCHANGED rel
DropL                 == DropR                 /\ UNCHANGED rel
TickL                 == TickR                 /\ UNCHANGED rel

LInit ==
    /\ RInit
    /\ rel = [e \in TallyEdges |-> <<>>]

LNext ==
    \/ \E p \in Participants : PromiseL(p) \/ HonestRefuseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v) \/ RefuseVoteL(v)
    \/ \E b \in Byzantine : ByzEquivocateL(b) \/ ByzVoteEquivocateL(b)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ CrashL(n) \/ AttachRecoveryL(n) \/ SignRelease(n)
    \/ DeliverL
    \/ DropL
    \/ TickL

LSpec == LInit /\ [][LNext]_varsL

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

(* TLC cannot evaluate membership in Seq(S); spell the function type out.
   Len <= 2 is a real claim: release at most once (~HasReleaseL guard), orig
   at most once (an edge commits at most once under commit-wins, and only a
   no-release commit appends), reassert never (NoReassertL) — and orig and
   release never share a tally (ReleaseCommitExclusiveL), so in fact
   Len <= 1 in every L0 state; <= 2 is kept as the L1-ready bound. *)
TypeInvariantL ==
    /\ TypeInvariantR
    /\ DOMAIN rel = TallyEdges
    /\ \A e \in TallyEdges :
          /\ Len(rel[e]) <= 2
          /\ \A i \in DOMAIN rel[e] : rel[e][i] \in ChitL

(* Each chit kind at most once per tally. *)
KindOnceL ==
    \A e \in TallyEdges :
        /\ Cardinality(OrigIdxsL(e)) <= 1
        /\ Cardinality(RelIdxsL(e)) <= 1
        /\ Cardinality(ReassertIdxsL(e)) <= 1

(* L0 produces no re-assertion: the kind exists only for the L1/L2 siblings. *)
NoReassertL == \A e \in TallyEdges : ReassertIdxsL(e) = {}

(* THE TICKET'S EXCLUSIVITY PIN (the Silence.ProbeNoTimeoutAfterCommit
   shape): a ratification entry and a release never share a tally — a
   release only lands on an unratified tally (SignRelease's edge guard),
   and a commit landing after a release appends no orig.  Expected to HOLD;
   a violation is a bug report against the rule, not vacuity. *)
ReleaseCommitExclusiveL ==
    \A e \in TallyEdges : ~(HasOrigL(e) /\ HasReleaseL(e))

(* Ledger/digest consistency: an orig entry exists iff the edge committed
   WITH no release present (the release-then-commit tally has edge =
   "commit" and no orig — deliberately: the ledger's silence is the
   ranking). *)
LedgerCommitConsistentL ==
    \A e \in TallyEdges :
        HasOrigL(e) <=> (edge[e] = "commit" /\ ~HasReleaseL(e))

(* In L0 every release chit is signed by the tally's RECEIVER — the
   two-party restriction itself.  (The L1 carried release will relax who
   may PRESENT a release; the signature stays the receiver's.) *)
ReleaseByReceiverL ==
    \A e \in TallyEdges :
        \A i \in RelIdxsL(e) : rel[e][i].by = Receiver(e)

(* THE CONVERGENCE LAW (per-edge): the ledger-derived value effect equals
   the digest "committed and not released" in every reachable state — a
   tally's value is a function of (edge status, release presence) ALONE,
   whatever order the evidence landed in.  Everyone who reconnects and
   replays the shared records computes the same nets.  Note this is NOT
   BalL = BalCP: the release-blind digest legitimately diverges on the
   released-then-committed tally (ProbeDigestsAgreeL). *)
ConvergesL ==
    \A e \in TallyEdges :
        RuleEffectL(e) <=> (edge[e] = "commit" /\ ~HasReleaseL(e))

(* The ledger is append-only: no entry is ever removed or rewritten. *)
LedgerAppendOnlyL ==
    [][\A e \in TallyEdges :
          /\ Len(rel'[e]) >= Len(rel[e])
          /\ \A i \in DOMAIN rel[e] : rel'[e][i] = rel[e][i]]_varsL

(* Recovery's equivocation layer stays structurally dead in L0 configs
   (RecoveryEnabled = FALSE): no recovery chit ever attaches, so Recovery's
   Bal reduces to the plain commit digest.  Check only in configs where
   recovery is disarmed. *)
RecovInertL == \A e \in TallyEdges : ~recov[e]

(* NOBODY LOSES MORE THAN ONE UNIT: each node gives on at most one tally of
   a one-unit lift (route nodes are distinct), so its balance floor is -1 —
   the who-is-short magnitude bound, checked rather than assumed. *)
OneUnitFloorL == \A n \in Honest : BalL(n) >= -1

(* The headline quantity on the ledger-derived net. *)
NoHonestShortL == \A n \in Honest : BalL(n) >= Intended(n)

(* THE SETTLED HEADLINE, stated ONLY over the clean ending: when every tally
   committed and NO release is present anywhere, no honest party ends worse
   than its committed-lift intention.  The MIXED resting states — some
   tallies released, some committed — are deliberately NOT covered: they
   are exactly where L0's harm lives (a party whose receive-tally was
   released while its give-tally committed ends short), and the Break
   configs enumerate them via shape invariants and witness probes instead
   of forbidding them. *)
AllCommittedCleanL ==
    \A e \in TallyEdges : edge[e] = "commit" /\ ~HasReleaseL(e)

SettledNoHonestShortL == AllCommittedCleanL => NoHonestShortL

(* The all-void ending (the terminus's early void, open choice (a)): if
   every tally voided, nobody moved value — everyone ends exactly even.
   (A released tally that later voids is covered: both are value-inert.) *)
VoidEndEvenL ==
    (\A e \in TallyEdges : edge[e] = "void") =>
        (\A n \in Honest : BalL(n) = 0)

(* The SeekFirst ordering, as a state invariant (stable: rel append-only,
   commit permanent).  Check ONLY under SeekFirst = TRUE — with the switch
   off the order is deliberately free. *)
SeekOrderedL ==
    \A e \in TallyEdges :
        HasReleaseL(e) =>
            \A f \in TallyEdges :
                Giver(f) = Receiver(e) =>
                    (HasReleaseL(f) \/ edge[f] = "commit")

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each      *)
(* VIOLATION is a reachability witness — the green verdicts above are        *)
(* meaningless without them).                                                *)
--------------------------------------------------------------------------------

(* A release really attaches. *)
ProbeNoReleaseL == ~(\E e \in TallyEdges : HasReleaseL(e))

(* Two tallies released — the ask moved a hop (each release is still an
   independent two-party act; "moved" is the givers' behaviour, not a
   carried signature). *)
ProbeNoReleaseWaveL ==
    ~(\E e1, e2 \in TallyEdges :
        e1 # e2 /\ HasReleaseL(e1) /\ HasReleaseL(e2))

(* A commit really lands (the lift can complete at all). *)
ProbeNoCommitL == ~(\E e \in TallyEdges : edge[e] = "commit")

(* THE RACE: a tally released first and ratified after — a commit was in
   flight when the release fired (clock skew past Grace, C11).  The edge
   says commit, the ledger says released, value stays 0.  This is the L0
   weakness state the header names; the same state makes BalL and the
   release-blind BalCP diverge (ProbeDigestsAgreeL). *)
ProbeNoCommitAfterReleaseL ==
    ~(\E e \in TallyEdges : HasReleaseL(e) /\ edge[e] = "commit")

ProbeDigestsAgreeL == \A n \in Nodes : BalL(n) = BalCP(n)

(* AN HONEST PARTY REALLY ENDS SHORT BY THE RULE — the L0 harm is
   reachable: some honest party with no committed-lift stake to lose
   (Intended >= 0 — an intermediary, or anyone on a cycle) sits below zero
   WITH ITS RECEIVE-TALLY RELEASED — its give ratified, its receipt signed
   away, and (release outranks commit) no late proof can ever revive it.
   The released-receive conjunct is what separates this from the ordinary
   commit-order transient (a downstream tally committing before an upstream
   one, which heals when the proof arrives — Recovery's admitted
   transient #2).  (The polyline payer is excluded: its -1 IS its committed
   intention, and OneUnitFloorL caps everyone at -1.) *)
ProbeNoStrandL ==
    ~(\E n \in Honest :
        /\ Intended(n) >= 0
        /\ BalL(n) < 0
        /\ \E e \in TallyEdges : n = Receiver(e) /\ HasReleaseL(e))

(* The terminus's early void really ends the lift: every tally voided
   (rule 1's open choice (a) — its NC before any C; with an honest sole
   voter no C can coexist with its NC). *)
ProbeNoVoidEndL == ~(\A e \in TallyEdges : edge[e] = "void")

(* The clean all-committed-no-release ending really is reachable — the
   antecedent SettledNoHonestShortL conditions on.  Without this, that
   headline could hold vacuously (the symmetric partner of ProbeNoVoidEndL
   for VoidEndEvenL; the Recovery.ProbeNoFullRecovery shape). *)
ProbeNoCleanEndL == ~AllCommittedCleanL

================================================================================
