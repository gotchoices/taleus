----------------------------- MODULE PayeeReferee ------------------------------
(***************************************************************************)
(* "Payee decides", candidate 2 (13.4891), honest half: THE PAYEE IS STILL *)
(* THE ONLY COMMIT VOTER, and a REFEREE ACTS ONLY AS A TIMEKEEPER.  Linear *)
(* lift <<A, B, C, D>> (payer A, payee D), Voters = {D, R} with R a        *)
(* non-participant referee, CommitNeed = VoidNeed = 1 — but R NEVER CASTS  *)
(* A BASE C/NC VOTE: PRNext quantifies the inherited vote actions over     *)
(* Voters \ {Ref} only, so Vote(R) / DeadlineVote(R) / RefuseVote(R) /     *)
(* ByzVoteEquivocate(R) are never disjuncts and the payee's one C alone    *)
(* commits the lift (Cset is always a subset of {D}; RefSignsNothing pins  *)
(* that no base-layer signature of R's ever exists anywhere).              *)
(*                                                                         *)
(* The timekeeper's two facts are the module-local monotone booleans:      *)
(*   - receipt:  before the deadline (now < Expire), once R has SEEN the   *)
(*     payee's commit (Sig(Payee,"C") in held[Ref]), it may sign a RECEIPT.*)
(*     A commit with a receipt stands permanently (ReceiptNoReversal /     *)
(*     ReceiptBranchPaid).                                                 *)
(*   - rexpired: at/after the deadline, if it signed no receipt, R may     *)
(*     sign EXPIRED.  A commit without a receipt gives way to expired:     *)
(*     TimekeeperReverses (rexpired /\ ~receipt) licenses AttachExpired,   *)
(*     the full-route unwind — ExpiredReversibleEdges has its boundary     *)
(*     FIXED AT THE PAYEE (RIdx <= Pos(Payee) = the whole route, exactly   *)
(*     RecoveryPayee's geometry with a different licence), so the payer    *)
(*     side unwinds, every honest non-payee party ends even, and the cost  *)
(*     runs to the payee (FullUnwindEvenPR: Bal(D) = 0 against intended    *)
(*     +1 — the payee forfeits the payment and nothing more).  An honest   *)
(*     referee never holds both facts (ReceiptBlocksExpired): the now      *)
(*     guards + the mutual ~receipt/~rexpired guards exclude it.           *)
(*                                                                         *)
(* HEADLINE DEVIATION FROM THE TICKET SKETCH, recorded: the sketch said to *)
(* reuse Recovery's NoHonestShort verbatim in SettledNoHonestShortPR, but  *)
(* here the payee is HONEST and the expired branch is DESIGNED to cost it  *)
(* its payment (Bal(D) = 0 < Intended(D) = +1 at WaveDonePR), so the       *)
(* verbatim form is reachably FALSE by the rule's own intent.  The checked *)
(* headline therefore exempts the payee (NoHonestShortPR quantifies over   *)
(* Honest \ {Payee}) and a separate invariant pins the payee's loss to     *)
(* EXACTLY the forfeited payment (FullUnwindEvenPR: everyone ends at 0 —   *)
(* the payee gave nothing and got nothing, lift-model C12: a party that    *)
(* skipped the receipt and let the deadline pass harmed only itself).      *)
(* The prudent-payee lesson lives at the goods layer (C9, reasoning, not   *)
(* modelled): the payee WAITS FOR THE RECEIPT before it relies on the      *)
(* payment, because receipt is read god's-eye here — a signed receipt      *)
(* blocks the reversal even before the payee holds a copy.                 *)
(*                                                                         *)
(* No equivocation can occur (Byzantine = {}, AllowVoteEquiv = FALSE), so  *)
(* ProducedEquivs = {} throughout, ReversibleEdges (the equivocation       *)
(* layer's set) = {} and Recovery's own AttachRecovery is never licensed   *)
(* (GeometryInvPR / RecovOnlyByExpired) — every reversal here goes through *)
(* AttachExpired.  TimeLimit (2) > Expire (1), so BOTH windows are         *)
(* reachable under nondeterministic Tick/Deliver (C11 clock skew/delay):   *)
(* the pre-deadline receipt branch and the post-deadline expired branch.   *)
(* Note DeadlineVote(Payee) is live at now >= Expire — the honest payee    *)
(* may itself void a lift it no longer wants; VoidSafety covers that       *)
(* branch (one NC from the one base voter IS a deciding void count).      *)
(*                                                                         *)
(* THE ABUSE LAYER (13.4892, additive): the timekeeper turns BYZANTINE.    *)
(* Two switch-gated actions — ByzRefBoth (signs receipt AND expired in     *)
(* one step) and ByzRefExpiredOnly (signs expired with NO deadline guard   *)
(* and NO ~receipt guard) — are PRNext disjuncts guarded on               *)
(* Ref \in Byzantine plus a per-config switch (ByzRefBothOn /              *)
(* ByzRefExpiredOnlyOn, FALSE by default; abuse cfgs override them and     *)
(* Byzantine via CONSTANT x <- y definition overrides, the Nominator       *)
(* precedent), so the honest config's state graph is untouched (re-run     *)
(* regression recorded in the README).  Findings, per abuse cfg:           *)
(*   - PayeeRefereeBoth.cfg: double-signing is SELF-DEFEATING — the        *)
(*     referee's own receipt blocks its own expired (TimekeeperReverses    *)
(*     stays FALSE), the commit stands, nobody is short.                   *)
(*     ReceiptBlocksExpired is VIOLATED by design (it was the honest       *)
(*     guarantee); ReceiptOnlyWithCommit too (the byz receipt is blind).   *)
(*   - PayeeRefereeAbuse.cfg: a bogus expired alone is THE ATTACK — it     *)
(*     reverses a cleanly committed lift and THE PAYEE FORFEITS            *)
(*     (PayeeNeverShortOnGoodLift VIOLATED, the witnessed C6 price),       *)
(*     contained to the payee (SettledNoHonestShortPR still holds).        *)
(*   - PayeeRefereeColludePayer.cfg: referee + payer collusion is pinned   *)
(*     at walk-away (ColludePayerBal — the § 13.4882 ColludePinned shape). *)
(*   - PayeeRefereeSilent.cfg: a silent byzantine referee degrades to      *)
(*     candidate 1 — commit stands, nobody short (decision-layer liveness  *)
(*     kernel: LivePayeeRefereeSilent.tla).                                *)
(* One ORDERING finding beyond the ticket sketch, recorded: expired first, *)
(* receipt later (both switches on) FREEZES a running unwind mid-wave —    *)
(* nothing un-reverses (RecoveryStable holds), but an honest INTERMEDIARY  *)
(* caught mid-wave can be stranded short FOR GOOD                          *)
(* (ProbeNoFrozenShort's violation is the witness).  Evidence ranking for  *)
(* a provably double-signed timekeeper is the silence ticket's C2 scope    *)
(* (tallynet-formal-silence-recovery).                                     *)
(*                                                                         *)
(* Checked (SPECIFICATION PRSpec): INVARIANTS TypeInvariantPR,             *)
(* SettledNoHonestShortPR, FullUnwindEvenPR, ReceiptBranchPaid,            *)
(* ReceiptNoReversal, RecoStaysExpiredReversible, RecovOnlyByExpired,      *)
(* ReceiptBlocksExpired, ReceiptOnlyWithCommit, RefSignsNothing,           *)
(* GeometryInvPR, WaveOrderedPR, Atomicity, EdgeAtomicity, VoidSafety;     *)
(* PROPERTIES RecoveryStable, CommitStable, MonotonePR.  Expected: ALL     *)
(* HOLD.  Non-vacuity (scratch cfgs, each VIOLATED): ProbeNoReceipt,       *)
(* ProbeNoExpired, ProbeNoExpiredReversal, plus one deep witness per       *)
(* ending (both need -simulate, the 13.4881 reproduce note):               *)
(* ProbeNoFullExpiredUnwind (the unwind ending) and ProbeNoReceiptPaid     *)
(* (the receipt-stands-and-pays ending ReceiptBranchPaid conditions on).   *)
(* Add-a-variable                                                          *)
(* regression: scratch-PayeeRefereePinned.cfg (RecoveryEnabled = FALSE,    *)
(* Expire = 99 > TimeLimit so the referee's expired side is quiescent)     *)
(* where ProbeNoExpired and ProbeNoExpiredReversal must HOLD — certifying  *)
(* every wrapped base action pins the two new booleans and recov.          *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins discipline: Refinalize, AttachExpired   *)
(* and SignExpired stay live after every node has decided).  Run from      *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> PayeeReferee.tla     *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D, R}           \* the payee, plus the timekeeper referee
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* TimeLimit > Expire: both windows reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* The timekeeper.  A referee (voter, non-participant) so it is a reachable
   node — it holds and pushes signatures, Peers reaches it from everywhere —
   but PRNext never gives it a base vote action. *)
Ref == R

ASSUME Ref \in Voters /\ Ref \notin Participants

(* The base voters: everyone in Voters EXCEPT the timekeeper.  Here = {D},
   the payee — the sole commit/void voter. *)
BaseVoters == Voters \ {Ref}

--------------------------------------------------------------------------------

(* NOTE: receipt/rexpired are read GOD'S-EYE — TimekeeperReverses and the
   invariants read the booleans directly rather than a signed fact
   propagating through held/net (the same abstraction Recovery.tla uses for
   ProducedEquivs: a union over all held sets, accepted in the 13.4882
   review as sound for a single honest signer).  Sound here because exactly
   one referee signs each fact at most once and the attach actions are
   honest; a config where the receipt/expired DELIVERY schedule matters (a
   forged or withheld receipt, racing attachers with stale views) must
   first move the facts into the held/Signature layer.  Deliberately NOT
   modelled by widening Settlement.Faces — that would touch every existing
   config's state footprint. *)
VARIABLES
    receipt,   \* MONOTONE boolean: the referee signed a receipt for the
               \* payee's commit (before the deadline, having seen the C)
    rexpired   \* MONOTONE boolean: the referee signed expired (at/after
               \* the deadline, never having signed a receipt)

varsPR == <<held, decision, net, now, down, edge, recov, receipt, rexpired>>

RInitPR == RInit /\ receipt = FALSE /\ rexpired = FALSE

(* "Asked": the referee has seen the payee's commit vote. *)
PayeeHasCommitted == Sig(Payee, "C") \in held[Ref]

(* The licence for the expired unwind: the timekeeper signed expired and
   never signed a receipt.  Stable once true: rexpired is monotone and
   SignReceipt is guarded on ~rexpired, so receipt can never become TRUE
   after rexpired does. *)
TimekeeperReverses == rexpired /\ ~receipt

(* The reversal boundary is FIXED AT THE PAYEE — the party that forfeits —
   so the whole route is reversible: on this polyline Pos(Payee) = Len = 4
   and RIdx ranges over 2..4 (GeometryInvPR pins both).  Contrast Recovery's
   ReversibleEdges, whose boundary is the offender's position. *)
ExpiredBoundaryPos     == Pos(Payee)
ExpiredReversibleEdges == { e \in TallyEdges : RIdx(e) <= ExpiredBoundaryPos }

--------------------------------------------------------------------------------
(* The timekeeper's actions, and the expired unwind.                        *)
--------------------------------------------------------------------------------

(* Before the deadline, having seen the payee's commit and not having signed
   expired, the honest referee signs a receipt.  Mutually exclusive with
   SignExpired for an honest referee: the now guards put them in disjoint
   windows and each is guarded on the other's fact being unsigned. *)
SignReceipt ==
    /\ Ref \in Honest
    /\ Ref \notin down
    /\ now < Expire
    /\ PayeeHasCommitted
    /\ ~receipt
    /\ ~rexpired
    /\ receipt' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rexpired>>

(* At/after the deadline, never having signed a receipt, the honest referee
   signs expired.  A receipt signed at now = Expire - 1 followed by a Tick
   past Expire does NOT enable this — the ~receipt guard
   (ReceiptBlocksExpired pins the exclusion as an invariant). *)
SignExpired ==
    /\ Ref \in Honest
    /\ Ref \notin down
    /\ now >= Expire
    /\ ~receipt
    /\ ~rexpired
    /\ rexpired' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, receipt>>

(* The expired unwind: AttachRecovery's shape (an honest endpoint attaches a
   reversing chit, in wave order, idempotently) with the licence swapped —
   TimekeeperReverses instead of HasProof — and the boundary fixed at the
   payee instead of at the offender.  Reuses Recovery's recov variable,
   WaveReached ordering and Contribution/Bal value layer unchanged; like
   AttachRecovery it does not read the edge's settlement status (reversing a
   not-yet-good chit is harmless — Contribution is already 0 there). *)
AttachExpired(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ TimekeeperReverses
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ e \in ExpiredReversibleEdges
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov' = [recov EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, receipt, rexpired>>

--------------------------------------------------------------------------------
(* 13.4892: the byzantine timekeeper (the abuse layer).  Switch-gated AND    *)
(* Byzantine-gated so every honest config is untouched; each abuse cfg       *)
(* overrides the switches and Byzantine from its CONSTANTS block             *)
(* (CONSTANT x <- y definition overrides, the Nominator precedent).          *)
--------------------------------------------------------------------------------

(* Override targets for the abuse cfgs: Byzantine <- ByzRefValue puts the
   timekeeper (and nothing else) in Byzantine; a switch is turned on with
   <- SwitchOn. *)
ByzRefValue == {R}
SwitchOn    == TRUE

(* Which byzantine timekeeper actions a config enables — FALSE by default,
   so the honest PayeeReferee.cfg and every pre-13.4892 scratch cfg never
   reach the two actions below (and the silent-referee cfg keeps them off
   deliberately: Byzantine = {R} with both switches FALSE is a referee
   that can do NOTHING — silence). *)
ByzRefBothOn        == FALSE
ByzRefExpiredOnlyOn == FALSE

(* The byzantine timekeeper signs BOTH facts in one step — the double-sign
   the honest guards (now windows, ~receipt/~rexpired) exclude;
   ReceiptBlocksExpired is the invariant built to FAIL under this.
   SELF-DEFEATING as an attack: TimekeeperReverses = rexpired /\ ~receipt
   stays FALSE, so the referee's own receipt blocks its own expired and
   the payee's commit stands (finding 1).  No PayeeHasCommitted guard — a
   byzantine receipt may be blind (ReceiptOnlyWithCommit fails too,
   harmlessly: a receipt only ever protects the payee).  Monotone (sets
   TRUE only), every other variable pinned (the add-a-variable trap). *)
ByzRefBoth ==
    /\ ByzRefBothOn
    /\ Ref \in Byzantine
    /\ Ref \notin down
    /\ receipt'  = TRUE
    /\ rexpired' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov>>

(* The byzantine timekeeper signs a BOGUS expired: no deadline guard, no
   ~receipt guard, no sight of anything — the real attack (finding 2).  On
   a lift the payee committed cleanly (one an honest referee would have
   receipted), TimekeeperReverses goes TRUE and the full payee-boundary
   unwind runs: the payee forfeits its committed payment
   (PayeeNeverShortOnGoodLift VIOLATED — the witnessed attack) while every
   other party ends even (SettledNoHonestShortPR / FullUnwindEvenPR still
   hold — containment at the payee, C4/C5). *)
ByzRefExpiredOnly ==
    /\ ByzRefExpiredOnlyOn
    /\ Ref \in Byzantine
    /\ Ref \notin down
    /\ rexpired' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, receipt>>

--------------------------------------------------------------------------------
(* Recovery's actions wrapped to pin the two new booleans (the              *)
(* add-a-variable trap, twice: one missing UNCHANGED and TLC flips          *)
(* receipt/rexpired freely on that action, silently voiding every property; *)
(* scratch-PayeeRefereePinned.cfg is the regression).  The R-suffix forms   *)
(* already pin recov.                                                       *)
--------------------------------------------------------------------------------

PromisePR(p)           == PromiseR(p)           /\ UNCHANGED <<receipt, rexpired>>
HonestRefusePR(p)      == HonestRefuseR(p)      /\ UNCHANGED <<receipt, rexpired>>
VotePR(v)              == VoteR(v)              /\ UNCHANGED <<receipt, rexpired>>
DeadlineVotePR(v)      == DeadlineVoteR(v)      /\ UNCHANGED <<receipt, rexpired>>
RefuseVotePR(v)        == RefuseVoteR(v)        /\ UNCHANGED <<receipt, rexpired>>
ByzEquivocatePR(b)     == ByzEquivocateR(b)     /\ UNCHANGED <<receipt, rexpired>>
ByzVoteEquivocatePR(b) == ByzVoteEquivocateR(b) /\ UNCHANGED <<receipt, rexpired>>
PushPR(n)              == PushR(n)              /\ UNCHANGED <<receipt, rexpired>>
FinalizePR(n)          == FinalizeR(n)          /\ UNCHANGED <<receipt, rexpired>>
RefinalizePR(n)        == RefinalizeR(n)        /\ UNCHANGED <<receipt, rexpired>>
RefinalizeVoidPR(n)    == RefinalizeVoidR(n)    /\ UNCHANGED <<receipt, rexpired>>
CrashPR(n)             == CrashR(n)             /\ UNCHANGED <<receipt, rexpired>>
AttachRecoveryPR(n)    == AttachRecovery(n)     /\ UNCHANGED <<receipt, rexpired>>
DeliverPR              == DeliverR              /\ UNCHANGED <<receipt, rexpired>>
DropPR                 == DropR                 /\ UNCHANGED <<receipt, rexpired>>
TickPR                 == TickR                 /\ UNCHANGED <<receipt, rexpired>>

(* THE STRUCTURAL POINT (the "is this just a voting referee renamed?"
   comparison, § 13.4891): the vote disjuncts quantify over BaseVoters =
   Voters \ {Ref}, so there is NO action by which the referee produces a C
   or NC — the referee cannot cause a commit (or a base void).  Its whole
   power is SignReceipt / SignExpired / the AttachExpired licence — and,
   in the 13.4892 abuse cfgs, the switch-gated byzantine forms of the same
   two facts: still never a C or NC (RefSignsNothing holds in every abuse
   cfg too).
   AttachRecoveryPR is kept as a disjunct for structural fidelity to RNext;
   it is never enabled here (no equivocation is producible, so HasProof is
   FALSE and ReversibleEdges = {} — GeometryInvPR / RecovOnlyByExpired pin
   that every reversal goes through AttachExpired). *)
PRNext ==
    \/ \E p \in Participants : PromisePR(p) \/ HonestRefusePR(p)
    \/ \E v \in BaseVoters : VotePR(v) \/ DeadlineVotePR(v) \/ RefuseVotePR(v)
    \/ \E b \in Byzantine \ {Ref} : ByzEquivocatePR(b) \/ ByzVoteEquivocatePR(b)
    \/ \E n \in Nodes :
           PushPR(n) \/ FinalizePR(n) \/ RefinalizePR(n) \/ RefinalizeVoidPR(n)
           \/ CrashPR(n) \/ AttachRecoveryPR(n) \/ AttachExpired(n)
    \/ SignReceipt
    \/ SignExpired
    \/ ByzRefBoth
    \/ ByzRefExpiredOnly
    \/ DeliverPR
    \/ DropPR
    \/ TickPR

PRSpec == RInitPR /\ [][PRNext]_varsPR

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

TypeInvariantPR ==
    /\ TypeInvariantR
    /\ receipt \in BOOLEAN
    /\ rexpired \in BOOLEAN

(* The expired-branch quiescent state: every original chit stands good and
   every reversible tally (= the whole route) is reversed.  Reachable only
   via TimekeeperReverses — recov is written by AttachExpired alone here. *)
WaveDonePR ==
    /\ \A e \in TallyEdges : edge[e] = "commit"
    /\ \A e \in ExpiredReversibleEdges : recov[e]

(* THE HEADLINE, payee exempted (see the header): once the chits stand and
   the expired unwind has fully run, no honest party OTHER THAN THE PAYEE
   ends worse than it bargained for.  The payee's shortfall is the rule's
   intended forfeit, pinned exactly by FullUnwindEvenPR below. *)
NoHonestShortPR == \A n \in Honest \ {Payee} : Bal(n) >= Intended(n)

SettledNoHonestShortPR == WaveDonePR => NoHonestShortPR

(* The full unwind ends with NOBODY having moved value: every party at
   Bal = 0.  For the payer that is 0 > intended -1 (its payment came back);
   for the payee it is 0 < intended +1 — the forfeited payment, and nothing
   more (C12: the payee that skipped the receipt harmed only itself). *)
FullUnwindEvenPR == WaveDonePR => \A n \in Nodes : Bal(n) = 0

(* THE ATTACK INVARIANT (13.4892): on a GOOD lift — every chit committed,
   which needs the payee's own C — with no HONEST deadline expired (an
   honest referee's rexpired is always deadline- and ~receipt-gated;
   Ref \in Honest is config-constant, so under Byzantine = {R} that
   conjunct is vacuously true and the antecedent reduces to "the lift
   committed cleanly"), the payee is never short.  HOLDS in the honest
   module (an honest expired falsifies the antecedent, and without one no
   reversal is ever licensed) and in the silent and both-signed abuse
   configs; VIOLATED under ByzRefExpiredOnly, by design — the witnessed
   trace IS finding 2: a bogus expired forfeits a legitimately committed
   payment, the C6 price made concrete, borne by the party that accepted
   this timekeeper. *)
PayeeNeverShortOnGoodLift ==
    (/\ \A e \in TallyEdges : edge[e] = "commit"
     /\ ~(Ref \in Honest /\ rexpired))
    => Bal(Payee) >= Intended(Payee)

(* THE COALITION PIN (13.4892, finding 3 — referee + payer, the § 13.4882
   ColludePinned shape): at the unwound quiescent state the payer holds
   exactly what it had by never lifting (0 — the reversal returned its
   payment) and the payee exactly 0 (the forfeited payment).  A corollary
   of FullUnwindEvenPR, named separately so the walk-away comparison is a
   recorded verdict: the coalition gains NOTHING at the chit layer beyond
   the walk-away default; what it takes is the payee's committed lift.
   (Intermediary evenness is FullUnwindEvenPR itself.) *)
ColludePayerBal == WaveDonePR => (Bal(Payer) = 0 /\ Bal(Payee) = 0)

(* The receipt branch: a commit with a receipt stands permanently.  Once the
   receipt is signed and every chit is good, every party holds exactly its
   intended outcome — payer -1, payee +1, intermediaries and referee 0. *)
ReceiptBranchPaid ==
    (receipt /\ \A e \in TallyEdges : edge[e] = "commit")
        => \A n \in Nodes : Bal(n) = Intended(n)

(* A receipt blocks the reversal outright: no recovery chit can coexist with
   it (receipt forever excludes rexpired, the only licence). *)
ReceiptNoReversal == receipt => \A e \in TallyEdges : ~recov[e]

(* Nothing reverses past the payee boundary — the dual of Recovery's
   ReversedStaysReversible.  (On this route the set IS the whole route, so
   the real content is RecovOnlyByExpired + GeometryInvPR.) *)
RecoStaysExpiredReversible ==
    \A e \in TallyEdges : recov[e] => e \in ExpiredReversibleEdges

(* Every reversal was licensed by the timekeeper: recov moves only under
   TimekeeperReverses (stable once true), never via Recovery's equivocation
   licence — AttachRecovery is structurally dead here. *)
RecovOnlyByExpired == (\E e \in TallyEdges : recov[e]) => TimekeeperReverses

(* An honest referee that receipted never signs expired.  Holds in this
   honest module; the byzantine config (the abuse ticket) expects it to
   FAIL — that is the point there. *)
ReceiptBlocksExpired == receipt => ~rexpired

(* A receipt exists only on sight of the payee's commit — also the canary
   for an unpinned receipt variable (a base action missing its UNCHANGED
   would let receipt flip TRUE before any C exists). *)
ReceiptOnlyWithCommit == receipt => PayeeHasCommitted

(* The referee signs NOTHING at the base layer — no P/NP (not a
   participant), no C/NC (no vote disjunct quantifies over it).  Its only
   marks on the world are the receipt/rexpired booleans.  With Cset always
   a subset of {Payee}, the payee's C alone is what commits. *)
RefSignsNothing == \A n \in Nodes : \A s \in held[n] : s.signer # Ref

(* Boundary arithmetic pinned both ways, plus the equivocation layer's
   emptiness: ExpiredBoundaryPos = Pos(D) = 4, every edge delivers at or
   before it (RIdx 2, 3, 4), and Recovery's own ReversibleEdges stays {}
   (no equivocator is ever produced, so XStarPos = 0). *)
GeometryInvPR ==
    /\ ExpiredBoundaryPos = 4
    /\ ExpiredReversibleEdges = {{A, B}, {B, C}, {C, D}}
    /\ ReversibleEdges = {}

(* The wave order on the full chain (recov is monotone, so the implications
   are stable) — RecoveryPayee's WaveOrderedPayee verbatim. *)
WaveOrderedPR ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

(* The two booleans are monotone (an action property; with the expired side
   quiescent — the pinned scratch run — it also certifies no wrapped action
   flips them). *)
MonotonePR == [][(receipt => receipt') /\ (rexpired => rexpired')]_varsPR

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each     *)
(* VIOLATION is a reachability witness — the green verdicts above are       *)
(* meaningless without them).                                               *)
--------------------------------------------------------------------------------

ProbeNoReceipt         == ~receipt
ProbeNoExpired         == ~rexpired
ProbeNoExpiredReversal == ~(\E e \in TallyEdges : recov[e])
ProbeNoFullExpiredUnwind == ~(TimekeeperReverses /\ WaveDonePR)

(* The RECEIPT branch's full paid state — the twin of ProbeNoFullExpiredUnwind
   for the other ending: a receipt is signed AND every chit stands good, the
   exact antecedent ReceiptBranchPaid conditions on (without this witness that
   invariant could hold vacuously).  Its VIOLATION is the "receipted commit
   stands, everyone paid" ending the ticket asks to confirm alongside the
   unwind.  Deep (needs the full promise->vote->gossip->receipt->finalise
   prefix within now = 0) — run with -simulate. *)
ProbeNoReceiptPaid == ~(receipt /\ \A e \in TallyEdges : edge[e] = "commit")

(* 13.4892 ordering probes, for the two-switch cfgs (ByzRefBothOn AND
   ByzRefExpiredOnlyOn — expired may land first, both later).
   ProbeNoLateReceipt is deliberately FALSE there: its violation witnesses
   a receipt landing AFTER a reversal has already attached;
   RecoveryStable holding through the same geometry
   (scratch-PayeeRefereeBothOrder.cfg) is the "a late receipt un-reverses
   nothing" confirmation — recov is append-only and TimekeeperReverses is
   read only at attach time.
   ProbeNoFrozenShort is deliberately FALSE too, and its violation is the
   ORDERING FINDING the ticket sketch missed: on a FULLY COMMITTED lift
   (every edge "commit", so no pending-settlement transient explains the
   shortfall and committed edges are stable), once the late receipt lands
   TimekeeperReverses is FALSE forever, the wave freezes where it stands,
   and an honest intermediary caught mid-wave (upstream tally reversed,
   its own downstream one not) is short FOR GOOD — receipt/recov are
   monotone and committed edges are stable (CommitStable), so no action
   ever changes its balance again.  Deep (commit + partial wave + late
   receipt): needs -simulate.  What honest parties should do with proof of
   a double-signed timekeeper (finish the wave? treat the receipt as
   void?) is C2 evidence ranking — the silence ticket's scope, recorded in
   the README, not resolved here. *)
ProbeNoLateReceipt == ~(receipt /\ \E e \in TallyEdges : recov[e])
ProbeNoFrozenShort ==
    ~(/\ receipt /\ rexpired
      /\ \A e \in TallyEdges : edge[e] = "commit"
      /\ \E n \in Honest \ {Payee} : Bal(n) < Intended(n))

(* The SHARP attack witness (13.4892, finding 2's companion):
   PayeeNeverShortOnGoodLift's violation can be witnessed on a trace whose
   deadline has already passed — the same TIMING an honest referee's
   expired is allowed (the C11 honest-late shape), just without the
   receipt duty.  This probe pins the unambiguous attack: the payee
   forfeits its COMMITTED payment while the deadline has NOT EVEN PASSED
   (now < Expire) — a state no honest referee can produce (SignExpired is
   gated now >= Expire).  Stated on the payee's own receiving tally (its
   only tally: committed AND reversed, so Bal(Payee) = 0 < +1 right
   there) rather than on the whole-route commit, because the full
   all-commit + full-wave + zero-tick window is too narrow for random
   simulation to hit (530 k traces without a hit in the first attempt).
   Deliberately FALSE under ByzRefExpiredOnly; needs -simulate, whole
   violating prefix at now = 0 (the ProbeNoReceiptPaid narrowness note
   again). *)
ProbeNoEarlyExpiredForfeit ==
    ~(/\ now < Expire
      /\ \E e \in TallyEdges : Payee \in e /\ edge[e] = "commit" /\ recov[e])

================================================================================
