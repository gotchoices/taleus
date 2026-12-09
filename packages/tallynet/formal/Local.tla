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
(*                                                                         *)
(* ===== LAYER L1: THE CARRIED RELEASE (13.48962) ========================= *)
(*                                                                         *)
(* RULE 5+ (plan rule 5, carried): once a party's OWN RECEIVE-tally        *)
(* carries a release it has SEEN, that party may append a release chit to  *)
(* its OWN GIVE-tally unilaterally — no receiver signature — and pass the  *)
(* token on; so on to the payee, which has no give-tally and absorbs the   *)
(* loss.  Switch CarriedRelease (an overridable DEFINITION, the Recovery   *)
(* Nominator precedent, default FALSE) arms CarryRelease + the token       *)
(* transport; every L0 config is behaviour-identical with it off           *)
(* (CarryInertL + the LocalDirectOff exhaustive re-run are the             *)
(* regression).                                                            *)
(*                                                                         *)
(* VISIBILITY IS HELD, NOT GOD'S-EYE (the ticket's central constraint).    *)
(* A release chit is held by its SIGNER from the moment it signs; EVERY    *)
(* other party — the tally's other endpoint included — holds it only once  *)
(* the token has been DELIVERED to it.  Encoding: SeenRelsL(n) =           *)
(* SignedRelsL(n) (chits n itself signed, derived from rel's by-field)     *)
(* \cup rheld[n] (tokens delivered to n); transport is rnet (in-flight     *)
(* token messages) via CarryRelease's own atomic queue to the give-tally   *)
(* partner (appending to the shared record initiates its sync; the         *)
(* partner's VISIBILITY still waits for DeliverReleaseL) plus the          *)
(* PushReleaseL/DeliverReleaseL re-gossip ("W may SHOW the release to X"). *)
(* This is exactly what PayeeReferee.tla's receipt/rexpired NOTE declined  *)
(* to do (it read the booleans god's-eye, sound there for one honest       *)
(* signer whose delivery schedule never mattered): here WHO HAS SEEN the   *)
(* release IS the question — the carry licence races in-flight commits,    *)
(* and a token can outlive or predecease its carrier — so the licence      *)
(* reads SeenRelsL only.  God's-eye reads of rel remain in (i) the value   *)
(* layer BalL (analyst's accounting, not a party's action), (ii) the       *)
(* ~HasReleaseL dedup guards (prunes a value-identical duplicate chit —    *)
(* modelling economy, visibility-irrelevant), and (iii) property           *)
(* ANTECEDENTS (CarryRestL — conditioning a resting state is not an        *)
(* action).                                                                *)
(*                                                                         *)
(* THE CARRY GUARDS, three decisions pinned:                               *)
(*   1. ORDERED LICENCE, not WaveReached (deviation from the ticket        *)
(*      sketch, recorded — the PayeeReferee.FinishFrozenWave lesson):      *)
(*      WaveReached's base case (RIdx = 2) holds unconditionally and       *)
(*      would license the PAYER to START a fresh unwind of a tally whose   *)
(*      giver was never released.  The licence here is "n has SEEN a       *)
(*      release on the tally where n is RECEIVER", which enforces the      *)
(*      payer->payee wave order with NO unconditional base case: a chain   *)
(*      must be seeded by a genuine two-party release (CarryOrderedChainL  *)
(*      pins it), and a polyline's payer (no receive-tally) can never      *)
(*      carry.  The no-wave-guard leg is CarryOrdered = FALSE (any seen    *)
(*      release licenses any give) — run and reported, not committed.      *)
(*   2. NO edge # "commit" GUARD — carry may land on an already-ratified   *)
(*      give-tally, REVERSING it (rule 5+'s explicit "void or reverse"):   *)
(*      RuleEffectL = HasOrigL /\ ~HasReleaseL already zeroes it, no new   *)
(*      ranking needed.  Without the reverse arm the C11 race would        *)
(*      re-strand whoever a commit outran, and the loss would NOT run to   *)
(*      the payee — the resting states the ticket names (payee, or a       *)
(*      dropout) are only exhaustive with it.  Consequence: the L0         *)
(*      invariants ReleaseCommitExclusiveL / LedgerCommitConsistentL /     *)
(*      ReleaseByReceiverL hold only with CarriedRelease off; L1 configs   *)
(*      check the weakened LedgerCommitConsistentCL / ReleaseByEndpointL   *)
(*      instead (ConvergesL survives unchanged — the value law never      *)
(*      cared which side signed).                                          *)
(*   3. NO clock guard and NO Classify # "commit" guard: a carry is only   *)
(*      enabled once some release exists, and SignRelease is already       *)
(*      clock-gated, so carries are inherently post-window; and the        *)
(*      duty's "produce the commit" arm does not apply — a carrier's own   *)
(*      receipt is already signed away, and the carried release outranks   *)
(*      the proof by design (a holder of the full commit set may still     *)
(*      carry: that is the reverse arm, not a modelling accident).         *)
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

(* L1 switches — overridable DEFINITIONS, not CONSTANTS (the Recovery
   Nominator precedent): the defaults below keep every L0 config untouched
   (no .cfg edit, no new constant assignment); an L1 config overrides from
   its cfg (CONSTANT CarriedRelease <- CarriedReleaseValue — TLC definition
   override). *)
CarriedRelease == FALSE  \* TRUE arms CarryRelease + the token transport
CarryOrdered   == TRUE   \* TRUE: carry licensed only by a seen release on
                         \* n's OWN receive-tally (the wave order, held
                         \* form); FALSE: any seen release licenses — the
                         \* no-wave-guard sweep leg (header decision 1)

VARIABLES
    rel,    \* [TallyEdges -> Seq([kind: {"orig","release","reassert"},
            \*                     by: Nodes])], append-only.  The shared
            \* per-tally release/ratification record (see header).
    rheld,  \* [Nodes -> SUBSET TallyEdges]: the release tokens DELIVERED
            \* to each node (L1; frozen at {} with CarriedRelease off).
            \* A node also holds every chit it signed itself — SeenRelsL.
    rnet    \* in-flight token messages [to: Nodes, rels: SUBSET
            \* TallyEdges], a SET (idempotent re-sends collapse); the
            \* release-layer mirror of net (L1; frozen at {} off).

varsL == <<held, decision, net, now, down, edge, recov, rel, rheld, rnet>>

ChitL == [kind: {"orig", "release", "reassert"}, by: Nodes]

OrigIdxsL(e)     == { i \in DOMAIN rel[e] : rel[e][i].kind = "orig" }
RelIdxsL(e)      == { i \in DOMAIN rel[e] : rel[e][i].kind = "release" }
ReassertIdxsL(e) == { i \in DOMAIN rel[e] : rel[e][i].kind = "reassert" }

HasOrigL(e)    == OrigIdxsL(e) # {}
HasReleaseL(e) == RelIdxsL(e) # {}

(* A release chit whose signer is the tally's GIVER — only CarryRelease
   produces these (SignRelease signs as receiver), so this is "the tally
   was carried-released" (the L1 chit).  *)
CarriedRelL(e) == \E i \in RelIdxsL(e) : rel[e][i].by = Giver(e)

(* RELEASE VISIBILITY (header: held, not god's-eye).  SignedRelsL(n): the
   released tallies whose release chit n signed ITSELF (held from the
   signing instant — derived from rel's by-field, no extra state).
   SeenRelsL(n): those plus the tokens delivered to n.  Every
   release-reading ACTION guard goes through SeenRelsL. *)
SignedRelsL(n) == { e \in TallyEdges : \E i \in RelIdxsL(e) : rel[e][i].by = n }
SeenRelsL(n)   == SignedRelsL(n) \cup rheld[n]

(* The tally that DELIVERS at the payee — its receive-tally, the chain's
   last stop (unique: every node receives on exactly one route edge;
   partial like Giver/Receiver — the Recovery RIdx NOTE — and sound under
   every config's TallyEdges = route-edges pin). *)
PayeeEdgeL == CHOOSE e \in TallyEdges : Receiver(e) = Payee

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
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet>>

(* RULE 5+, the CARRIED release (L1; dead with CarriedRelease = FALSE).
   An honest party that has SEEN a release on the tally where it is
   RECEIVER (its own receipt is gone — it signed that release itself, or
   the token reached it) appends a release chit to the tally where it is
   GIVER, unilaterally, and queues the new chit's token to that tally's
   receiver (appending to the shared record initiates its sync; the
   partner SEES it only on DeliverReleaseL).  Guard decisions — ordered
   licence, the reverse arm (no edge guard), no clock/Classify guard —
   are the header's three pins.  ~HasReleaseL keeps the release single
   (KindOnceL); it also makes a carry onto a tally the receiver already
   two-party-released a no-op, which is the benign face of the L0/L1
   interaction. *)
CarryRelease(n) ==
    /\ CarriedRelease
    /\ n \in Honest
    /\ n \notin down
    /\ \E f \in TallyEdges :
         /\ f \in SeenRelsL(n)
         /\ CarryOrdered => n = Receiver(f)
    /\ \E e \in TallyEdges :
         /\ n = Giver(e)
         /\ ~HasReleaseL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "release", by |-> n])]
         /\ rnet' = rnet \cup {[to |-> Receiver(e), rels |-> {e}]}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld>>

(* Token re-gossip ("W may SHOW the release to X"): a node re-offers
   everything it has seen to a peer that lacks some of it — Push's exact
   shape (subset + in-flight dedup) on the release layer.  In ordered mode
   this is mostly redundant with CarryRelease's own queue (only the next
   giver's licence reads a token); the unordered leg leans on it. *)
PushReleaseL(n) ==
    /\ CarriedRelease
    /\ n \notin down
    /\ SeenRelsL(n) # {}
    /\ \E m \in Peers(n) :
        LET msg == [to |-> m, rels |-> SeenRelsL(n)] IN
            /\ ~(SeenRelsL(n) \subseteq SeenRelsL(m))
            /\ msg \notin rnet
            /\ rnet' = rnet \cup {msg}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld>>

(* Token delivery, Deliver's shape: any in-flight token message, any
   order; a message to a down node waits forever (same as net).  Under
   NetGC the redundant leftovers are collapsed (the GCed soundness
   argument verbatim: delivering a subset of what the target already sees
   is a no-op under union-merge). *)
DeliverReleaseL ==
    /\ CarriedRelease
    /\ \E msg \in rnet :
        /\ msg.to \notin down
        /\ rheld' = [rheld EXCEPT ![msg.to] = @ \cup msg.rels]
        /\ LET rest == rnet \ {msg}
           IN rnet' =
                IF NetGC
                THEN { m \in rest :
                         ~(m.rels \subseteq (SignedRelsL(m.to) \cup rheld'[m.to])) }
                ELSE rest
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel>>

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
    /\ UNCHANGED <<rheld, rnet>>

RefinalizeL(n) ==
    /\ Refinalize(n)
    /\ UNCHANGED recov
    /\ rel' = RelAfterCommit(n)
    /\ UNCHANGED <<rheld, rnet>>

(* Recovery's equivocation-licensed attach, rel-pinned — kept as a disjunct
   for structural fidelity to RNext, and STRUCTURALLY DEAD in every L0
   config (RecoveryEnabled = FALSE; RecovInertL pins it).  See the header
   NOTE on the undecided cross-licence ranking before ever arming it. *)
AttachRecoveryL(n)    == AttachRecovery(n)    /\ UNCHANGED <<rel, rheld, rnet>>

(* Every other inherited action pins rel AND the L1 token layer (the
   add-a-variable trap: one missing conjunct and TLC flips rel/rheld/rnet
   freely, silently voiding every property; scratch-LocalPinned.cfg and
   scratch-LocalCarryPinned.cfg are the regressions).  The R-suffix
   forms already pin recov. *)
PromiseL(p)           == PromiseR(p)           /\ UNCHANGED <<rel, rheld, rnet>>
HonestRefuseL(p)      == HonestRefuseR(p)      /\ UNCHANGED <<rel, rheld, rnet>>
VoteL(v)              == VoteR(v)              /\ UNCHANGED <<rel, rheld, rnet>>
DeadlineVoteL(v)      == DeadlineVoteR(v)      /\ UNCHANGED <<rel, rheld, rnet>>
RefuseVoteL(v)        == RefuseVoteR(v)        /\ UNCHANGED <<rel, rheld, rnet>>
ByzEquivocateL(b)     == ByzEquivocateR(b)     /\ UNCHANGED <<rel, rheld, rnet>>
ByzVoteEquivocateL(b) == ByzVoteEquivocateR(b) /\ UNCHANGED <<rel, rheld, rnet>>
PushL(n)              == PushR(n)              /\ UNCHANGED <<rel, rheld, rnet>>
RefinalizeVoidL(n)    == RefinalizeVoidR(n)    /\ UNCHANGED <<rel, rheld, rnet>>
CrashL(n)             == CrashR(n)             /\ UNCHANGED <<rel, rheld, rnet>>
DeliverL              == DeliverR              /\ UNCHANGED <<rel, rheld, rnet>>
DropL                 == DropR                 /\ UNCHANGED <<rel, rheld, rnet>>
TickL                 == TickR                 /\ UNCHANGED <<rel, rheld, rnet>>

LInit ==
    /\ RInit
    /\ rel = [e \in TallyEdges |-> <<>>]
    /\ rheld = [n \in Nodes |-> {}]
    /\ rnet = {}

LNext ==
    \/ \E p \in Participants : PromiseL(p) \/ HonestRefuseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v) \/ RefuseVoteL(v)
    \/ \E b \in Byzantine : ByzEquivocateL(b) \/ ByzVoteEquivocateL(b)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ CrashL(n) \/ AttachRecoveryL(n) \/ SignRelease(n)
           \/ CarryRelease(n) \/ PushReleaseL(n)
    \/ DeliverL
    \/ DeliverReleaseL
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
    /\ rheld \in [Nodes -> SUBSET TallyEdges]
    /\ \A m \in rnet :
          /\ m \in [to: Nodes, rels: SUBSET TallyEdges]
          /\ m.rels # {}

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

--------------------------------------------------------------------------------
(* L1 (carried release) properties — checked only by LocalCarried* configs; *)
(* with CarriedRelease = FALSE the token layer is frozen (CarryInertL).     *)
--------------------------------------------------------------------------------

(* The L0 regression pin: with CarriedRelease off, the token layer never
   moves (checked as a positive invariant in the L0 re-run leg). *)
CarryInertL == rnet = {} /\ \A n \in Nodes : rheld[n] = {}

(* No counterfeit token: everything delivered or in flight names a tally
   whose release chit really exists (honest configs; a byzantine token
   forger is the adversarial sibling's question). *)
TokenGenuineL ==
    /\ \A n \in Nodes : \A e \in rheld[n] : HasReleaseL(e)
    /\ \A m \in rnet : \A e \in m.rels : HasReleaseL(e)

(* Every release chit is signed by one of the tally's own endpoints: the
   receiver (rule 5, two-party) or the giver (rule 5+, carried).  The L1
   replacement for ReleaseByReceiverL. *)
ReleaseByEndpointL ==
    \A e \in TallyEdges : \A i \in RelIdxsL(e) : rel[e][i].by \in e

(* LedgerCommitConsistentL minus the direction the reverse arm breaks
   (header decision 2): orig still only ever lands on a committed edge, and
   a committed edge with no release carries its orig — but orig AND release
   may now share a tally (the carried REVERSAL; ProbeNoReverseCarryL is its
   witness). *)
LedgerCommitConsistentCL ==
    \A e \in TallyEdges :
        /\ HasOrigL(e) => edge[e] = "commit"
        /\ (edge[e] = "commit" /\ ~HasReleaseL(e)) => HasOrigL(e)

(* "Finish, never start" (header decision 1), as a state invariant: every
   carried (giver-signed) release sits immediately downstream of a released
   tally, so by induction every chain grounds in a receiver-signed two-party
   release.  Stable: the licence read SeenRelsL at carry time, SeenRelsL
   only names genuinely released tallies (TokenGenuineL), and releases are
   append-only.  Check under CarryOrdered = TRUE; the unordered leg expects
   it VIOLATED (the payer-start witness). *)
CarryOrderedChainL ==
    \A e \in TallyEdges :
        CarriedRelL(e) =>
            \E f \in TallyEdges : Receiver(f) = Giver(e) /\ HasReleaseL(f)

(* THE -WRITEUP CLAIM: a release frees the giver FOR GOOD.  Definitionally
   immediate from RuleEffectL's ~HasReleaseL conjunct; its force is
   LedgerAppendOnlyL (the chit is never removed) — under L1 nothing brings
   a released tally's value back: a late commit still ratifies the edge but
   moves nothing (ProbeNoLateCommitRevivesL witnesses reachability).  That
   changes under L2a's reassert — the sibling's question. *)
ReleaseFreesGiverL ==
    \A e \in TallyEdges : HasReleaseL(e) => ~RuleEffectL(e)

(* Resting-state conditioners (god's-eye in the CONDITION only — header).
   AllDealtL: every tally ratified or released (the void endings are
   VoidEndEvenL's).  CarryRestL: the carried wave has run everywhere it
   still can — every tally whose giver is alive and whose own receive-tally
   is released is itself released (a live licensed carrier that has not yet
   carried, or whose token is still in flight, is MID-WAVE — Recovery's
   transient #3, excluded exactly as WaveDone excludes it). *)
AllDealtL == \A e \in TallyEdges : edge[e] = "commit" \/ HasReleaseL(e)

CarryRestL ==
    \A e \in TallyEdges :
        (/\ Giver(e) \notin down
         /\ \E f \in TallyEdges : Receiver(f) = Giver(e) /\ HasReleaseL(f))
            => HasReleaseL(e)

(* THE L1 HEADLINE — containment restored at rest: once every tally is
   dealt with and the carried wave has run, no LIVE honest party except the
   PAYEE ends short.  The payee exemption mirrors PayeeReferee's
   NoHonestShortPR: the payee is the loss sink by design — its receive
   released means its payment forfeited (BalL = 0 < Intended = 1), nothing
   more; a dark party may also rest short (the dropout sink — the loss ends
   at whoever stops passing the token on). *)
CarriedContainmentL ==
    (AllDealtL /\ CarryRestL) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalL(n) >= Intended(n)

(* The payee-sink exactness: when the chain reached the payee's own
   receive-tally, the payee's loss is EXACTLY the forfeited payment. *)
PayeeSinkEvenL ==
    (AllDealtL /\ CarryRestL /\ HasReleaseL(PayeeEdgeL)) => BalL(Payee) = 0

(* The ring's rest law (circular configs, Crashed = {}): downstream closure
   on a cycle is the whole ring, so at rest the lift either committed clean
   or fully unwound — either way everyone ends exactly even. *)
RingCarriedEvenL ==
    (AllDealtL /\ CarryRestL) => \A n \in Honest : BalL(n) = 0

(* L1 vacuity probes (deliberately FALSE, scratch cfgs, -simulate). *)

(* A unilateral carried release really attaches. *)
ProbeNoCarryL == ~(\E e \in TallyEdges : CarriedRelL(e))

(* It is passed on — two tallies carried-released: the token moved. *)
ProbeNoCarryWaveL ==
    ~(\E e1, e2 \in TallyEdges :
        e1 # e2 /\ CarriedRelL(e1) /\ CarriedRelL(e2))

(* The loss really runs all the way to the payee: its own receive-tally
   carried-released by its giver. *)
ProbeNoPayeeSinkL == ~CarriedRelL(PayeeEdgeL)

(* A late commit lands on a carried-released tally: edge ratified, no orig
   (release was present at the flip), value stays 0 — "a late commit does
   not revive it" is non-vacuous. *)
ProbeNoLateCommitRevivesL ==
    ~(\E e \in TallyEdges :
        CarriedRelL(e) /\ edge[e] = "commit" /\ ~HasOrigL(e))

(* The REVERSE arm really fires (header decision 2): a carried release
   lands on an already-committed tally — orig and release share it, and the
   ranking zeroes it. *)
ProbeNoReverseCarryL ==
    ~(\E e \in TallyEdges : HasOrigL(e) /\ HasReleaseL(e))

================================================================================
