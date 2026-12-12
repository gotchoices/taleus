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
(* configs quantify (a giver whose payer side was released but whose      *)
(* payee-side receiver is silent is stuck, and short if the commit then    *)
(* returns).                                                               *)
(*                                                                         *)
(* RULE 5 FALLBACK (13.4897) — the THIRD release behaviour, the rule as    *)
(* the developer's notes describe it (switch SeekFallback, an overridable  *)
(* definition defaulting FALSE, so every pre-existing config is            *)
(* byte-identical).  The receiver FIRST seeks the same release toward the  *)
(* payee: the moment its own gives are all dealt with (OwnGivesDoneL — the *)
(* seek succeeded, or the commit proof settled them) it may sign at once,  *)
(* no clock; and past a PER-TALLY deadline it signs regardless —           *)
(* ReleaseTimeL(e) = Expire + Grace + PositionL(e) * Step, where           *)
(* PositionL(e) counts the hops a tally sits from the payee (the payee's   *)
(* own receive-tally is 0, rising toward the payer), so a deadline falls   *)
(* LATER the closer the tally sits to the payer and a receiver has time    *)
(* to finish asking toward the payee before it must answer toward the      *)
(* payer.  Step = 0 collapses every deadline to the flat Expire + Grace    *)
(* gate.  SeekFallback and SeekFirst are SEPARATE MODES: fallback configs  *)
(* set SeekFirst = FALSE — the seek is intrinsic to the fallback gate, the *)
(* strict flat ordering must not stack on top (the ASSUME by the switch    *)
(* rejects both at once).  THE DUTY: under the fallback an honest live     *)
(* receiver past ReleaseTimeL(e), holding no commit proof, on an           *)
(* unsettled unreleased tally MUST sign — withholding past that point is   *)
(* a breach, not a choice.  This safety model (bounded BFS, no fairness)   *)
(* cannot force it, and withholding by an honest node is NOT modelled as   *)
(* a new action: a node that withholds there is behaving byzantinely, and  *)
(* byzantine withholding is already scheduling (Push/Deliver are           *)
(* optional).  The positive obligation ("eventually signs") is a liveness  *)
(* claim, deferred — argued, not checked: SignRelease stays enabled from   *)
(* the deadline on (its guards only widen: now is monotone, and nothing    *)
(* new blocks an append), so any weak-fairness LiveSpec would discharge    *)
(* it; an exhaustive liveness run is left to a later ticket if wanted.     *)
(*                                                                         *)
(* DELIVERY BOUND (13.48971, switches DelayBound / Delay — overridable     *)
(* definitions defaulting FALSE / 0, so every pre-existing config is       *)
(* byte-identical).  The fallback's safety hangs on the outcome            *)
(* propagating payer-ward FASTER than the per-position deadlines fall      *)
(* due; with unbounded delivery (the default) there is, for ANY finite     *)
(* Step, a schedule where a payer-side deadline fires before the outcome   *)
(* arrives — that dependence is itself the key finding.  DelayBound =      *)
(* TRUE restricts exploration to the schedules a real network can          *)
(* promise: a message between two LIVE parties arrives within Delay        *)
(* ticks of being sent.  ENCODING (the soundness requirement): each        *)
(* in-flight signature message carries its OWN birth tick — msgs is a      *)
(* set of [to, sigs, born] mirroring net's live content — and TickL may    *)
(* not advance now past born + Delay while a live-destined stamped         *)
(* message is pending.  A single global "ticks since the network was       *)
(* busy" counter would be UNSOUND: a message sent into an already-busy     *)
(* network would inherit a high counter and be forced to deliver early,    *)
(* a strict SUBSET of the per-message-timely schedules, and a green        *)
(* invariant over it would be overclaimed.  Per-message stamps allow       *)
(* every timely schedule (each message may sit its full Delay regardless   *)
(* of other traffic) and forbid every late one — the faithful superset.    *)
(* Messages to down destinations are exempt (the bound is between LIVE     *)
(* parties; they wait forever, matching net), and the exemption reads      *)
(* CURRENT down, so a destination crashing after the send frees the        *)
(* clock.  SCOPE: the stamp layer covers the signature network net ONLY    *)
(* — rnet and cnet are frozen empty in every config this knob is used      *)
(* with (L1/L2 off), so the outcome evidence racing the deadlines          *)
(* travels entirely in net.  NOTE (limitation): byzantine broadcasts       *)
(* (ByzEquivocateL / ByzVoteEquivocateL) and LocalDirectOff's DPushOff     *)
(* also feed net but are NOT stamped — under the knob their messages       *)
(* stay unbounded, which only WIDENS the schedule set (superset-safe       *)
(* for invariants); a study arming DelayBound together with               *)
(* CarriedRelease, ConfirmRace or byzantine senders must first extend      *)
(* the stamp set to those producers.  NetGC is incompatible (GC would      *)
(* collapse a net message without touching its stamp, and the orphan       *)
(* stamp would hold the clock against a message nothing can deliver);     *)
(* the ASSUME below rejects the pair.  NO SPURIOUS DEADLOCK: every         *)
(* stamp group is backed by at least as many in-flight net copies          *)
(* (StampBackedL, checked), so whenever the guard blocks TickL,            *)
(* DeliverL of the blocking message is enabled.                            *)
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
(*                                                                         *)
(* ===== LAYER L2: THE CONFIRMATION (13.48963) =========================== *)
(*                                                                         *)
(* RULE 6: the ORIGINATOR (payer) signs a CONFIRMATION once its OWN        *)
(* give-tally is orig-good and carries no release (SignConfirm's guard;    *)
(* ConfirmNeedsGoodChit pins it).  The confirmation is what tells the      *)
(* payee the lift is COMPLETE — the payee does not ship before it arrives  *)
(* (goods are outside the model; "shipped" reads as SeenConfL(Payee)).     *)
(* Like the L1 token it is a HELD fact, never god's-eye: the signer holds  *)
(* it from the signing instant, everyone else only after delivery          *)
(* (SeenConfL(n) = signed-by-n \/ cheld[n]; transport is cnet via          *)
(* PushConfL/DeliverConfL, Push/Deliver's shape — one fact, so a message   *)
(* is just its destination).  Switch ConfirmRace (overridable definition,  *)
(* default "none" = L0/L1 byte-identical; the regression re-runs pin it):  *)
(*                                                                         *)
(*   "L2a" — CONFIRMATION WINS (re-assert; possible overlift).  A party    *)
(*   that has SEEN the confirmation may append the ledger's third kind,    *)
(*   "reassert", to the tally where it is RECEIVER, provided the tally is  *)
(*   ratified (edge = "commit") and released: the released chit RE-        *)
(*   ASSERTS — value moves after all.  The ranking becomes Silence's       *)
(*   commit-outranks-timeout shape, licensed by the CONFIRMATION, not the  *)
(*   bare commit: a release still beats an UNconfirmed commit              *)
(*   (ReleasedDeadUnlessReassertL); the confirmation beats the release     *)
(*   (RuleEffectL gains the \/ HasReassertL arm — vacuous in every        *)
(*   earlier config, where no reassert exists).  PRICE: a giver that       *)
(*   freed its reserved capacity on the release and reused it is now past  *)
(*   its per-partner Bound — the H1 overlift, modelled exactly as          *)
(*   SilenceOverlift.tla's capacity layer (derived Exposure/ReservedL vs   *)
(*   BoundL; the abstract second lift lift2 behind AllowLift2L reuses the  *)
(*   freed room; both promise arms carry the honest capacity-discipline    *)
(*   guard, so the only road past Bound is the re-assertion —              *)
(*   OverliftShapeL).                                                      *)
(*                                                                         *)
(*   "L2b" — RELEASE WINS (the reversal runs to the payee).  No reassert   *)
(*   action exists (ReassertL is "L2a"-gated); the L0/L1 ranking stands    *)
(*   unchanged, the confirmation is VALUE-INERT information, and a         *)
(*   carried unwind runs to the payee even when the payee already holds    *)
(*   the confirmation (ProbeNoShipLossL's violation = shipped-and-         *)
(*   reversed).  The loss lands on the payee past the point it relied on   *)
(*   the confirmation; L2b's value layer is pin-for-pin L1's               *)
(*   (NoReassertL, ReleaseFreesGiverL, CarriedContainmentL,                *)
(*   PayeeSinkEvenL all green in the L2b config) and it never overlifts    *)
(*   (ProbeNoOverliftL positive with lift2 armed).                        *)
(*                                                                         *)
(* SAFE TO SHIP — the question L2 exists to answer.  Under L2a the         *)
(* payee's own held confirmation suffices: the payee is its tally's        *)
(* receiver, it can always self-produce the ratification (sole voter:      *)
(* its own C classifies its held set commit), so a release on its          *)
(* receive-tally is always re-assertable by its own hand — pinned at rest  *)
(* by ConfirmedEvenA, witnessed by ProbeNoPayeeHealA.  Under L2b NO fact   *)
(* the payee can hold suffices: the ship-loss witness has the payee        *)
(* holding the confirmation AND the full commit proof and still reversed;  *)
(* what would suffice is the GOD'S-EYE AllCommittedCleanL (no release      *)
(* anywhere, everything ratified — permanent once true,                    *)
(* CleanStaysCleanL, because the first release must be two-party and       *)
(* SignRelease needs an unratified edge).  The payer's confirmation is     *)
(* NOT that proof: it attests the payer's own tally only, and it coexists  *)
(* with released chits elsewhere (ConfirmIsNotGlobalProof's violation is   *)
(* the coexistence witness) — necessary, not sufficient.                   *)
(*                                                                         *)
(* ===== 13.6: THE LEADING-MIX LATE RANKING (LateRanking) ================ *)
(*                                                                         *)
(* The leading settlement candidate (lift-rules.md § The leading           *)
(* candidate) is the MIX of pieces this module already carries: payee      *)
(* decides (sole voter), the seek-then-sign fallback release               *)
(* (SeekFallback), recovery licensed by a proven payee double signature    *)
(* (RecoveryEnabled, equiv-any), chits carrying their proof via held/      *)
(* gossip.  The cross-licence value ranking is BalA below: a recovery      *)
(* (reverse) chit outranks everything on its tally.  One question the     *)
(* rule-set draft leaves open (lift-rules.md § Open) is how a RELEASE      *)
(* ranks against a LATE COMMIT:                                            *)
(*                                                                         *)
(*   R-FINAL  (LateRanking = "final", the default — today's semantics,     *)
(*   byte-identical): a release outranks a late commit permanently.        *)
(*   Rank: reverse -> none, release -> none, committed -> value.           *)
(*                                                                         *)
(*   R-REPAIR (LateRanking = "repair" — the silence rule's "a commit       *)
(*   re-asserts a timed-out chit", with the release kept an agreed         *)
(*   two-party fact): a commit PROOF arriving after a release re-asserts   *)
(*   the chit — value moves after all.  Rank: reverse -> none,             *)
(*   reassert -> value, release -> none, committed -> value.               *)
(*                                                                         *)
(* The value layer for R-repair already exists (RuleEffectL's reassert     *)
(* arm; BalA keeps reverse above it).  The one new piece is the LICENCE:   *)
(* ReassertCommitL — a reassert licensed by the holder HOLDING THE COMMIT  *)
(* PROOF (Classify(held[n]) = "commit", the silence rule's                 *)
(* holds(self, commit-proof)), with NO confirmation layer involved.  It    *)
(* is ReassertL with the licence swapped; the two reassert licences are    *)
(* mutually exclusive by their switches (the ASSUME below rejects          *)
(* LateRanking = "repair" together with ConfirmRace = "L2a").              *)
(*                                                                         *)
(* FINALITY (lift-rules.md § Guarantees / § Finality): FinalValueL(e)      *)
(* says no fact that outranks the tally's current value can still legally  *)
(* be signed; FinalValueStableL checks a final value never changes.  The   *)
(* predicate reads payee honesty: with the payee (the sole voter) in       *)
(* Byzantine a double signature can always appear, so nothing ranked       *)
(* below reverse is ever strictly final (A21); with an honest sole payee   *)
(* no proof can ever exist and values are strictly final.  Under R-repair  *)
(* a released none is NOT final while a commit proof can still arrive —    *)
(* the key difference the R-repair study reports.                          *)
(*                                                                         *)
(* NO FIRST-WINS LOCK IN THE VALUE PATH (the order-free check): per-edge   *)
(* value under the mix is BalA's effect, RuleEffectL(e) /\ ~recov[e] — a   *)
(* function of (edge, rel, recov) alone, all append-only/monotone facts    *)
(* (ConvergesMixL states it; edge is commit-wins-convergent under          *)
(* Refinalize).  The decision/releaseOnce lock in Settlement.tla IS a      *)
(* first-wins lock, but on the NODE'S DECISION (what a node once answered  *)
(* its client), not on the VALUE — the value path never reads decision.    *)
(* The study tickets can report that distinction plainly.                  *)
(*                                                                         *)
(* THE CONFIRMED PAYER CHIT ON A POLYLINE IS UNASSAILABLE                  *)
(* (ConfirmedChitStandsL): at sign time the payer's edge is committed      *)
(* with no release, a two-party release needs an unratified edge, and a    *)
(* carried release on it needs the PAYER itself to carry — which a         *)
(* polyline payer (no receive-tally) never can under the ordered licence.  *)
(* On a CYCLE the originator receives on the wrap edge, so it CAN carry    *)
(* onto its own confirmed give: the invariant is polyline-only, violated   *)
(* on the ring by design (scratch-LocalConfirmWrapRelease).                *)
(*                                                                         *)
(* DISCIPLINE, as before: every inherited action pins the four new         *)
(* variables (conf, cheld, cnet, lift2 — the add-a-variable trap;          *)
(* scratch-LocalConfirmPinned.cfg is the regression, and the               *)
(* ConfirmRace = "none" twin re-runs are the byte-identity checks); the    *)
(* reassert kind stays single (KindOnceL), receiver-signed                 *)
(* (ReassertByReceiverL), confirmation-licensed (ReassertNeedsConfirmL)    *)
(* and ratification-backed (ReassertOnCommitL).  TypeInvariantL's          *)
(* Len <= 2 bound grows to <= 3 under L2a (orig + release + reassert on a  *)
(* committed-then-carried-reversed-then-reasserted tally):                 *)
(* TypeInvariantL2 is the L2 form; L0/L1 configs keep the tight one.       *)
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

(* 13.4897 fallback switches (same overridable-definition precedent; the
   defaults keep every pre-existing config byte-identical).  Step is the
   per-position deadline increment in ticks — 0 is the flat Expire + Grace
   gate for every tally, today's behaviour.  SeekFallback = TRUE selects
   the seek-then-sign release (header RULE 5 FALLBACK); such configs must
   set SeekFirst = FALSE — the modes are exclusive, pinned below. *)
Step         == 0
SeekFallback == FALSE

ASSUME ~(SeekFallback /\ SeekFirst)

(* 13.48971 delivery-bound switches (same overridable-definition
   precedent; header DELIVERY BOUND).  DelayBound = TRUE restricts
   exploration to schedules where a net message between two live parties
   is delivered within Delay ticks of its send; the default keeps
   delivery unbounded — today's model, every pre-existing config
   byte-identical (the stamp layer msgs frozen {}). *)
DelayBound == FALSE   \* TRUE enforces the per-message delivery bound
Delay      == 0       \* max ticks a live-to-live message may sit in flight

ASSUME Delay \in Nat

(* NetGC collapses a net message without touching its stamp; the orphan
   stamp would hold the clock against a message nothing can deliver — a
   spurious deadlock.  DelayBound configs run GC off. *)
ASSUME ~(DelayBound /\ NetGC)

(* L2 switches (same precedent).  ConfirmRace: "none" keeps L0/L1
   byte-identical (no confirmation layer at all); "L2a" arms SignConfirm +
   the transport + ReassertL (confirmation wins); "L2b" arms SignConfirm +
   the transport only (release wins — the confirmation is value-inert).
   AllowLift2L arms the abstract capacity-reusing second lift (the H1
   overlift probe layer, SilenceOverlift.tla's lift2 adapted); BoundL is
   the per-partner credit limit it is measured against. *)
ConfirmRace == "none"    \* \in {"none", "L2a", "L2b"}
AllowLift2L == FALSE     \* TRUE enables Promise2L/Commit2L
BoundL      == 1         \* per-partner credit limit, in lift units

(* 13.6 leading-mix switch (same overridable-definition precedent; header
   13.6).  "final" keeps today's ranking — a release outranks a late commit
   permanently — and is byte-identical to the pre-13.6 model (ReassertCommitL
   dead).  "repair" arms ReassertCommitL: a commit proof arriving after a
   release re-asserts the chit.  The two reassert licences (commit-proof
   here, confirmation in L2a's ReassertL) are mutually exclusive: no config
   arms both at once. *)
LateRanking == "final"   \* \in {"final", "repair"}

ASSUME LateRanking \in {"final", "repair"}
ASSUME ~(LateRanking = "repair" /\ ConfirmRace = "L2a")

(* 13.6335 leading-mix RE-CHECK switches (same overridable-definition
   precedent; the defaults keep every pre-existing config byte-identical —
   the LocalDirectOff re-run is the regression).  These arm the two pieces
   of the leading candidate the 13.6 model layer left out, so the audit of
   13.6's headline can be re-taken with them ON.

   GiveCommittedBlocksRelease — the TIGHTENING (lift-rules.md § The leading
   candidate, "expects: not my give committed").  A receiver whose OWN
   give-tally is already ratified on the shared record answers with the
   commit and never releases its receive.  This is exactly the
   LocalMixTimely.SignReleaseT give-guard
   (~\E f : Giver(f) = n /\ HasOrigL(f)), lifted out of the timely wrapper
   into the free-schedule SignRelease, so a FREE schedule honours it too.

   ChitCarriesProof — CHITS CARRY THEIR PROOF (13.6 ticket: "a recorded or
   reversed chit shows its partner the signatures behind it"; the audit's
   Carry — AuditRecovery.tla Record/Reverse Show).  When a ratification
   turns an edge to commit (FinalizeL / RefinalizeL) both of its endpoints
   receive the deciding commit signatures in held IN THE SAME STEP; when a
   recovery chit attaches (AttachRecoveryL) both endpoints receive the
   double vote.  The audit shows the proof to the tally partner atomically
   at Record; this model otherwise carries proof only by gossip
   (Push/Deliver), which is the gap 13.6's headline trace exploits.

   PayeeNeverReleases — the payee's own receive-tally is settled ONLY by
   its own vote: it never signs a release on it (the R-repair "payee races
   itself" probe, 13.606's timely surprise).  Default FALSE keeps the
   payee's self-release reachable, as today. *)
GiveCommittedBlocksRelease == FALSE
ChitCarriesProof           == FALSE
PayeeNeverReleases         == FALSE

(* 13.64 PARTITION-UNWIND switch (same overridable-definition precedent; the
   default keeps every pre-existing config byte-identical — the LocalDirectOff
   and scratch-LocalMix3NoRelFinal complete re-runs are the regression).
   TRUE arms ReverseOnRelease: a RELEASE-TRIGGERED recovery chit — when the
   tally one step toward the payer is released (or already reversed), this
   tally may be reversed too, unwinding the half-done payment back toward
   the payee.  The giver of each reversed tally is made whole; a late
   message then costs a FAILED SALE, not a lost unit.  The wave writes the
   SAME recov variable as the double-vote recovery (AttachRecovery) but is
   a SEPARATE action with a SEPARATE licence: the two waves compose
   idempotently on ~recov[e] and nothing reads which one set the bit.
   Geometry: the payer's give (RIdx 2) has no RIdx-1 predecessor on either
   route shape, so it is never reverse-triggered — a payer-side release
   stays final (R-final on the payer's side); the chain stops at the tally
   with the highest RIdx (the payee's receive on a polyline, the wrap edge
   on a ring).  Studied with LateRanking = "final" and the confirmation as
   an L2b ship-gate (information only): pairing the wave with repair's
   reassert is out of scope (the wave is the final-ranking cure — a
   reassert would revive what the wave unwinds, an undecided cross-rank),
   and the L1 carried release is a DIFFERENT unwind of the same break (a
   release chit per tally instead of a recovery chit).  Both pairings are
   excluded below; the CarriedRelease exclusion also keeps FinalValueL's
   new release-trigger arm sound — it relies on "no release ever lands on a
   committed tally", which CarriedRelease's reverse arm breaks. *)
ReleaseTriggeredReversal == FALSE

ASSUME ~(ReleaseTriggeredReversal /\ LateRanking = "repair")
ASSUME ~(ReleaseTriggeredReversal /\ CarriedRelease)

(* 13.651 HUMAN-STALL switches (same overridable-definition precedent; the
   defaults keep every pre-existing config byte-identical — the LocalDirectOff
   and scratch-LocalMix3NoRelFinal complete re-runs are the regression, and
   StallInertL is the off-mode pin on those legs).

   HumanStall is the MASTER: at a tally's per-position deadline
   (ReleaseTimeL, reused), instead of the receiver signing a one-sided
   release, BOTH partners co-sign a `stall` — a TWO-SIGNED fact (vocabulary
   0's facts are single-signer; the same gap the two-signed reverse hit in
   13.64).  A stall SUSPENDS the lift on that tally (it moves no value) and
   raises an alarm to a person; it does not decide the lift.  Arming it
   DISABLES SignRelease (the ~HumanStall gate there): the stall is the
   replacement for the release, not an addition.

   SelfHeal: a stalled tally may still settle itself before any person
   acts — a commit ratification on the shared record settles it COMMITTED
   (value moves), the payee's void settles it VOID (none).  Off, a stalled
   tally is locked until an override.

   OverrideClass: who may sign an OVERRIDE — a fact signed with a distinct
   HIGH key class (a separate key per party, which the routine-key
   adversary does not hold) naming an outcome ("commit" | "void") that
   outranks the automatic rank on the stalled lift.  The person's act is
   UNTIMED: enabled from the stall onward, forever — or never, which is
   the liveness point.  "none" = no override can ever be signed (measures
   self-heal alone); "any-one" = a single high-key signer decides;
   "payer-payee" = Payer and Payee must co-sign the same outcome;
   "stalled-partners" = the two partners of a stalled tally must.
   The rank: override › commit-proof / payee-void › stall.

   OverrideBeatsProof: does an override outrank a double-signature reverse
   proof (recov), or sit below it.  FALSE = the proof is final above the
   override (the A21 shape keeps its top rank); TRUE = the override is the
   absolute top.

   VoidOverrideMode: how a VOID override zeroes the lift — "direct" (the
   override alone reads none on every tally) or "wave" (the 13.64 recovery
   machinery: holders of the seen override reverse tallies via recov, and
   value zeroes as the wave runs).

   HighCompromised: the parties whose HIGH key the adversary holds
   (ByzOverride).  An overridable definition rather than a CONSTANT so
   every pre-existing cfg stays untouched (the switch precedent); a
   carrier overrides it like any switch.  The ordinary Byzantine set
   models ROUTINE-key adversaries: they sign promise/vote/release faces
   (the existing Byz* actions) but, unless also in HighCompromised,
   cannot sign an override and cannot complete a two-signed stall alone
   (KeySeparationL — by construction: SignStall is honest-only here, and
   no action writes the partner's stall half). *)
HumanStall         == FALSE   \* master: arm SignStall + the override layer, disable SignRelease
SelfHeal           == FALSE   \* a stalled tally may still settle from the record
OverrideClass      == "none"  \* \in {"none", "payer-payee", "stalled-partners", "any-one"}
OverrideBeatsProof == FALSE   \* override vs double-signature reverse proof
VoidOverrideMode   == "direct" \* \in {"direct", "wave"}
HighCompromised    == {}      \* parties whose HIGH key is stolen (ByzOverride)

ASSUME OverrideClass \in {"none", "payer-payee", "stalled-partners", "any-one"}
ASSUME VoidOverrideMode \in {"direct", "wave"}
ASSUME HighCompromised \subseteq Nodes
(* The stall is the FINAL-ranking cure: pairing it with repair's reassert
   is an undecided cross-rank (the 13.64 exclusion, verbatim), and so are
   the carried release's reverse arm, the L2a confirmation reassert, and
   the 13.64 release-triggered wave (no release can exist under the stall,
   and the recov-triggered cascade is an unstudied pairing). *)
ASSUME HumanStall => LateRanking = "final"
ASSUME ~(HumanStall /\ CarriedRelease)
ASSUME ~(HumanStall /\ ConfirmRace = "L2a")
ASSUME ~(HumanStall /\ ReleaseTriggeredReversal)

(* 13.67 FORMAL-SEAL switches (same overridable-definition precedent; the
   defaults keep every pre-existing config byte-identical — the LocalDirectOff
   and scratch-LocalMix3NoRelFinal complete re-runs are the regression, and
   SealInertL is the off-mode pin on those legs).

   FormalSeal is the MASTER: a THIRD signed phase after the payee's commit
   vote — each participant signs a SEAL, "I hold the full commit proof"
   (all promises + the deciding commit vote: Classify(held) = "commit"
   under commitwins), and the COMPLETE seal (every participant signed) is
   the lift's finality fact and the payee's ship signal.  Structurally
   three-phase commit: promise (prepare) -> payee vote (pre-commit) ->
   seal (commit).  The seal is DOWNSTREAM of commit, so under the default
   fork it moves no value — its job is finality and the ship gate.

   SealBeatsProof: the agreed-finality-vs-fraud-proof fork (the 13.651
   OverrideBeatsProof analog).  FALSE = a double-signature reverse proof
   (recov) is final ABOVE the seal — proven fraud always stands (the A21
   top rank); TRUE = a complete seal is absolute: nothing reverses a
   sealed lift, not even a proof.  Quantified, not decided — both readings
   are measured (ProbeNoSealWinsL / ProbeNoProofWinsSealL). *)
FormalSeal     == FALSE  \* master: arm SignSeal/ByzSealProven + the seal delivery layer
SealBeatsProof == FALSE  \* seal vs double-signature reverse proof

(* The seal is the FINAL-ranking cure: pairing it with repair's reassert,
   the carried release's reverse arm, the L2a confirmation reassert, the
   13.64 release-triggered wave, or the human stall are all undecided
   cross-ranks (the 13.651 exclusion block, in spirit verbatim).  L2b is
   allowed: the seal-vs-confirmation comparison in the runs ticket reads
   an L2b conf. *)
ASSUME FormalSeal => LateRanking = "final"
ASSUME ~(FormalSeal /\ CarriedRelease)
ASSUME ~(FormalSeal /\ ConfirmRace = "L2a")
ASSUME ~(FormalSeal /\ ReleaseTriggeredReversal)
ASSUME ~(FormalSeal /\ HumanStall)

(* 13.68 ESCALATION-LADDER switches (same overridable-definition precedent;
   the defaults keep every pre-existing config byte-identical — the
   LocalDirectOff and scratch-LocalMix3NoRelFinal complete re-runs are the
   regression, and LadderInertL is the off-mode pin on those legs).

   Ladder is the MASTER: a ladder of human rungs ON TOP OF the seal (it
   ASSUMEs FormalSeal — rung 0 IS the seal), built for the seal's one
   failure mode: a participant that never seals leaves the lift a permanent
   hostage (seal-phase.md § Liveness).  Rung 1 is NOT a new action — it is
   the existing seal completing once gossip delivers the proof (SignSeal
   fires the moment HoldsFullCommitProofL holds).  The new rungs:

   RUNG 2 — the roll call.  Any ONE participant holding an unsealed chit
   signs a `repair` proposal with its HIGH key — NO partner's cooperation
   (the 13.651 refusal-lock fix: ProbeNoRefusalLockL showed the two-signed
   stall left an honest party unable even to summon a person; the repair is
   single-signer by design).  The roll call's two outcomes: (a) the humans
   route the ORIGINAL lift signatures to a live-but-starved participant and
   the machine seal completes — rung 1's outcome, human-assisted, NO human
   commit fact exists (the 13.651 any-one stolen-key hole is closed by
   construction: commit is never a human decision); or (b) participants
   sign HIGH-key `vote-void` faces, and at the FIXED count VoidNeedL the
   lift is DECIDED void on every tally (the 13.651 decided-override shape:
   votes accumulate in a signer set, the decision is monotone once taken,
   the decided fact travels held-not-god's-eye via lvheld/lvnet).

   RUNG 3 — the bilateral void.  The two partners of one tally both sign a
   HIGH-key void half for THAT tally alone (the 13.651 two-signed stall
   shape, re-purposed): both halves => that chit reads none, the rest of
   the lift untouched (the secession-style per-tally remedy).  A HALF
   suspends nothing (HalfBilatVoidInertL); a dark partner therefore blocks
   rung 3 — the needs-off-protocol residue is rung 4, the tally contract,
   deliberately not modelled.

   VoidNeedL is a FIXED count over the lift's Participants — never "a
   majority of those who answered" (time-dependent, not
   validator-checkable).  The ASSUME pins the strict majority
   VoidNeedL > Cardinality(Participants) \div 2, which buys the
   EXCLUSIVITY BOUND: a seal needs ALL N participants, a majority void
   needs VoidNeedL of them, so a lift both sealed AND majority-voided
   carries >= VoidNeedL participants whose seal ("I hold the full commit
   proof") and void vote both exist — more than half the lift self-proving
   equivocation (SealVoidExclusiveL; the SealProofExclusiveL economics
   scaled from ONE double-signer to VoidNeedL).  NOTE the name: the
   inherited CONSTANT VoidNeed is the payee-vote NC threshold
   (Settlement); VoidNeedL is the ladder's human-void quorum — distinct
   facts, distinct knobs.

   HIGH keys: `repair`, `vote-void` and the bilateral halves are all
   HIGH-key facts — HighKeyOK / HighCompromised (13.651) are REUSED, so the
   routine-key Byzantine set cannot sign any of them (LadderKeySeparationL,
   by construction), and the stolen-key adversary is the 13.651 lever
   verbatim (ByzRepairSign / ByzVoidVote / ByzBilatVoid below).

   The ONE-SIGNATURE DISCIPLINE (the 13.651 SignOverride precedent): an
   honest participant signs its seal OR a void face, never both — the seal
   attests "I hold the full commit proof", a void vote repudiates it.
   SignSeal gains the (Ladder-vacuous) ~voted guard; SignVoteVoid /
   SignBilateralVoid carry n \notin seal.  Only byzantine/stolen signers
   can double-sign, which is exactly what the exclusivity bound counts. *)
Ladder    == FALSE  \* master: arm repair / vote-void / bilateral-void over the seal
VoidNeedL == 0      \* the fixed majority-void count over Participants (per-cfg)

(* The ladder is a SEAL design: rung 0 is the seal, and the old standalone
   human stall is a DIFFERENT design (its commit face is a human decision;
   the ladder's commit is only ever the machine seal completing) — the two
   stay mutually exclusive. *)
ASSUME Ladder => FormalSeal
ASSUME ~(Ladder /\ HumanStall)
ASSUME Ladder => (VoidNeedL \in Nat
                    /\ VoidNeedL > Cardinality(Participants) \div 2
                    /\ VoidNeedL <= Cardinality(Participants))

VARIABLES
    rel,    \* [TallyEdges -> Seq([kind: {"orig","release","reassert"},
            \*                     by: Nodes])], append-only.  The shared
            \* per-tally release/ratification record (see header).
    rheld,  \* [Nodes -> SUBSET TallyEdges]: the release tokens DELIVERED
            \* to each node (L1; frozen at {} with CarriedRelease off).
            \* A node also holds every chit it signed itself — SeenRelsL.
    rnet,   \* in-flight token messages [to: Nodes, rels: SUBSET
            \* TallyEdges], a SET (idempotent re-sends collapse); the
            \* release-layer mirror of net (L1; frozen at {} off).
    conf,   \* BOOLEAN: the originator's confirmation has been signed
            \* (rule 6; monotone, ConfStableL).  Held by the SIGNER only
            \* until delivered — see SeenConfL (L2; frozen FALSE off).
    cheld,  \* [Nodes -> BOOLEAN]: the confirmation has been DELIVERED to
            \* this node (L2; frozen all-FALSE off).
    cnet,   \* SUBSET Nodes: in-flight confirmation messages — one fact,
            \* so a message is just its destination (L2; frozen {} off).
    lift2,  \* [TallyEdges -> {"none","pending","commit"}]: the abstract
            \* second lift reusing freed capacity (SilenceOverlift.tla's
            \* lift2 adapted; frozen all-"none" with AllowLift2L off).
    msgs,   \* SUBSET [to: Nodes, sigs: SUBSET Signature, born:
            \* 0..TimeLimit]: the delivery-bound stamp layer — net's live
            \* content with each message's birth tick (13.48971; frozen {}
            \* with DelayBound off).  Two in-flight duplicates sharing
            \* [to, sigs] are distinct entries by born, or coincide —
            \* either way each is delivered within its own bound.  See
            \* header DELIVERY BOUND.
    stall,  \* [TallyEdges -> SUBSET Nodes]: who co-signed a stall half on
            \* e (13.651; append-only, frozen all-{} with HumanStall off).
            \* BOTH partners signed = StalledL(e); a half-stall suspends
            \* nothing (HalfStallInertL).
    ovrby,  \* [OvrOutcomes -> SUBSET Nodes]: who signed an override face
            \* for each outcome with a HIGH key (13.651; append-only — the
            \* per-outcome signer-set encoding, so a partial or MISMATCHED
            \* set never decides).  Frozen all-{} off.
    ovr,    \* {"none","commit","void"}: the DECIDED lift-level override —
            \* set once, by the first signature completing a quorum
            \* (OvrQuorumOnL per OverrideClass); monotone from then on
            \* (later signatures accumulate in ovrby, never re-decide).
            \* Frozen "none" off.
    oheld,  \* [Nodes -> BOOLEAN]: the decided override has been DELIVERED
            \* to this node (13.651; the SeenConfL discipline — a signer
            \* of the deciding outcome holds it from the signing instant,
            \* everyone else only after delivery).  Frozen all-FALSE off.
    onet,   \* SUBSET Nodes: in-flight override messages — one fact once
            \* decided, so a message is just its destination (the cnet
            \* shape).  Frozen {} off.
    seal,   \* SUBSET Nodes (append-only): participants that have signed
            \* their seal (13.67).  A signer holds its own seal from the
            \* signing instant (SealsHeldByL).  Frozen {} with FormalSeal
            \* off.
    sheld,  \* [Nodes -> SUBSET Nodes]: for each node, which participants'
            \* seal signatures have been DELIVERED to it (13.67; the
            \* rheld discipline — held, not god's-eye: the ship gate reads
            \* SeenCompleteSealL, never the global seal).  Frozen all-{}
            \* off.
            \* NOTE: per-node seal matrix is O(N^2) in participants; at the
            \* LocalMix3 size it is fine, but it is the state multiplier
            \* that may push the complete search past tractable at 4-5
            \* parties — the runs ticket uses bounded + simulation by
            \* design.
    snet,   \* SUBSET [to: Nodes, sigs: SUBSET Nodes]: in-flight seal-
            \* signature messages (the rnet shape, idempotent re-sends
            \* collapse).  Frozen {} off.
    repair, \* SUBSET Nodes (append-only): who signed a HIGH-key `repair`
            \* roll-call proposal (13.68; rung 2's trigger — SINGLE-signer,
            \* no partner: the refusal-lock fix).  Frozen {} with Ladder
            \* off.  Read god's-eye by the honest void licences (the
            \* roll call is out-of-band human coordination — the 13.651
            \* SignOverride stall-exists precedent, verbatim).
    vvoid,  \* SUBSET Nodes (append-only): who signed a HIGH-key vote-void
            \* face (13.68).  The quorum counts vvoid \cap Participants
            \* against VoidNeedL (an off-role signature accumulates but
            \* never decides — the ByzOverride discipline).  Frozen {} off.
    lvoid,  \* BOOLEAN: the DECIDED lift-level majority void — set by the
            \* first signature completing the VoidNeedL count, monotone
            \* from then on (later votes accumulate in vvoid, never
            \* re-decide; one outcome only, so the 13.651 ovr decided-value
            \* shape collapses to a boolean).  Frozen FALSE off.
    lvheld, \* [Nodes -> BOOLEAN]: the decided majority void has been
            \* DELIVERED to this node (13.68; the oheld discipline — a
            \* void-voter holds the decided fact from its signing instant,
            \* everyone else only after delivery).  Frozen all-FALSE off.
    lvnet,  \* SUBSET Nodes: in-flight decided-void messages — one fact
            \* once decided, so a message is just its destination (the
            \* onet shape).  Frozen {} off.
    bvoid   \* [TallyEdges -> SUBSET Nodes]: who signed a HIGH-key
            \* bilateral-void half on e (13.68; append-only — the 13.651
            \* two-signed stall shape).  BOTH partners signed = that one
            \* tally reads none (BilatVoidedL); a half suspends nothing
            \* (HalfBilatVoidInertL).  Frozen all-{} off.

varsL == <<held, decision, net, now, down, edge, recov, rel, rheld, rnet,
           conf, cheld, cnet, lift2, msgs, stall, ovrby, ovr, oheld, onet,
           seal, sheld, snet, repair, vvoid, lvoid, lvheld, lvnet, bvoid>>

(* The L2 variable block, pinned as one tuple by every action that does
   not touch it (the add-a-variable trap, third round). *)
varsC == <<conf, cheld, cnet, lift2>>

(* The 13.651 human-stall variable block, pinned as one tuple by every
   action that does not touch it (the add-a-variable trap, fifth round;
   the off-mode pin is StallInertL, checked on the byte-identity
   regression legs). *)
varsH == <<stall, ovrby, ovr, oheld, onet>>

(* The 13.67 formal-seal variable block, pinned as one tuple by every
   action that does not touch it (the add-a-variable trap, sixth round;
   the off-mode pin is SealInertL, checked on the byte-identity
   regression legs). *)
varsSe == <<seal, sheld, snet>>

(* The 13.68 escalation-ladder variable block, pinned as one tuple by every
   action that does not touch it (the add-a-variable trap, seventh round;
   the off-mode pin is LadderInertL, checked on the byte-identity
   regression legs). *)
varsLadder == <<repair, vvoid, lvoid, lvheld, lvnet, bvoid>>

ChitL == [kind: {"orig", "release", "reassert"}, by: Nodes]

OrigIdxsL(e)     == { i \in DOMAIN rel[e] : rel[e][i].kind = "orig" }
RelIdxsL(e)      == { i \in DOMAIN rel[e] : rel[e][i].kind = "release" }
ReassertIdxsL(e) == { i \in DOMAIN rel[e] : rel[e][i].kind = "reassert" }

HasOrigL(e)     == OrigIdxsL(e) # {}
HasReleaseL(e)  == RelIdxsL(e) # {}
HasReassertL(e) == ReassertIdxsL(e) # {}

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

(* The tally the PAYER gives on — the one its confirmation attests (unique:
   every node gives on exactly one route edge; partial like PayeeEdgeL and
   sound under the same per-config TallyEdges pin). *)
PayerEdgeL == CHOOSE e \in TallyEdges : Giver(e) = Payer

(* 13.4897: how many hops a tally sits from the payee — the payee's own
   receive-tally is 0, rising toward the payer.  RIdx (Recovery) is where a
   tally DELIVERS along the value flow, and RIdx(PayeeEdgeL) is the largest
   RIdx on the route (the wrap edge on a cycle — already scored at the
   flow's END, not position 1; = Pos(Payee) on a polyline), so PositionL is
   >= 0 on both shapes.  Polyline <<A,B,C,D>>: {C,D}/{B,C}/{A,B} sit at
   0/1/2; on the 5-ring the wrap edge {E,A} is 0 and the payer's give
   {A,B} is 4 (opens last). *)
PositionL(e) == RIdx(PayeeEdgeL) - RIdx(e)

(* The tick at which tally e opens for FALLBACK release.  Keeps Grace, so
   Step = 0 gives Expire + Grace for EVERY tally — the flat gate,
   byte-for-byte.  CLOCK HORIZON: a config must keep the payer-side
   deadlines inside the clock (ReleaseTimeL of the payer's give-tally <=
   TimeLimit) or the late windows never open and the config silently tests
   nothing. *)
ReleaseTimeL(e) == Expire + Grace + PositionL(e) * Step

(* CONFIRMATION VISIBILITY (held, not god's-eye — the release-token
   discipline again): the payer holds its own signature from the signing
   instant; everyone else only once a message was delivered to it.  Every
   confirmation-reading ACTION guard goes through SeenConfL. *)
SeenConfL(n) == conf /\ (n = Payer \/ cheld[n])

(* ----- 13.651 human-stall derived predicates (all frozen/vacuous with
   HumanStall off — no pre-existing config reads them). ----- *)

OvrOutcomes == {"commit", "void"}

(* BOTH partners co-signed the stall on e — only then is the tally stalled
   (a half-stall suspends nothing: HalfStallInertL). *)
StalledL(e) == {Giver(e), Receiver(e)} \subseteq stall[e]

(* Who can produce a HIGH-key signature: an honest party (its own key) or a
   party whose high key the adversary stole (ByzOverride).  The routine-key
   Byzantine set cannot (KeySeparationL — by construction). *)
HighKeyOK(n) == n \in Honest \/ n \in HighCompromised

(* The override QUORUM on outcome o given signer set S — per OverrideClass.
   Form-verifiable on the signed facts alone; the stalled-partners read is
   stable because stall is append-only (a satisfied quorum stays satisfied). *)
OvrQuorumOnL(o, S) ==
    CASE OverrideClass = "any-one"          -> S # {}
      [] OverrideClass = "payer-payee"      -> {Payer, Payee} \subseteq S
      [] OverrideClass = "stalled-partners" ->
             \E e \in TallyEdges : StalledL(e) /\ e \subseteq S
      [] OTHER                              -> FALSE

(* Override visibility (the SeenConfL discipline): only the DECIDED override
   travels — a signer of the deciding outcome holds it from the signing
   instant, everyone else only after delivery (oheld/onet).  Half-sign
   coordination is out-of-band human action (the conf precedent). *)
SeenOverrideL(n) == ovr # "none" /\ (n \in ovrby[ovr] \/ oheld[n])

(* ----- 13.67 formal-seal derived predicates (all frozen/vacuous with
   FormalSeal off — no pre-existing config reads them). ----- *)

(* "n holds the FULL commit proof."  Under RefusalRule = "commitwins",
   Classify = "commit" already entails PromiseComplete(held[n]) (every
   participant's promise signature) AND the deciding commit vote
   (Settlement.ClassifyCommitWins), so this one conjunct IS "all promises
   + the payee's commit vote".  The "never alongside a void vote" guard
   falls out: an honest payee that voted void never holds its own commit
   vote, so Classify is never "commit" for it. *)
HoldsFullCommitProofL(n) == Classify(held[n]) = "commit"

(* Seal visibility (the SeenRelsL/SeenConfL discipline — held, not
   god's-eye): a signer holds its own seal from the signing instant;
   everyone else's halves only once delivered (sheld). *)
SealsHeldByL(n) == (IF n \in seal THEN {n} ELSE {}) \cup sheld[n]

(* n HOLDS the complete seal — the SHIP read: the payee ships on
   SeenCompleteSealL(Payee), a node policy over what the payee actually
   holds, never the global fact. *)
SeenCompleteSealL(n) == Participants \subseteq SealsHeldByL(n)

(* The complete seal EXISTS (god's-eye) — the VALUE read: value is a pure
   function of the fact set, so the rank reads this, never who-has-seen
   (the ovr-vs-SeenOverrideL split, verbatim). *)
SealedL == Participants \subseteq seal

(* ----- 13.68 escalation-ladder derived predicates (all frozen/vacuous with
   Ladder off — no pre-existing config reads them). ----- *)

(* BOTH partners signed the bilateral void on e — only then does that one
   tally read none (a half suspends nothing: HalfBilatVoidInertL; the
   StalledL shape verbatim). *)
BilatVoidedL(e) == {Giver(e), Receiver(e)} \subseteq bvoid[e]

(* The majority-void QUORUM on signer set S: a FIXED count over the lift's
   Participants (never "a majority of those who answered" — that is
   time-dependent and not validator-checkable).  Off-role signatures (a
   stolen non-participant key) accumulate in vvoid but never count — the
   OvrQuorumOnL form-check discipline. *)
VoidQuorumL(S) == Cardinality(S \cap Participants) >= VoidNeedL

(* Decided-void visibility (the SeenOverrideL discipline): only the DECIDED
   majority void travels — a void-voter holds it from its signing instant,
   everyone else only after delivery.  Roll-call/half-sign coordination is
   out-of-band human action (the conf precedent). *)
SeenVoidL(n) == lvoid /\ (n \in vvoid \/ lvheld[n])

(* "n holds an unsealed chit" — the repair-proposal licence (rung 2's
   trigger), node-local and form-verifiable: n holds SOME chit of its own
   tallies (the giver's promise signature in n's held — the chit's birth on
   the record as n sees it) and n does NOT hold the complete seal.  The
   boundary pinned: a participant already holding the complete seal cannot
   convene a roll call (the lift is final for it — there is nothing to
   repair). *)
HoldsUnsealedChitL(n) ==
    /\ ~SeenCompleteSealL(n)
    /\ \E e \in TallyEdges : n \in e /\ Sig(Giver(e), "P") \in held[n]

--------------------------------------------------------------------------------
(* The ledger-derived value layer: release wins.                             *)
--------------------------------------------------------------------------------

(* RecoveryDoubleReverse's RuleEffect, renamed: value moves iff the chit
   turned good AND no release chit is present.  Because orig is appended
   only with no release present and a release never lands after a commit,
   the second conjunct is belt over brace (ReleaseCommitExclusiveL) — kept
   so the ranking is stated where the value is computed.  The L2a arm:
   a re-assertion REVIVES a released tally (confirmation outranks release
   outranks unconfirmed commit — header L2).  Only ReassertL produces the
   kind, and only under ConfirmRace = "L2a", so the disjunct is vacuous in
   every other configuration (NoReassertL stays a green invariant there)
   and the L0/L1 value semantics are untouched. *)
RuleEffectL(e) == (HasOrigL(e) /\ ~HasReleaseL(e)) \/ HasReassertL(e)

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

(* ----- 13.651: THE STALL-AWARE VALUE RANK, defined once and routed through
   BOTH ContributionA and PerEdgeValueL, so every existing BalA-based study
   statement becomes stall-aware exactly on human-stall carriers and is
   bit-identical elsewhere (the first arm is the pre-13.651 effect
   verbatim).  The rank: override › commit-proof / payee-void › stall —
   with the recov proof final ABOVE a commit override unless
   OverrideBeatsProof.  A commit override moves value on EVERY route tally,
   even a never-promised one: the override is the deciding record for the
   LIFT (the referee shape), not a per-tally chit.  A VOID override zeroes
   directly ("direct") or through the 13.64 recov wave ("wave" — value
   zeroes as OverrideReverseL runs, via the recov[e] arm).  A stalled tally
   with no override moves value only by SELF-HEAL to commit (heal-to-void
   and locked both read none — the stall suspends).  RuleEffectL, BalL,
   BalCP and Exposure1L stay untouched: the ledger digest and the raw
   capacity metric keep their meaning. ----- *)
(* 13.67: the SEAL value rank.  The seal is DOWNSTREAM of commit, so it
   moves no value under the default fork — the proof-wins arm is the
   pre-seal base arm VERBATIM (the seal is value-inert under proof-wins, a
   measured result); under SealBeatsProof a complete seal SHIELDS a
   committed tally from a late double-vote reversal (ignore recov).  Reads
   god's-eye SealedL: value is a pure function of the fact set. *)
SealRankValueL(e) ==
    IF SealedL /\ SealBeatsProof THEN RuleEffectL(e)  \* seal shields: ignore recov
    ELSE RuleEffectL(e) /\ ~recov[e]                  \* proof wins (default) = the base arm

(* 13.68: THE LADDER VALUE RANK, order-free over monotone facts alone —
     recov (unless SealBeatsProof) › sealed › majority-void ›
     bilateral-void(e) › unsealed-commit › pending.
   Reads god's-eye (SealedL, the decided lvoid, both bvoid halves): value
   stays a pure function of the fact set; node POLICY (the ship gate) reads
   what the node holds — the seal/override split, verbatim.  The seal
   OUTRANKS both voids: a complete seal carries VoidNeedL double-signers
   past any majority void (SealVoidExclusiveL), so the all-N fact wins and
   a late-completing seal settles the lift committed.  recov keeps its A21
   top rank unless SealBeatsProof (inherited unchanged — NO VoidBeatsProof
   fork exists: a void and a reverse both read none, so they never disagree
   in value and there is nothing to fork over).  Consulted only under
   Ladder (StallRankValueL's branch keeps the plain SealRankValueL
   expression verbatim when Ladder is off — the byte-identity arm). *)
LadderRankValueL(e) ==
    IF recov[e] /\ ~(SealedL /\ SealBeatsProof) THEN FALSE
    ELSE IF SealedL THEN RuleEffectL(e)
    ELSE IF lvoid THEN FALSE
    ELSE IF BilatVoidedL(e) THEN FALSE
    ELSE RuleEffectL(e)

StallRankValueL(e) ==
    IF ~HumanStall /\ ~FormalSeal
        THEN RuleEffectL(e) /\ ~recov[e]   \* byte-identity arm (guarded on BOTH masters)
    ELSE IF FormalSeal THEN
        (IF Ladder THEN LadderRankValueL(e) ELSE SealRankValueL(e))
    ELSE IF ovr = "commit" /\ (OverrideBeatsProof \/ ~recov[e]) THEN TRUE
    ELSE IF ovr = "void" /\ VoidOverrideMode = "direct" THEN FALSE
    ELSE IF recov[e] THEN FALSE
    ELSE IF StalledL(e) THEN SelfHeal /\ edge[e] = "commit"
    ELSE RuleEffectL(e)

--------------------------------------------------------------------------------
(* The derived capacity layer (H1; SilenceOverlift.tla's shape on the local  *)
(* ledger) — the L2a overlift probe.  Reservation is DERIVED: tally e        *)
(* exposes its giver by one unit toward Receiver(e) while the lift's chit    *)
(* on e is live — value-moving (orig-good or re-asserted: committed debt     *)
(* occupies the credit it consumed) or pending-promised-with-no-release.     *)
(* A release frees the unit (the whole point of rule 5); a re-assertion      *)
(* RE-TAKES it — stacking on whatever reused the freed room.  lift2 is the   *)
(* abstract reuser (route/consensus elided — the adversary-best case, a      *)
(* worst-case witness generator, not a second protocol instance; it never    *)
(* reverses).  recov is structurally dead here (RecovInertL) but excluded    *)
(* from the pending arm anyway, for fidelity to the Silence original.        *)
--------------------------------------------------------------------------------

PromisedGiverL(e) == Sig(Giver(e), "P") \in held[Giver(e)]

(* The primary lift's exposure on e against its giver: 1 while the chit is
   live (orig-good / re-asserted, or pending-promised-unreleased), else 0.
   NOTE: a VOID edge reads 0 here although commit-wins void is PROVISIONAL —
   Refinalize can flip void->commit, which appends an orig (RelAfterCommit)
   and re-takes the unit with NO reassert chit involved.  So if lift2 were
   promised against a void edge (Exposure1L = 0, Promise2L enabled) and that
   edge later re-committed, ReservedL would reach BoundL + 1 WITHOUT a
   reassert, breaking OverliftShapeL's "only road past BoundL is a reassert"
   shape (the magnitude ceiling ReservedL <= BoundL + 1 survives regardless).
   Unreachable in the armed configs (RaceA/RaceB): the sole honest voter
   signs one vote face ever, so held never classifies commit after a real
   void and Refinalize never fires — the SilenceOverlift.Exposure1O NOTE,
   verbatim.  A byzantine-voter / multi-voter / voidwins capacity study that
   arms lift2 must re-examine this branch before trusting OverliftShapeL. *)
Exposure1L(e) ==
    IF RuleEffectL(e) THEN 1
    ELSE IF edge[e] = "void" THEN 0
    ELSE IF HasReleaseL(e) THEN 0
    ELSE IF PromisedGiverL(e) /\ ~recov[e] THEN 1
    ELSE 0

Exposure2L(e) == IF lift2[e] = "none" THEN 0 ELSE 1

(* Total exposure the giver of e carries toward Receiver(e).  The overlift
   is ReservedL(e) > BoundL at an HONEST giver — reachable only via the
   re-assertion (OverliftShapeL; both promise arms are capacity-guarded). *)
ReservedL(e) == Exposure1L(e) + Exposure2L(e)

--------------------------------------------------------------------------------
(* Actions: the two-party release, the orig-appending finalisation wrappers, *)
(* and every other inherited action pinned.                                  *)
--------------------------------------------------------------------------------

(* "My own gives are all dealt with": every tally where n itself GIVES is
   already released or committed — the seek test both release orderings
   (strict SeekFirst and the 13.4897 fallback) share.  A polyline's payee
   gives on no tally, so it is vacuously TRUE there (in fallback mode the
   payee may therefore release its receive-tally immediately — matching
   strict mode's unconstrained treatment of the payee); on a cycle everyone
   gives on exactly one.  Stable once true (rel append-only, commit
   permanent).  NOTE: Giver is partial (defined for route edges only —
   Recovery's RIdx NOTE); every config pins TallyEdges = the route edges. *)
OwnGivesDoneL(n) ==
    \A f \in TallyEdges :
        Giver(f) = n => (HasReleaseL(f) \/ edge[f] = "commit")

(* The honest "first seek toward the payee" order (SeekFirst = TRUE),
   meaning unchanged: n may release its giver only once its own gives are
   dealt with.  Stable once true, so SeekOrderedL below is a state
   invariant under SeekFirst. *)
SeekFirstOK(n) == ~SeekFirst \/ OwnGivesDoneL(n)

(* THE RELEASE WINDOW, per tally (13.4897).  Non-fallback: today's flat
   clock gate plus the optional strict ordering, VERBATIM — e-independent,
   so evaluating it inside SignRelease's \E e changes no reachable state
   (the byte-identity regression re-runs LocalConverge / scratch-LocalSeek
   / LocalBreakSilent and compares state counts).  Fallback: the receiver
   may sign the moment its own gives are all dealt with (the seek
   SUCCEEDED — no clock gate on this arm), and from the tally's own
   per-position deadline on it may sign regardless (the seek ran out of
   time; from here the duty applies — see header RULE 5 FALLBACK). *)
ReleaseWindowOK(n, e) ==
    IF SeekFallback
    THEN OwnGivesDoneL(n) \/ now >= ReleaseTimeL(e)
    ELSE now >= Expire + Grace /\ SeekFirstOK(n)

(* RULE 5, the two-party release.  The RECEIVER of a still-unratified tally,
   past the deadline plus grace, signs the one release chit — freeing its
   giver at the cost of its own +1 on that tally.  Guards:
     - n = Receiver(e): L0's two-party restriction — ONLY the receiver's
       signature releases (a silent receiver => no release, ever: the L0
       trap).  The giver's "ask" is gossip, modelled as this enabling.
     - ReleaseWindowOK(n, e): the clock/seek gate, per tally.  Non-fallback
       that is now >= Expire + Grace (the grace window; C11 bounded-skew —
       see header; Vote is not clock-guarded, so the in-flight race stays
       reachable at any Grace) plus the optional SeekFirst ordering;
       fallback it is the seek-then-sign window (header RULE 5 FALLBACK).
       It sits inside the \E e so the fallback's PER-TALLY deadline can
       read e; in non-fallback mode it does not depend on e, so the
       hoisting is a pure no-op (byte-identity regression).
     - edge[e] # "commit": a release never lands on a ratified tally (the
       ranking's other face; note # "commit" also admits a VOID edge — a
       release there is value-inert either way, and commit-wins Refinalize
       can still flip such an edge to commit later, which is the race
       again).
     - Classify(held[n]) # "commit": the duty's "produce the commit" arm —
       a receiver holding the proof ratifies (Finalize/Refinalize) instead
       of signing away its own receipt.  A proof merely IN FLIGHT does not
       block the release: that is the race.
     - ~HasReleaseL(e): the release is single (KindOnceL). *)
SignRelease(n) ==
    /\ ReleaseEnabled
    /\ ~HumanStall  \* 13.651: the stall REPLACES the release — at the same
                    \* deadline the partners co-sign a stall instead
    /\ n \in Honest
    /\ n \notin down
    /\ Classify(held[n]) # "commit"
    (* 13.6335 GiveCommittedBlocksRelease: a receiver whose own give is
       ratified answers with the commit, never releases (SignReleaseT's
       guard, lifted here so FREE schedules honour it).  Off => vacuous. *)
    /\ (GiveCommittedBlocksRelease =>
            ~\E f \in TallyEdges : Giver(f) = n /\ HasOrigL(f))
    (* 13.6335 PayeeNeverReleases: the payee settles its own receive-tally
       only by its vote — it never signs a release on it.  Off => vacuous. *)
    /\ (PayeeNeverReleases => n # Payee)
    /\ \E e \in TallyEdges :
         /\ n = Receiver(e)
         /\ edge[e] # "commit"
         /\ ~HasReleaseL(e)
         /\ ReleaseWindowOK(n, e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "release", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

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
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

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
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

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
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* RULE 6, the CONFIRMATION (L2; dead with ConfirmRace = "none").  The
   PAYER signs once — and only once its OWN give-tally is orig-good with
   no release attached (the enabling guard IS the licence; pinned by
   ConfirmNeedsGoodChit, which is stable because orig is never removed).
   Signing is local: nobody else sees the fact until a message reaches it
   (PushConfL/DeliverConfL below). *)
SignConfirm ==
    /\ ConfirmRace # "none"
    /\ ~conf
    /\ Payer \in Honest
    /\ Payer \notin down
    /\ edge[PayerEdgeL] = "commit"
    /\ ~HasReleaseL(PayerEdgeL)
    /\ conf' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, cheld, cnet, lift2, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* Confirmation re-gossip, Push's shape on a single fact: any holder
   offers it to a peer that lacks it. *)
PushConfL(n) ==
    /\ ConfirmRace # "none"
    /\ n \notin down
    /\ SeenConfL(n)
    /\ \E m \in Peers(n) :
        /\ ~SeenConfL(m)
        /\ m \notin cnet
        /\ cnet' = cnet \cup {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, conf, cheld, lift2, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* Confirmation delivery, Deliver's shape: any in-flight message, any
   order; a message to a down node waits forever. *)
DeliverConfL ==
    /\ ConfirmRace # "none"
    /\ \E m \in cnet :
        /\ m \notin down
        /\ cheld' = [cheld EXCEPT ![m] = TRUE]
        /\ cnet' = cnet \ {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, conf, lift2, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE L2a RESOLUTION: a party that has SEEN the confirmation re-asserts a
   released-but-ratified tally where it is RECEIVER — the value the release
   killed moves after all (RuleEffectL's reassert arm).  Receiver-signed:
   the re-assertion claims the signer's own receipt back, licensed by the
   held confirmation (never god's-eye — the licence reads SeenConfL).
   edge = "commit" keeps every re-assertion ratification-backed
   (ReassertOnCommitL): a released tally with no commit evidence stays
   dead until the evidence lands (commit-wins Finalize/Refinalize stay
   live, so "until" is real).  ~HasReassertL keeps the kind single.
   NOTE (13.48964, the carriage asymmetry): this honest reassert does NOT
   carry the confirmation that licensed it to the tally's giver, while the
   adversarial ByzReassert deliberately does.  A reassert chit that carried
   its licence would close the selective-reveal window: a coalition that
   shows the confirmation only to its own side can reassert its own receive
   while the honest giver, never shown it, cannot reassert ITS receive and
   sits at -1 until gossip catches up — with carriage the honest partner
   learns the confirmation from the chit itself and heals the chain onward,
   collapsing the selective-reveal gain to 0.  Priced in
   LocalColludePayerPayee; a design note, not a bug here. *)
ReassertL(n) ==
    /\ ConfirmRace = "L2a"
    /\ n \in Honest
    /\ n \notin down
    /\ SeenConfL(n)
    /\ \E e \in TallyEdges :
         /\ n = Receiver(e)
         /\ edge[e] = "commit"
         /\ HasReleaseL(e)
         /\ ~HasReassertL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "reassert", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE R-REPAIR RESOLUTION (13.6; dead with LateRanking = "final"):
   ReassertL with the licence swapped — the reassert is licensed by the
   holder HOLDING THE COMMIT PROOF (Classify(held[n]) = "commit", the
   silence rule's holds(self, commit-proof)), not by a confirmation; no
   confirmation layer is involved (configs arming this keep ConfirmRace =
   "none"; the ASSUME at the switch rejects arming both licences).  The
   record-verifiable guards are ReassertL's verbatim: receiver-signed,
   ratification-backed (edge = "commit"), on a released tally, single.
   Reuses the existing "reassert" kind and the rel variable — no new
   variable; varsC and every other variable pinned exactly as ReassertL.
   NOTE (the Exposure1L void-recommit branch): with an HONEST sole payee
   the lift2 road past BoundL without a reassert stays unreachable (one
   vote face ever — the Exposure1L NOTE); under R-repair with a BYZANTINE
   payee (both vote faces exist) a lift2 promised against a void edge that
   later re-commits via Refinalize MAY reach BoundL + 1 with no reassert,
   breaking OverliftShapeL's shape (its <= BoundL + 1 magnitude ceiling
   survives).  If the R-repair study sees that, it is a finding to report,
   not a model bug — probe it there. *)
ReassertCommitL(n) ==
    /\ LateRanking = "repair"
    /\ n \in Honest
    /\ n \notin down
    /\ Classify(held[n]) = "commit"
    /\ \E e \in TallyEdges :
         /\ n = Receiver(e)
         /\ edge[e] = "commit"
         /\ HasReleaseL(e)
         /\ ~HasReassertL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "reassert", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* The abstract second lift (H1; SilenceOverlift.Promise2/Commit2 adapted):
   the giver of e extends NEW credit on the same tally, under honest
   capacity discipline — only while the primary lift's live exposure
   leaves room under BoundL, i.e. only once a release (or void) freed the
   reservation.  No per-party cap here: the cap study is Silence's
   (§ 13.48953); this layer asks only whether the L2a re-assertion can
   stack past BoundL, and by how much. *)
Promise2L(n) ==
    /\ AllowLift2L
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges :
         /\ n = Giver(e)
         /\ lift2[e] = "none"
         /\ Exposure1L(e) < BoundL
         /\ lift2' = [lift2 EXCEPT ![e] = "pending"]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, conf, cheld, cnet, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

Commit2L ==
    /\ AllowLift2L
    /\ \E e \in TallyEdges :
         /\ lift2[e] = "pending"
         /\ lift2' = [lift2 EXCEPT ![e] = "commit"]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, conf, cheld, cnet, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ===== 13.48964: THE ADVERSARIAL LAYER ================================== *)
(* Switch-gated byzantine actions (PayeeReferee's ByzRef* precedent): each  *)
(* switch is an overridable DEFINITION defaulting FALSE, so every honest    *)
(* config stays byte-identical — the new LNext disjuncts are dead twice     *)
(* over (switch FALSE, and Byzantine = {} in every honest config); the      *)
(* regression is the LocalDirectOff exhaustive re-run.  Every attack        *)
(* writes only EXISTING state (held/rel/rnet/conf/cheld), so the            *)
(* add-a-variable trap does not bite.                                       *)
(*                                                                          *)
(* WITHHOLDING IS SCHEDULING: Push/Deliver are optional actions, so "hides  *)
(* the commit" / "refuses to release" need no new action at all — and       *)
(* Vote, SignRelease, Finalize, CarryRelease, SignConfirm and ReassertL     *)
(* all require honesty, so a byzantine node LOSES them automatically (a     *)
(* pure-refusal cfg is just Byzantine = {V} with no switches).  Note that   *)
(* ByzEquivocate (promise equivocation) is NOT switch-gated: it is every    *)
(* byzantine PARTICIPANT's only way to promise at all (honest Promise       *)
(* excludes byzantine), and under commit-wins its NP face is near-inert     *)
(* (only the voter's RefuseVote NC branch reads it) — each attack cfg says  *)
(* so in its header instead of fighting it.                                 *)
(*                                                                          *)
(* GUARDS MODEL WHAT THE PARTNER CAN VERIFY on the shared two-party record  *)
(* (RecoveryCollude's ByzAttachRecovery discipline): form guards — whose    *)
(* signature, is the tally ratified on the record, is the chit single —     *)
(* stay, because a partner REJECTS a facially invalid chit; licence guards  *)
(* the partner cannot check (the signer's clock, what the signer's held     *)
(* set classifies, whether the signer really saw a release/confirmation)    *)
(* are DROPPED, and that unverifiability is itself the C9 finding.          *)
(* ======================================================================== *)

ByzQuietCommitOn  == FALSE  \* arms ByzQuietVote   (hide-the-commit)
ByzEarlyReleaseOn == FALSE  \* arms ByzEarlyRelease (the false "it timed out")
ByzFalseCarryOn   == FALSE  \* arms ByzFalseCarry   (ungrounded carried release)
ByzBlindConfirmOn == FALSE  \* arms ByzBlindConfirm (confirmation w/o the chit)
ByzReassertOn     == FALSE  \* arms ByzReassert     (byz-timed re-assertion)

(* 13.651: no residual release path under the stall — SignRelease is gated
   ~HumanStall, and the byzantine false-timeout release must be excluded
   too or the stall would not be the release's replacement.  (Placed here
   because the byz switches above are defined only at this point.) *)
ASSUME ~(HumanStall /\ ByzEarlyReleaseOn)

(* ATTACK 1 — HIDE THE COMMIT.  A byzantine VOTER signs its C into its own
   held set and broadcasts nothing: Vote minus honesty minus the Classify
   guard (honest Vote never broadcasts either — what the cheat buys is the
   SCHEDULE: reveal later via ordinary Push, or never).  Finalize is
   honest-gated, so a hidden C ratifies no edge until an honest holder
   sees it. *)
ByzQuietVote(b) ==
    /\ ByzQuietCommitOn
    /\ b \in Byzantine \cap Voters
    /\ b \notin down
    /\ ~HasVoteFace(b)
    /\ PromiseComplete(held[b])
    /\ held' = [held EXCEPT ![b] = @ \cup {Sig(b, "C")}]
    /\ UNCHANGED <<decision, net, now, down, edge, recov, rel, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ATTACK 2 — THE FALSE TIMEOUT.  A byzantine RECEIVER signs the release
   chit with the clock, the Classify produce-the-commit duty and the
   SeekFirst order dropped — "the lift timed out" when it did not.  Kept
   guards are what the partner verifies on the record: the signature is the
   receiver's own (ReleaseByEndpointL survives), the tally is unratified
   (edge # "commit"), the release is single.  Self-harm by shape: the
   signer forfeits its own receipt (it is the tally's receiver). *)
ByzEarlyRelease(b) ==
    /\ ByzEarlyReleaseOn
    /\ b \in Byzantine
    /\ b \notin down
    /\ \E e \in TallyEdges :
         /\ b = Receiver(e)
         /\ edge[e] # "commit"
         /\ ~HasReleaseL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "release", by |-> b])]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ATTACK 3 — THE FALSE CARRY (needs CarriedRelease: in an L0 world a
   giver-signed release is facially invalid and the partner rejects it on
   sight — which is why the switch requires L1).  CarryRelease minus
   honesty minus the SeenRelsL LICENCE: a byzantine giver releases its own
   give-tally UNGROUNDED — "my own receive was released", with nothing
   behind it — and queues the token on, which licenses the next HONEST
   carrier for real.  The ungrounded chit is attributable C2 evidence
   (CarryOrderedChainL's violation names it) but only to a CHAIN AUDIT:
   the direct partner sees a well-formed giver-signed chit it cannot
   locally refute (the C9 caveat). *)
ByzFalseCarry(b) ==
    /\ ByzFalseCarryOn
    /\ CarriedRelease
    /\ b \in Byzantine
    /\ b \notin down
    /\ \E e \in TallyEdges :
         /\ b = Giver(e)
         /\ ~HasReleaseL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "release", by |-> b])]
         /\ rnet' = rnet \cup {[to |-> Receiver(e), rels |-> {e}]}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ATTACK 4 — THE BLIND CONFIRMATION.  A byzantine PAYER signs the rule-6
   confirmation with NO edge guard: nothing says its own give-tally turned
   good (ConfirmNeedsGoodChit is deliberately violated here, and off the
   attack cfgs' holding sets).  The confirmation is a bare signed bit —
   nobody toward the payee can verify the chit it claims to attest without
   fetching that tally's own record. *)
ByzBlindConfirm ==
    /\ ByzBlindConfirmOn
    /\ ConfirmRace # "none"
    /\ ~conf
    /\ Payer \in Byzantine
    /\ Payer \notin down
    /\ conf' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov,
                   rel, rheld, rnet, cheld, cnet, lift2, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ATTACK 5 — THE BYZ-TIMED REASSERT (L2a only).  ReassertL minus honesty,
   PLUS the carriage discipline: the chit CARRIES the confirmation that
   licensed it to the tally's giver (cheld'[Giver(e)] = TRUE — validation
   is delivery, RecoveryCollude's chit-carries-its-proof precedent).  The
   record-verifiable guards stay (committed, released, single) and so does
   SeenConfL(b): the reassert's FORM cannot be counterfeited
   (ReassertNeedsConfirmL / ReassertByReceiverL / ReassertOnCommitL all
   survive the attack) — what the coalition controls is the TIMING.  See
   the NOTE at ReassertL for why the carriage is given to the byzantine
   form: it collapses the selective-reveal value gain to zero, leaving
   timing (the overlift) as the only lever. *)
ByzReassert(b) ==
    /\ ByzReassertOn
    /\ ConfirmRace = "L2a"
    /\ b \in Byzantine
    /\ b \notin down
    /\ SeenConfL(b)
    /\ \E e \in TallyEdges :
         /\ b = Receiver(e)
         /\ edge[e] = "commit"
         /\ HasReleaseL(e)
         /\ ~HasReassertL(e)
         /\ rel' = [rel EXCEPT ![e] =
                       Append(@, [kind |-> "reassert", by |-> b])]
         /\ cheld' = [cheld EXCEPT ![Giver(e)] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rheld, rnet,
                   conf, cnet, lift2, msgs>>
    /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ----- 13.6335 ChitCarriesProof helpers (the audit's Carry — AuditRecovery
   Record/Reverse Show).  Used only inside the carry actions below, where
   the primed edge they read is already assigned; with ChitCarriesProof off
   those actions are never taken and the inherited Finalize/Refinalize/
   AttachRecovery pin held byte-identically. ----- *)

(* The signatures BEHIND a ratification — the deciding commit evidence the
   acting node holds: the participants' promises (PromiseComplete) and the
   voters' commit faces (the quorum Classify read).  Delivering these to a
   partner lets it Classify commit too (and so ratify, or be blocked from
   releasing its own receive). *)
CommitProofSigsL(n) ==
    { s \in held[n] : s.face = "P" \/ (s.face = "C" /\ s.signer \in Voters) }

(* The double vote behind a reversal — both faces of every equivocator the
   attacher can prove (the audit's {<<x,"C">>, <<x,"NC">>}). *)
RecovProofSigsL(n) ==
    { Sig(x, f) : x \in Equivs(held[n]), f \in {"C", "NC"} }

(* The endpoints of every edge n ratified to commit THIS step (read off the
   primed edge): UNION of those 2-set edges = all their endpoints. *)
CommitCarryEndsL(n) ==
    UNION { f \in TallyEdges : n \in f /\ edge'[f] = "commit" }

(* held after a carrying ratification: both endpoints of each just-committed
   incident edge gain the commit proof; everyone else unchanged. *)
CommitCarryHeldL(n) ==
    [ m \in Nodes |->
        IF m \in CommitCarryEndsL(n) THEN held[m] \cup CommitProofSigsL(n)
        ELSE held[m] ]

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

(* 13.6335: the carrying forms of Finalize / Refinalize — Settlement's
   commit branch (decision'/edge') with the carried held' (CommitCarryHeldL)
   in place of its held pin.  They mirror Settlement.Finalize/Refinalize and
   must track them; they fire only via FinalizeL/RefinalizeL under
   ChitCarriesProof, and only when the node classifies commit (a void
   finalize shows nothing — no proof exists).
   NOTE: these duplicate Settlement.Finalize/Refinalize's commit branch
   (decision'/edge'); if those originals ever change, update these to match. *)
FinalizeCommitCarryL(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "pending"
    /\ Classify(held[n]) = "commit"
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] = "pending" THEN "commit" ELSE edge[e]]
    /\ held' = CommitCarryHeldL(n)
    /\ UNCHANGED <<net, now, down>>

RefinalizeCommitCarryL(n) ==
    /\ RefusalRule = "commitwins"
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "void"
    /\ Classify(held[n]) = "commit"
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "commit" THEN "commit" ELSE edge[e]]
    /\ held' = CommitCarryHeldL(n)
    /\ UNCHANGED <<net, now, down>>

FinalizeL(n) ==
    /\ IF ChitCarriesProof /\ Classify(held[n]) = "commit"
       THEN FinalizeCommitCarryL(n)
       ELSE Finalize(n)
    /\ UNCHANGED recov
    /\ rel' = RelAfterCommit(n)
    /\ UNCHANGED <<rheld, rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

RefinalizeL(n) ==
    /\ IF ChitCarriesProof THEN RefinalizeCommitCarryL(n) ELSE Refinalize(n)
    /\ UNCHANGED recov
    /\ rel' = RelAfterCommit(n)
    /\ UNCHANGED <<rheld, rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* Recovery's equivocation-licensed attach, rel-pinned — kept as a disjunct
   for structural fidelity to RNext, and STRUCTURALLY DEAD in every L0
   config (RecoveryEnabled = FALSE; RecovInertL pins it).  See the header
   NOTE on the undecided cross-licence ranking before ever arming it. *)
(* 13.6335: the carrying form of AttachRecovery — the recovery chit shows
   its partner the double vote (both endpoints of the reversed edge gain the
   equivocation proof, the audit's Reverse Show).  Mirrors Recovery.
   AttachRecovery with the carried held' in place of its held pin; fires
   only via AttachRecoveryL under ChitCarriesProof. *)
AttachRecoveryCarryL(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ HasProof(held[n])
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ e \in ReversibleEdges
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov' = [recov EXCEPT ![e] = TRUE]
         /\ held' = [ m \in Nodes |->
                        IF m \in e THEN held[m] \cup RecovProofSigsL(n)
                        ELSE held[m] ]
    /\ UNCHANGED <<decision, net, now, down, edge>>

AttachRecoveryL(n)    == /\ IF ChitCarriesProof THEN AttachRecoveryCarryL(n)
                                                ELSE AttachRecovery(n)
                         /\ UNCHANGED <<rel, rheld, rnet, msgs>>
                         /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ----- 13.64 PARTITION-UNWIND: the release-triggered reversal (dead with
   ReleaseTriggeredReversal = FALSE).  prev(e) toward the payer is the tally
   one RIdx lower; the reversal of e is licensed when prev(e) is released or
   already reversed — the rule-set form
       reverse(e).requires: or(holds(giver(e), double(payee, vote)),
                               state(prev(e)) in {released, reversed})
   with the two disjuncts modelled as the two disjoint actions on recov
   (AttachRecoveryL above carries the double-vote arm).  Like AttachRecovery,
   the trigger does NOT read e's own settlement status: reversing a pending,
   released or void tally is legal and value-inert (ContributionA is 0
   there), which keeps value a pure function of the fact set.  No XStarPos
   bound is needed — the predecessor condition IS the bound, and the payer's
   give (no RIdx-1 tally) is never triggered. *)
ReverseTriggerL(e) ==
    \E u \in TallyEdges :
        /\ RIdx(u) = RIdx(e) - 1
        /\ (HasReleaseL(u) \/ recov[u])

(* Either honest endpoint may attach (the AttachRecovery precedent: the
   giver is the party made whole, but a dark giver must not stall the wave,
   so the receiver may attach against its own balance).  One signature —
   the original ticket's variant (a) AUTOMATIC; the two-signed variant is
   argued in the findings, not built.  Touches recov ONLY. *)
ReverseOnRelease(n) ==
    /\ ReleaseTriggeredReversal
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ ~recov[e]
         /\ ReverseTriggerL(e)
         /\ recov' = [recov EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, rel, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ----- 13.651 HUMAN-STALL actions (all dead with HumanStall = FALSE). ----- *)

(* THE STALL HALF: at a tally's per-position deadline (ReleaseTimeL,
   reused), an honest live partner of a not-yet-committed tally signs its
   half of the two-signed stall.  Honest-only — a byzantine stall-half is
   future work (findings gap list); no Classify produce-the-commit guard
   (the ticket specifies none: the stall is the deadline answer whatever n
   holds); gated ovr = "none" — the deadline duty is discharged once the
   lift is decided (a state-space cut, not a semantic claim).  NO payee
   carve-out: the payee may co-sign a stall on its receive (its vote
   remains its settle — a stalled receive self-heals from the vote under
   SelfHeal); without this the relay's give-tally would be unstallable,
   which is not the design.  Touches stall only. *)
SignStall(n) ==
    /\ HumanStall
    /\ n \in Honest
    /\ n \notin down
    /\ ovr = "none"
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ edge[e] # "commit"
         /\ n \notin stall[e]
         /\ now >= ReleaseTimeL(e)
         /\ stall' = [stall EXCEPT ![e] = @ \cup {n}]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC
    /\ UNCHANGED <<ovrby, ovr, oheld, onet>>
    /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE OVERRIDE SIGNATURE: an honest person signs ONE outcome face with its
   HIGH key, UNTIMED — enabled from the first stall onward, forever (no
   clock guard: the person acts whenever, or never — the liveness point).
   One signature per honest party EVER (signing both faces is equivocation
   and belongs to ByzOverride): the \A o guard also caps the state space.
   The class role guard is the form check a verifier makes on the signature
   itself; the QUORUM (OvrQuorumOnL) is the decision rule.  ovr is decided
   ONCE, by the first signature completing a quorum, and is monotone
   thereafter — later signatures (honest or byz) accumulate in ovrby but
   never re-decide, so conflicting overrides under "any-one" are
   REPRESENTABLE (both ovrby outcomes non-empty) while the effective
   outcome is the first decision (the conflict state is what -runs
   measures). *)
SignOverride(n) ==
    /\ HumanStall
    /\ OverrideClass # "none"
    /\ n \in Honest
    /\ n \notin down
    /\ HighKeyOK(n)
    /\ \E e \in TallyEdges : StalledL(e)
    /\ CASE OverrideClass = "any-one"          -> TRUE
         [] OverrideClass = "payer-payee"      -> n \in {Payer, Payee}
         [] OverrideClass = "stalled-partners" ->
                \E e \in TallyEdges : StalledL(e) /\ n \in e
         [] OTHER                              -> FALSE
    /\ \A o \in OvrOutcomes : n \notin ovrby[o]
    /\ \E o \in OvrOutcomes :
         /\ ovrby' = [ovrby EXCEPT ![o] = @ \cup {n}]
         /\ ovr' = IF ovr = "none" /\ OvrQuorumOnL(o, ovrby[o] \cup {n})
                   THEN o ELSE ovr
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC
    /\ UNCHANGED <<stall, oheld, onet>>
    /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE STOLEN HIGH KEY (the 13.651 adversarial lever): a party in
   HighCompromised signs override faces with NO honesty, liveness,
   stall-exists or one-signature guard — it may sign BOTH faces
   (equivocation), at any time, stall or no stall.  The class ROLE guard is
   deliberately absent too: a facially off-role signature accumulates in
   ovrby but can never complete a quorum (OvrQuorumOnL is the
   form-verifiable decision rule) — under "any-one" every high key decides,
   which is exactly the exposure -runs measures.  The per-face dedup
   (b \notin ovrby[o]) is modelling economy: re-signing the same face adds
   nothing. *)
ByzOverride(b) ==
    /\ HumanStall
    /\ OverrideClass # "none"
    /\ b \in HighCompromised
    /\ \E o \in OvrOutcomes :
         /\ b \notin ovrby[o]
         /\ ovrby' = [ovrby EXCEPT ![o] = @ \cup {b}]
         /\ ovr' = IF ovr = "none" /\ OvrQuorumOnL(o, ovrby[o] \cup {b})
                   THEN o ELSE ovr
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC
    /\ UNCHANGED <<stall, oheld, onet>>
    /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* Override re-gossip, PushConfL's exact shape over onet/oheld: any holder
   of the DECIDED override offers it to a peer that lacks it.  Only the
   decided fact travels (SeenOverrideL — half-sign coordination is
   out-of-band human action, the conf precedent). *)
PushOverrideL(n) ==
    /\ HumanStall
    /\ n \notin down
    /\ SeenOverrideL(n)
    /\ \E m \in Peers(n) :
        /\ ~SeenOverrideL(m)
        /\ m \notin onet
        /\ onet' = onet \cup {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC
    /\ UNCHANGED <<stall, ovrby, ovr, oheld>>
    /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* Override delivery, DeliverConfL's shape: any in-flight message, any
   order; a message to a down node waits forever. *)
DeliverOverrideL ==
    /\ HumanStall
    /\ \E m \in onet :
        /\ m \notin down
        /\ oheld' = [oheld EXCEPT ![m] = TRUE]
        /\ onet' = onet \ {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC
    /\ UNCHANGED <<stall, ovrby, ovr>>
    /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE WAVE-MODE VOID: under VoidOverrideMode = "wave" a holder of the seen
   VOID override reverses its own tallies via recov — the 13.64
   one-signature / either-endpoint precedent, idempotent on ~recov.  No
   wave order: the decided override is a LIFT-level fact, every holder may
   reverse any of its tallies directly.  Touches recov only. *)
OverrideReverseL(n) ==
    /\ HumanStall
    /\ VoidOverrideMode = "wave"
    /\ ovr = "void"
    /\ n \in Honest
    /\ n \notin down
    /\ SeenOverrideL(n)
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ ~recov[e]
         /\ recov' = [recov EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, rel, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ----- 13.67 FORMAL-SEAL actions (all dead with FormalSeal = FALSE). ----- *)

(* THE SEAL SIGNATURE: an honest live participant holding the full commit
   proof, not yet sealed, signs its seal — "I hold the full commit proof".
   Honest-only (the SignStall precedent): the byzantine seal WITH the
   proof is ByzSealProven below; the UNGROUNDED byzantine seal (no proof
   held) is the runs ticket's adversarial lever, deliberately unmodelled
   here (SealGroundedL's \cap Honest carve-out is written for it).
   DECISION (documented tradeoff): the guard is "holds the full commit
   proof" ONLY — it does NOT additionally exclude a node that released one
   of its own tallies.  Under base (i) no release exists so it is moot;
   the release-coexistence question (can a seal land on a route that
   already stranded a tally?) is a MEASURED question in the runs ticket's
   base-(ii) leg, not guarded away here.  Touches seal only. *)
SignSeal(n) ==
    /\ FormalSeal
    /\ n \in Honest
    /\ n \notin down
    /\ n \in Participants
    /\ n \notin seal
    /\ HoldsFullCommitProofL(n)
    \* 13.68 one-signature discipline (Ladder-vacuous: byte-identical with
    \* Ladder off): an honest participant whose HIGH key is on a void fact
    \* never seals — seal and void are mutually repudiating attestations.
    \* ByzSealProven gains NO such guard: byz/stolen double-signing is
    \* exactly what the exclusivity bound (SealVoidExclusiveL) counts.
    /\ (~Ladder \/ (n \notin vvoid /\ \A e \in TallyEdges : n \notin bvoid[e]))
    /\ seal' = seal \cup {n}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH
    /\ UNCHANGED <<sheld, snet>> /\ UNCHANGED varsLadder

(* THE PROOF-BACKED BYZANTINE SEAL: a byzantine participant with the SAME
   record-verifiable guards (participant, not yet sealed, holds the full
   commit proof), honesty dropped — the 13.48964 discipline: the
   proof-backed seal's FORM is partner-verifiable, so it is kept; what the
   byzantine signer controls is pairing it with its OTHER face (the
   double vote via ByzVoteEquivocate — a byz payee that vote-equivocated
   DOES classify commit under commitwins: its C face wins).  Without this
   action SealedL is unreachable on the byzantine-payee carrier (the
   payee must seal and nothing else writes seal), which would kill the
   fork witnesses and make SealProofExclusiveL vacuous.  Dead in every
   pre-existing config (FormalSeal) and on honest carriers
   (Byzantine = {}). *)
ByzSealProven(b) ==
    /\ FormalSeal
    /\ b \in Byzantine
    /\ b \notin down
    /\ b \in Participants
    /\ b \notin seal
    /\ HoldsFullCommitProofL(b)
    /\ seal' = seal \cup {b}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH
    /\ UNCHANGED <<sheld, snet>> /\ UNCHANGED varsLadder

(* Seal re-gossip, PushReleaseL's exact shape over sheld/snet: any holder
   of some seal signatures offers everything it holds to a peer lacking
   some of it (subset + in-flight dedup). *)
PushSealL(n) ==
    /\ FormalSeal
    /\ n \notin down
    /\ SealsHeldByL(n) # {}
    /\ \E m \in Peers(n) :
        LET msg == [to |-> m, sigs |-> SealsHeldByL(n)] IN
            /\ ~(SealsHeldByL(n) \subseteq SealsHeldByL(m))
            /\ msg \notin snet
            /\ snet' = snet \cup {msg}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH
    /\ UNCHANGED <<seal, sheld>> /\ UNCHANGED varsLadder

(* Seal delivery, DeliverReleaseL's shape: any in-flight message, any
   order; a message to a down node waits forever.  Under NetGC the
   redundant leftovers are collapsed (the GCed soundness argument
   verbatim: delivering a subset of what the target already holds is a
   no-op under union-merge; seal is unchanged in this action, so reading
   it unprimed in the keep-filter is exact). *)
DeliverSealL ==
    /\ FormalSeal
    /\ \E msg \in snet :
        /\ msg.to \notin down
        /\ sheld' = [sheld EXCEPT ![msg.to] = @ \cup msg.sigs]
        /\ LET rest == snet \ {msg}
           IN snet' =
                IF NetGC
                THEN { m \in rest :
                         ~(m.sigs \subseteq ((IF m.to \in seal THEN {m.to} ELSE {})
                                                 \cup sheld'[m.to])) }
                ELSE rest
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH
    /\ UNCHANGED seal /\ UNCHANGED varsLadder

(* ----- 13.68 ESCALATION-LADDER actions (all dead with Ladder = FALSE).
   The honest void licences gate on repair # {} — the roll call convened —
   read GOD'S-EYE (the 13.651 SignOverride stall-exists precedent: human
   coordination is out-of-band).  The bilateral void shares the gate
   DELIBERATELY: rungs 2 and 3 are both outcomes of the one roll call; a
   two-party kill with no roll call anywhere is rung 4, the tally
   contract, out of protocol (documented tradeoff — the per-tally remedy
   is not a free-floating licence).  The byz actions carry NO such gate
   (the ByzOverride precedent: no stall/liveness/honesty guard, per-face
   dedup only). ----- *)

(* THE ROLL-CALL PROPOSAL (rung 2's trigger): any ONE participant holding
   an unsealed chit signs `repair` with its HIGH key — NO partner's
   cooperation (the 13.651 refusal-lock fix: ProbeNoRefusalLockL showed
   the two-signed stall left an honest party unable even to summon a
   person).  The guard HoldsUnsealedChitL is node-local and
   form-verifiable; a participant already holding the complete seal
   cannot convene (nothing to repair).  Touches repair only. *)
SignRepair(n) ==
    /\ Ladder
    /\ n \in Honest
    /\ n \notin down
    /\ HighKeyOK(n)
    /\ n \in Participants
    /\ n \notin repair
    /\ HoldsUnsealedChitL(n)
    /\ repair' = repair \cup {n}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<vvoid, lvoid, lvheld, lvnet, bvoid>>

(* THE VOTE-VOID FACE (rung 2's void arm): an honest live participant,
   roll call convened, signs its HIGH-key vote-void — and the SAME step
   re-checks the quorum, so the decision can never sit latent (the 13.651
   latent-quorum hole is closed by construction at any size:
   NoLatentVoidQuorumL).  ONE-SIGNATURE DISCIPLINE: n \notin seal — an
   honest participant signs its seal OR a void fact, never both (the seal
   attests "I hold the full commit proof"; a void repudiates it).  lvoid
   is decided ONCE and monotone (the boolean absorbs later quorums). *)
SignVoteVoid(n) ==
    /\ Ladder
    /\ n \in Honest
    /\ n \notin down
    /\ HighKeyOK(n)
    /\ n \in Participants
    /\ n \notin vvoid
    /\ n \notin seal
    /\ repair # {}
    /\ vvoid' = vvoid \cup {n}
    /\ lvoid' = (lvoid \/ VoidQuorumL(vvoid \cup {n}))
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, lvheld, lvnet, bvoid>>

(* THE BILATERAL-VOID HALF (rung 3): an honest live partner of e, roll
   call convened, signs its HIGH-key half for THAT tally alone (the
   13.651 two-signed stall shape re-purposed).  Both halves => that one
   chit reads none (BilatVoidedL); a half suspends nothing
   (HalfBilatVoidInertL).  Same one-signature discipline (n \notin seal).
   No participant-role guard beyond n \in e: the licence is the tally
   partnership itself. *)
SignBilateralVoid(n) ==
    /\ Ladder
    /\ n \in Honest
    /\ n \notin down
    /\ HighKeyOK(n)
    /\ n \notin seal
    /\ repair # {}
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ n \notin bvoid[e]
         /\ bvoid' = [bvoid EXCEPT ![e] = @ \cup {n}]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, vvoid, lvoid, lvheld, lvnet>>

(* THE STOLEN HIGH KEY on the ladder (the ByzOverride precedent,
   verbatim): a party in HighCompromised signs ladder facts with NO
   honesty, liveness, roll-call or seal guard — it may double-sign
   (seal + void), at any time, roll call or none.  Per-face dedup only
   (modelling economy: re-signing adds nothing).  An off-role vvoid
   signature accumulates but never counts (VoidQuorumL's \cap
   Participants — the OvrQuorumOnL discipline). *)
ByzRepairSign(b) ==
    /\ Ladder
    /\ b \in HighCompromised
    /\ b \notin repair
    /\ repair' = repair \cup {b}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<vvoid, lvoid, lvheld, lvnet, bvoid>>

ByzVoidVote(b) ==
    /\ Ladder
    /\ b \in HighCompromised
    /\ b \notin vvoid
    /\ vvoid' = vvoid \cup {b}
    /\ lvoid' = (lvoid \/ VoidQuorumL(vvoid \cup {b}))
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, lvheld, lvnet, bvoid>>

(* Restricted to the thief's OWN tallies (b \in e) — an off-role bilateral
   half decides nothing (BilatVoidedL reads the two partners) and only
   multiplies state (modelling economy, documented). *)
ByzBilatVoid(b) ==
    /\ Ladder
    /\ b \in HighCompromised
    /\ \E e \in TallyEdges :
         /\ b \in e
         /\ b \notin bvoid[e]
         /\ bvoid' = [bvoid EXCEPT ![e] = @ \cup {b}]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, vvoid, lvoid, lvheld, lvnet>>

(* Decided-void re-gossip, PushOverrideL's exact shape over lvnet/lvheld:
   any holder of the DECIDED majority void offers it to a peer that lacks
   it.  Only the decided fact travels (SeenVoidL — roll-call/half-sign
   coordination is out-of-band human action, the conf precedent). *)
PushVoidL(n) ==
    /\ Ladder
    /\ n \notin down
    /\ SeenVoidL(n)
    /\ \E m \in Peers(n) :
        /\ ~SeenVoidL(m)
        /\ m \notin lvnet
        /\ lvnet' = lvnet \cup {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, vvoid, lvoid, lvheld, bvoid>>

(* Decided-void delivery, DeliverOverrideL's shape: any in-flight message,
   any order; a message to a down node waits forever. *)
DeliverVoidL ==
    /\ Ladder
    /\ \E m \in lvnet :
        /\ m \notin down
        /\ lvheld' = [lvheld EXCEPT ![m] = TRUE]
        /\ lvnet' = lvnet \ {m}
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, rel, rheld,
                   rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe
    /\ UNCHANGED <<repair, vvoid, lvoid, bvoid>>

(* Every other inherited action pins rel, the L1 token layer AND the L2
   block varsC (the add-a-variable trap: one missing conjunct and TLC
   flips the new variables freely, silently voiding every property;
   scratch-LocalPinned.cfg, scratch-LocalCarryPinned.cfg and
   scratch-LocalConfirmPinned.cfg are the regressions).  The R-suffix
   forms already pin recov.  PromiseL alone gains a conjunct: the honest
   capacity discipline (an honest party never promises past BoundL
   against what it can see — SilenceOverlift.PromiseO's guard; with
   lift2 frozen all-"none" it is identically TRUE, so every pre-L2
   config is untouched).  Without it the overlift would be witnessable
   by plain honest over-promising, which is not the finding. *)
PromiseL(p) ==
    /\ PromiseR(p)
    /\ \A e \in TallyEdges : p = Giver(e) => Exposure2L(e) < BoundL
    /\ UNCHANGED <<rel, rheld, rnet, msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
(* NOTE (13.48971 limitation, header DELIVERY BOUND): ByzEquivocateL and
   ByzVoteEquivocateL broadcast into net but pin msgs — their messages are
   NOT stamped, i.e. unbounded under DelayBound.  Superset-safe (only
   widens the schedule set); a byzantine delivery-bound study must stamp
   them first. *)
HonestRefuseL(p)      == HonestRefuseR(p)      /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
VoteL(v)              == VoteR(v)              /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
DeadlineVoteL(v)      == DeadlineVoteR(v)      /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
RefuseVoteL(v)        == RefuseVoteR(v)        /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
ByzEquivocateL(b)     == ByzEquivocateR(b)     /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
ByzVoteEquivocateL(b) == ByzVoteEquivocateR(b) /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
RefinalizeVoidL(n)    == RefinalizeVoidR(n)    /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
CrashL(n)             == CrashR(n)             /\ UNCHANGED <<rel, rheld,
                                                              rnet, msgs>>
                                               /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* ----- 13.48971: the three net-touching wrappers maintain the stamp
   layer; every other action pins it (the add-a-variable trap, fourth
   round).  With DelayBound = FALSE each writer freezes msgs at {} — the
   off-mode pin DelayInertL — and the reachable projection of every other
   variable is unchanged (regression: the LocalDirectOff /
   scratch-LocalFallbackSeekIdentity complete-search re-runs). ----- *)

(* The messages this step newly added to net.  Push's ~BagIn dedup guard
   guarantees the pushed message was not already in flight, so under PushL
   this names exactly the one new message — never one already mid-flight,
   whose stamp must not be renewed (a fresh born would EXTEND its
   deadline: unsound). *)
NewInNet == { m \in BagToSet(net') : ~BagIn(m, net) }

(* One stamp removed for the one net copy this step removed (Deliver /
   Drop).  The removed message is re-derived from the bag difference —
   unique because NetGC is off wherever DelayBound is on (the ASSUME), so
   net' = net (-) {msg} exactly.  Where in-flight duplicates share
   [to, sigs] (distinct stamps by born), the OLDEST stamp goes: keeping
   the younger bound on the surviving copy only WIDENS the allowed
   schedules (superset-safe); removing the younger one would force the
   survivor to deliver early (unsound).  A removed message with no
   matching stamp (a byzantine broadcast) removes nothing.
   NOTE: the multi-element `match` branch (two stamps sharing [to, sigs],
   oldest wins) is unreachable while PushL is the ONLY stamped producer —
   its ~BagIn dedup means a content is stamped only when net holds zero
   copies of it, so msgs never carries two stamps of one [to, sigs] and
   `match` is always 0 or 1.  The oldest-selection is sound defence for a
   future stamped producer that can create net-duplicates; it only becomes
   live then. *)
MsgsLessRemoved ==
    LET gone  == CHOOSE m \in BagToSet(net) :
                     net' = net (-) SetToBag({m})
        match == { s \in msgs : s.to = gone.to /\ s.sigs = gone.sigs }
    IN IF match = {}
       THEN msgs
       ELSE msgs \ { CHOOSE s \in match : \A x \in match : s.born <= x.born }

PushL(n) ==
    /\ PushR(n)
    /\ msgs' = IF DelayBound
               THEN msgs \cup
                      { [to |-> m.to, sigs |-> m.sigs, born |-> now] :
                          m \in NewInNet }
               ELSE {}
    /\ UNCHANGED <<rel, rheld, rnet>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

DeliverL ==
    /\ DeliverR
    /\ msgs' = IF DelayBound THEN MsgsLessRemoved ELSE {}
    /\ UNCHANGED <<rel, rheld, rnet>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

DropL ==
    /\ DropR
    /\ msgs' = IF DelayBound THEN MsgsLessRemoved ELSE {}
    /\ UNCHANGED <<rel, rheld, rnet>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

(* THE CLOCK GUARD (13.48971): a tick that would carry now past
   born + Delay for a live-destined pending message is blocked; DeliverL
   of that message stays enabled (StampBackedL: every stamp is backed by
   an in-flight copy, and Deliver's only guard is a live destination), so
   TLC is forced to deliver it in time — never a spurious deadlock.
   Messages to down destinations are exempt (the bound is between LIVE
   parties; the exemption reads CURRENT down, so a destination that
   crashes after the send frees the clock).  A tick changes now, not
   membership. *)
TickL ==
    /\ TickR
    /\ (DelayBound => \A m \in msgs : m.to \in down \/ now < m.born + Delay)
    /\ msgs' = msgs
    /\ UNCHANGED <<rel, rheld, rnet>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder

LInit ==
    /\ RInit
    /\ rel = [e \in TallyEdges |-> <<>>]
    /\ rheld = [n \in Nodes |-> {}]
    /\ rnet = {}
    /\ conf = FALSE
    /\ cheld = [n \in Nodes |-> FALSE]
    /\ cnet = {}
    /\ lift2 = [e \in TallyEdges |-> "none"]
    /\ msgs = {}
    /\ stall = [e \in TallyEdges |-> {}]
    /\ ovrby = [o \in OvrOutcomes |-> {}]
    /\ ovr = "none"
    /\ oheld = [n \in Nodes |-> FALSE]
    /\ onet = {}
    /\ seal = {}
    /\ sheld = [n \in Nodes |-> {}]
    /\ snet = {}
    /\ repair = {}
    /\ vvoid = {}
    /\ lvoid = FALSE
    /\ lvheld = [n \in Nodes |-> FALSE]
    /\ lvnet = {}
    /\ bvoid = [e \in TallyEdges |-> {}]

LNext ==
    \/ \E p \in Participants : PromiseL(p) \/ HonestRefuseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v) \/ RefuseVoteL(v)
    \/ \E b \in Byzantine :
           ByzEquivocateL(b) \/ ByzVoteEquivocateL(b)
           \/ ByzQuietVote(b) \/ ByzEarlyRelease(b)
           \/ ByzFalseCarry(b) \/ ByzReassert(b)
           \/ ByzSealProven(b)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ CrashL(n) \/ AttachRecoveryL(n) \/ SignRelease(n)
           \/ CarryRelease(n) \/ PushReleaseL(n)
           \/ PushConfL(n) \/ ReassertL(n) \/ ReassertCommitL(n)
           \/ Promise2L(n) \/ ReverseOnRelease(n)
           \/ SignStall(n) \/ SignOverride(n) \/ ByzOverride(n)
           \/ PushOverrideL(n) \/ OverrideReverseL(n)
           \/ SignSeal(n) \/ PushSealL(n)
           \/ SignRepair(n) \/ SignVoteVoid(n) \/ SignBilateralVoid(n)
           \/ ByzRepairSign(n) \/ ByzVoidVote(n) \/ ByzBilatVoid(n)
           \/ PushVoidL(n)
    \/ SignConfirm
    \/ ByzBlindConfirm
    \/ Commit2L
    \/ DeliverL
    \/ DeliverReleaseL
    \/ DeliverConfL
    \/ DeliverOverrideL
    \/ DeliverSealL
    \/ DeliverVoidL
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
    /\ \A m \in msgs :
          m \in [to: Nodes, sigs: SUBSET Signature, born: 0..TimeLimit]
    /\ stall \in [TallyEdges -> SUBSET Nodes]
    /\ ovrby \in [OvrOutcomes -> SUBSET Nodes]
    /\ ovr \in {"none", "commit", "void"}
    /\ oheld \in [Nodes -> BOOLEAN]
    /\ onet \subseteq Nodes
    /\ seal \subseteq Nodes
    /\ sheld \in [Nodes -> SUBSET Nodes]
    /\ \A m \in snet :
          /\ m \in [to: Nodes, sigs: SUBSET Nodes]
          /\ m.sigs # {}
    /\ repair \subseteq Nodes
    /\ vvoid \subseteq Nodes
    /\ lvoid \in BOOLEAN
    /\ lvheld \in [Nodes -> BOOLEAN]
    /\ lvnet \subseteq Nodes
    /\ bvoid \in [TallyEdges -> SUBSET Nodes]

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
   commit-order transient (a payee-side tally committing before a payer-side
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

(* ----- 13.4897 fallback probes (deliberately FALSE under SeekFallback =
   TRUE; scratch-LocalFallback*.cfg, -simulate; each violation a
   reachability witness) and the off-mode pin. ----- *)

(* A release really fires in fallback mode (positive — vacuously — in every
   SeekFallback = FALSE config). *)
ProbeNoFallbackReleaseL ==
    ~(SeekFallback /\ \E e \in TallyEdges : HasReleaseL(e))

(* THE DEADLINE ARM fires: some released tally's receiver still has its own
   give pending — the path free mode has and strict mode forbids, here
   gated by the per-position clock.  Sound as a state probe: OwnGivesDoneL
   is stable once true, so a state where it is still FALSE pins the sign
   itself to the deadline arm.  (Reads the receiver, so meaningful only in
   configs where every release is receiver-signed — all honest, no carry.) *)
ProbeNoPrematureReleaseL ==
    ~(\E e \in TallyEdges :
        HasReleaseL(e) /\ ~OwnGivesDoneL(Receiver(e)))

(* THE SEEK ARM fires early: a released tally before its own deadline.
   Sound as a state probe: now is monotone, so this state exists only if
   the sign itself beat ReleaseTimeL(e) — the early-sign shortcut is live. *)
ProbeNoLateSeekReleaseL ==
    ~(\E e \in TallyEdges : HasReleaseL(e) /\ now < ReleaseTimeL(e))

(* The off-mode pin (positive in SeekFallback = FALSE configs —
   scratch-LocalFallbackOff.cfg): with the fallback off, a release exists
   only once the flat window has opened (now is monotone, so the sign-time
   gate leaves this residue) — the gate refactor left the old clock in
   charge.  The REAL byte-identity check is the regression re-run of the
   unchanged configs against the state counts in findings/local-lift.md.
   Honest-release configs only: ByzEarlyRelease and CarryRelease sign
   without the clock by design. *)
FallbackOffInertL ==
    ~SeekFallback =>
        ((\E e \in TallyEdges : HasReleaseL(e)) => now >= Expire + Grace)

(* ----- 13.48971 delivery-bound pins and probes (header DELIVERY
   BOUND). ----- *)

(* The off-mode pin: with DelayBound = FALSE the stamp layer never moves
   (positive in every off config — checked over the complete
   LocalDirectOff space by scratch-LocalDelayOff.cfg); deliberately FALSE
   in a DelayBound = TRUE config where a push happens
   (scratch-LocalDelayInert.cfg — the non-vacuity leg).  The REAL
   byte-identity regression is the complete-search re-run of
   LocalDirectOff / scratch-LocalFallbackSeekIdentity against their
   recorded counts (findings/local-lift.md). *)
DelayInertL == msgs = {}

(* No orphan stamp: every [to, sigs] stamp group is backed by at least as
   many in-flight net copies, so a stamp that blocks TickL always has a
   deliverable message behind it — the no-spurious-deadlock argument,
   checked rather than assumed.  (Vacuously TRUE with DelayBound off:
   msgs = {}.) *)
StampBackedL ==
    \A m \in msgs :
        Cardinality({ s \in msgs : s.to = m.to /\ s.sigs = m.sigs })
            <= CopiesIn([to |-> m.to, sigs |-> m.sigs], net)

(* A message really is delivered under the bound (deliberately FALSE in a
   DelayBound = TRUE config — scratch-LocalDelayDeliver.cfg): somebody
   holds a signature it did not sign itself, which only delivery
   produces. *)
ProbeNoBoundedDeliveryL ==
    ~(DelayBound /\ \E n \in Nodes : \E s \in held[n] : s.signer # n)

(* The clock genuinely stalls at the bound (deliberately FALSE —
   scratch-LocalDelayStall.cfg): a live-destined stamped message is
   pending with now = born + Delay — exactly where the guard blocks TickL,
   so from this state only DeliverL (or DropL) of that message can move
   the clock on. *)
ProbeNoClockStallL ==
    ~(DelayBound /\ \E m \in msgs : m.to \notin down /\ now = m.born + Delay)

(* ----- 13.48972 fallback-study probes. ----- *)

(* THE COMMITTED-GIVE SEEK SHORT (deliberately FALSE under SeekFallback):
   a relay's receive-tally carries a release while its give-tally already
   carries an orig — and the whole state sits BEFORE Expire, so no release
   window ever opened and no delivery schedule was outwaited: the seek
   arm's "or committed" face let a receiver sign away its receipt against
   a give it could see ratified on its own shared record, while the
   commit evidence that would have blocked the release (the Classify
   guard) was still in flight.  Timing-free: reachable at ANY Step and
   ANY Delay, bound on or off — no deadline spacing or delivery promise
   touches it.  (The inner \E f excludes the payee, which gives on no
   tally: a payee self-release is the separate mode choice recorded at
   OwnGivesDoneL.) *)
ProbeNoSeekCommitShortL ==
    ~(/\ now < Expire
      /\ \E e \in TallyEdges :
           /\ HasReleaseL(e)
           /\ \E f \in TallyEdges :
                 Giver(f) = Receiver(e) /\ HasOrigL(f))

(* C9 under the fallback deadlines (the ProbeNoStuckLiveRefuserA shape
   with the flat window replaced by the payer give-tally's own per-position
   deadline): the payer sits past ReleaseTimeL of its give-tally, pending
   and unreleased, with its receiver LIVE — a live withholder and a dark
   partner leave the identical record: nothing.  Deliberately FALSE. *)
ProbeNoStuckLiveRefuserFbL ==
    ~(/\ now >= ReleaseTimeL(PayerEdgeL)
      /\ edge[PayerEdgeL] = "pending"
      /\ ~HasReleaseL(PayerEdgeL)
      /\ Receiver(PayerEdgeL) \notin down)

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
   carried (giver-signed) release sits immediately payee-side of a released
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

(* The ring's rest law (circular configs, Crashed = {}): payee-ward closure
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

--------------------------------------------------------------------------------
(* L2 (confirmation) properties — checked only by LocalConfirm* configs;    *)
(* with ConfirmRace = "none" the layer is frozen (ConfInertL).              *)
--------------------------------------------------------------------------------

(* The L0/L1 regression pin: with the L2 switches off, the confirmation
   and capacity layers never move (checked positively in the "none" twin
   and pinned re-runs). *)
ConfInertL ==
    /\ ~conf
    /\ cnet = {}
    /\ \A n \in Nodes : ~cheld[n]
    /\ \A e \in TallyEdges : lift2[e] = "none"

(* TypeInvariantL with the rel bound grown to 3 (orig + release + reassert
   can share a committed-then-carried-reversed-then-reasserted tally under
   L2a) and the four L2 variables typed.  L0/L1 configs keep the tight
   TypeInvariantL. *)
TypeInvariantL2 ==
    /\ TypeInvariantR
    /\ DOMAIN rel = TallyEdges
    /\ \A e \in TallyEdges :
          /\ Len(rel[e]) <= 3
          /\ \A i \in DOMAIN rel[e] : rel[e][i] \in ChitL
    /\ rheld \in [Nodes -> SUBSET TallyEdges]
    /\ \A m \in rnet :
          /\ m \in [to: Nodes, rels: SUBSET TallyEdges]
          /\ m.rels # {}
    /\ \A m \in msgs :
          m \in [to: Nodes, sigs: SUBSET Signature, born: 0..TimeLimit]
    /\ conf \in BOOLEAN
    /\ cheld \in [Nodes -> BOOLEAN]
    /\ cnet \subseteq Nodes
    /\ lift2 \in [TallyEdges -> {"none", "pending", "commit"}]
    /\ stall \in [TallyEdges -> SUBSET Nodes]
    /\ ovrby \in [OvrOutcomes -> SUBSET Nodes]
    /\ ovr \in {"none", "commit", "void"}
    /\ oheld \in [Nodes -> BOOLEAN]
    /\ onet \subseteq Nodes
    /\ seal \subseteq Nodes
    /\ sheld \in [Nodes -> SUBSET Nodes]
    /\ \A m \in snet :
          /\ m \in [to: Nodes, sigs: SUBSET Nodes]
          /\ m.sigs # {}

(* RULE 6's licence, pinned: the confirmation only ever attests a payer
   tally that really turned good.  Stable: at sign time the payer's edge
   was committed with no release attached, so its orig entry exists
   (releases are append-only — none now means none at the flip), and orig
   is never removed. *)
ConfirmNeedsGoodChit == conf => HasOrigL(PayerEdgeL)

(* No counterfeit confirmation: nothing is delivered or in flight unless
   the signature exists (the TokenGenuineL analogue). *)
ConfGenuineL == ((\E n \in Nodes : cheld[n]) \/ cnet # {}) => conf

(* The confirmation is monotone — signed once, never unsigned (the
   append-only analogue for a one-bit fact). *)
ConfStableL == [][conf => conf']_varsL

(* Every re-assertion is confirmation-licensed, receiver-signed, and
   ratification-backed (guards of ReassertL, checked rather than assumed —
   together they say the third kind is exactly the L2a resolution chit,
   nothing else). *)
ReassertNeedsConfirmL == (\E e \in TallyEdges : HasReassertL(e)) => conf

ReassertByReceiverL ==
    \A e \in TallyEdges :
        \A i \in ReassertIdxsL(e) : rel[e][i].by = Receiver(e)

ReassertOnCommitL ==
    \A e \in TallyEdges :
        HasReassertL(e) => (edge[e] = "commit" /\ HasReleaseL(e))

(* The L2a ranking, stated in full where the value is computed: a release
   still kills an UNconfirmed commit (ReleaseFreesGiverL's successor —
   that invariant itself holds only while no reassert exists), and only a
   re-assertion revives it. *)
ReleasedDeadUnlessReassertL ==
    \A e \in TallyEdges :
        (HasReleaseL(e) /\ ~HasReassertL(e)) => ~RuleEffectL(e)

(* THE CONVERGENCE LAW under L2a (ConvergesL's successor): per-edge value
   is a function of (edge status, release presence, reassert presence)
   ALONE — the order the evidence landed in is irrelevant, so the L2a/L2b
   verdict given the final held sets is order-independent (the ticket's
   ordering pin; the append-only ledger is what carries it). *)
ConvergesL2 ==
    \A e \in TallyEdges :
        RuleEffectL(e) <=>
            (edge[e] = "commit" /\ (~HasReleaseL(e) \/ HasReassertL(e)))

(* THE POLYLINE SHIELD: a confirmed payer chit is never released after the
   fact.  Two-party releases need an unratified edge; a carried release on
   PayerEdgeL needs the PAYER itself to carry, and a polyline payer has no
   receive-tally to be licensed by (ordered licence).  Polyline-only: on a
   cycle the originator receives on the wrap edge and CAN carry onto its
   own confirmed give — scratch-LocalConfirmWrapRelease is the deliberate
   violation. *)
ConfirmedChitStandsL == conf => ~HasReleaseL(PayerEdgeL)

(* THE L2a HEADLINE — the confirmation heals the route at rest: once every
   tally is dealt with (AllDealtL) and the re-assertion wave has fully run
   (every released tally re-ratified AND re-asserted), everyone — payee
   included, no exemption — sits at EXACTLY its committed intention.
   The strong antecedent is the resting conditioner (mid-gossip and
   mid-reassert states are excluded the way CarryRestL excludes mid-wave);
   its reachability is ProbeNoConfirmHealedRestL's violation. *)
ReassertRestA ==
    \A e \in TallyEdges :
        HasReleaseL(e) => (edge[e] = "commit" /\ HasReassertL(e))

ConfirmedEvenA ==
    (conf /\ AllDealtL /\ ReassertRestA) =>
        \A n \in Honest : BalL(n) = Intended(n)

(* The no-confirmation restriction of the L1 rest laws: with conf unsigned
   no reassert can exist (ReassertNeedsConfirmL), so L1's containment and
   ring-evenness hold verbatim on that half of the state space.  (The
   unrestricted CarriedContainmentL/RingCarriedEvenL break under L2a only
   on MID-REASSERT states — a reasserted give beside a not-yet-reasserted
   receive — which ReassertRestA above settles.) *)
CarriedContainmentNoConfL ==
    (AllDealtL /\ CarryRestL /\ ~conf) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalL(n) >= Intended(n)

RingCarriedNoConfEvenL ==
    (AllDealtL /\ CarryRestL /\ ~conf) => \A n \in Honest : BalL(n) = 0

(* SAFE-TO-SHIP's L2b ground: the clean ending is PERMANENT.  Once every
   tally is committed with no release anywhere, no release can ever appear
   (a first release must be two-party and SignRelease needs an unratified
   edge; a carry needs an existing release) — so god's-eye
   AllCommittedCleanL is a sufficient ship condition under BOTH variants.
   The L2b finding is that nothing the PAYEE can hold implies it. *)
CleanStaysCleanL == [][AllCommittedCleanL => AllCommittedCleanL']_varsL

(* The capacity layer's pins (configs with AllowLift2L): lift2 only moves
   forward, and the only road past BoundL is a re-assertion stacked on a
   reused slot (both promise arms were signed within BoundL against the
   then-visible exposure — the honest-discipline claim, SilenceOverlift's
   OverliftShapeO). *)
Lift2MonotoneL ==
    [][\A e \in TallyEdges :
          /\ lift2[e] = "commit"  => lift2'[e] = "commit"
          /\ lift2[e] = "pending" => lift2'[e] \in {"pending", "commit"}]_varsL

OverliftShapeL ==
    \A e \in TallyEdges :
        ReservedL(e) > BoundL => (HasReassertL(e) /\ lift2[e] # "none")

(* L2 vacuity probes (deliberately FALSE where so marked, scratch cfgs,
   -simulate; each violation is a reachability witness). *)

(* No second lift ever starts — POSITIVE in every config with AllowLift2L
   off (the lift2 add-a-variable pin); not used as a probe here (lift2 is
   armed only where the overlift question is asked). *)
ProbeNoLift2L == \A e \in TallyEdges : lift2[e] = "none"

(* A confirmation really signs AND propagates (reaches somebody beyond its
   signer). *)
ProbeNoConfirmL == ~(\E n \in Nodes \ {Payer} : cheld[n])

(* The clean confirmed ending is reachable: everything committed, no
   release anywhere, and the payee holds the confirmation — the state the
   payee ships in, and ConfirmedEvenA's clean face. *)
ProbeNoConfirmPaidL == ~(AllCommittedCleanL /\ SeenConfL(Payee))

(* A released chit really re-asserts (L2a; NoReassertL's deliberate
   violation — the Silence ProbeNoReassert shape). *)
ProbeNoReassertL == NoReassertL

(* The healed rest is reachable WITH a genuine re-assertion in it —
   ConfirmedEvenA's non-vacuity (its antecedent met other than by the
   clean ending). *)
ProbeNoConfirmHealedRestL ==
    ~(/\ conf
      /\ AllDealtL
      /\ ReassertRestA
      /\ \E e \in TallyEdges : HasReassertL(e))

(* The shipped payee's own reversed chit comes back by its own hand (L2a):
   payee holds the confirmation and its receive-tally carries a reassert. *)
ProbeNoPayeeHealA ==
    ~(SeenConfL(Payee) /\ HasReassertL(PayeeEdgeL))

(* THE OVERLIFT (L2a + lift2): an honest giver past its per-partner limit.
   Deliberately FALSE in scratch-LocalOverliftProbe (the witness trace
   carries the worst in-model excess, BoundL + 1); POSITIVE (holds) in the
   L2b config with lift2 armed — L2b never overlifts. *)
ProbeNoOverliftL == \A e \in TallyEdges : ReservedL(e) <= BoundL

(* THE SHIP LOSS (L2b): the payee relied on the confirmation and its
   receive-tally was reversed anyway — currently released with no reassert
   (under L2b: forever; under L2a the same state is reachable pre-heal,
   which is the variants' shared race, not the loss). *)
ProbeNoShipLossL ==
    ~(/\ SeenConfL(Payee)
      /\ HasReleaseL(PayeeEdgeL)
      /\ ~HasReassertL(PayeeEdgeL))

(* THE NOT-A-GLOBAL-PROOF COEXISTENCE (both variants): the payer's
   confirmation stands while a released, un-reasserted chit sits elsewhere
   on the route — the originator's good chit proves nothing about the
   others.  Deliberately FALSE; the violation is the ticket's witness. *)
ConfirmIsNotGlobalProof ==
    ~(/\ conf
      /\ \E e \in TallyEdges : HasReleaseL(e) /\ ~HasReassertL(e))

(* A party relies on the confirmation while NOT holding the commit
   evidence it attests: the two facts travel independently. *)
ProbeNoBlindConfirmL ==
    ~(\E n \in Nodes \ {Payer} :
        SeenConfL(n) /\ Classify(held[n]) # "commit")

(* The confirmation is signed and LOST: the payer crashed before any push,
   so no live party can ever learn it (PushConfL needs a holder; the only
   holder is down) — the payee never ships: stuck, not short. *)
ProbeNoConfLostL ==
    ~(/\ conf
      /\ Payer \in down
      /\ cnet = {}
      /\ \A n \in Nodes : ~cheld[n])

--------------------------------------------------------------------------------
(* 13.48964 (adversarial) value layer and rest laws — checked only by the   *)
(* LocalByz* / LocalCollude* configs; in every honest config BalA = BalL    *)
(* (recov frozen all-FALSE there).                                          *)
--------------------------------------------------------------------------------

(* THE TESTED CROSS-LICENCE RANKING (reported, not decided — the L0 header
   deferred exactly this to the adversarial sibling): a recovery chit,
   licensed by PROVEN equivocation (C2 evidence), outranks EVERYTHING on
   its tally — the reassert included; the release-ledger ranking is
   otherwise RuleEffectL unchanged. *)
ContributionA(n, e) ==
    IF StallRankValueL(e)   \* 13.651 re-route: = RuleEffectL(e) /\ ~recov[e]
                            \* verbatim with HumanStall off (the first arm)
    THEN (IF n = Receiver(e) THEN 1 ELSE IF n = Giver(e) THEN -1 ELSE 0)
    ELSE 0

RECURSIVE SumContribA(_, _)
SumContribA(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionA(n, e) + SumContribA(n, S \ {e})

BalA(n) == SumContribA(n, { e \in TallyEdges : n \in e })

(* THE STRUCTURAL WALK-AWAY CEILING (checked, not just argued): on a
   one-unit lift every node has at most one receive-tally (+1 at best) and
   at most one give-tally (-1 at worst), so BalA(n) \in -1..1 in EVERY
   reachable state — no single cheat can net more than +1, which is exactly
   what defaulting on one direct partner yields.  A coalition's net is the
   sum over its EXTERNAL edges (internal edges cancel), bounded by its
   incoming external edges = the number of direct-partner defaults
   available to it: no coalition beats walk-away in magnitude either.  The
   per-cfg coalition sums (in the wrapper modules) pin each instance. *)
UnitRangeA == \A n \in Nodes : BalA(n) \in -1..1

(* No recovery chit anywhere — the recovery wave has not begun (identically
   RecovInertL wherever RecoveryEnabled = FALSE). *)
RecovQuietA == \A e \in TallyEdges : ~recov[e]

(* CarryRestL with the HONEST carve-out in the antecedent: a LIVE BYZANTINE
   giver that refuses to carry would otherwise hold the plain conditioner
   FALSE forever, making every conditioned invariant vacuous exactly where
   the attack parks the harm.  The byzantine giver's un-carried tally is
   the attack itself, not mid-wave. *)
CarryRestA ==
    \A e \in TallyEdges :
        (/\ Giver(e) \in Honest
         /\ Giver(e) \notin down
         /\ \E f \in TallyEdges : Receiver(f) = Giver(e) /\ HasReleaseL(f))
            => HasReleaseL(e)

(* CarriedContainmentL over BalA with the honest carve-out, the recovery
   wave quiet: at carried rest no LIVE honest party except the PAYEE ends
   short, byzantine neighbours or not.  A violation reaching OUTSIDE
   ByzNbhd is a remote-harm finding against the design (routing: a fix/
   ticket with the trace). *)
CarriedContainmentA ==
    (AllDealtL /\ CarryRestA /\ RecovQuietA) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* The ring rest law over BalA (~conf keeps L2a mid-/post-reassert states
   out, exactly as RingCarriedNoConfEvenL does). *)
RingCarriedEvenA ==
    (AllDealtL /\ CarryRestA /\ RecovQuietA /\ ~conf) =>
        \A n \in Honest : BalA(n) = 0

(* THE FULL-RECOVERY REST (terminus-double / circular, where the
   equivocation boundary sits at the payee and EVERY tally is reversible):
   once proof is produced and the recovery wave has run over every
   reversible tally, every honest party sits exactly even — the forfeited
   payment lands on the (byzantine) payee: self-harm.  Mid-wave is excluded
   exactly as WaveDone excludes it. *)
RecoveredEvenA ==
    (ProducedEquivs # {} /\ \A e \in ReversibleEdges : recov[e]) =>
        \A n \in Honest : BalA(n) = 0

--------------------------------------------------------------------------------
(* 13.48964 probes (deliberately FALSE where so marked; scratch cfgs,       *)
(* -simulate; each violation is a reachability witness).                    *)
--------------------------------------------------------------------------------

(* A byzantine-signed release chit really lands on the shared record — the
   attack fires at all.  Its FORM still passes ReleaseByEndpointL: the
   signature is genuine; the LICENCE is what was missing. *)
ProbeNoByzChitA ==
    ~(\E e \in TallyEdges : \E i \in RelIdxsL(e) : rel[e][i].by \in Byzantine)

(* THE LAUNDERING (C2 with the C9 caveat): the payee's receive-tally is
   carried-released by its HONEST giver while NO receiver-signed two-party
   release exists anywhere — nothing timed out; the chain bottoms in a
   byzantine false carry, and the honest carrier could not locally tell
   (its licence reads only "a release exists on my receive-tally"). *)
ProbeNoLaunderA ==
    ~(/\ CarriedRelL(PayeeEdgeL)
      /\ Giver(PayeeEdgeL) \in Honest
      /\ \A e \in TallyEdges :
            \A i \in RelIdxsL(e) : rel[e][i].by # Receiver(e))

(* C2, both faces held: some HONEST node holds a voter's C and NC — the
   self-proving, attributable evidence a double-sign leaves behind. *)
ProbeNoBothFacesA == ~(\E n \in Honest : Equivs(held[n]) # {})

(* The full-recovery rest really is reachable (RecoveredEvenA non-vacuity). *)
ProbeNoFullRecovA ==
    ~(ProducedEquivs # {} /\ \A e \in TallyEdges : recov[e])

(* C9, refusal = outage: the payer sits past the grace window on a pending,
   unreleased give-tally whose receiver is LIVE — from the payer's chair a
   live refuser and a dark partner produce the same record: nothing. *)
ProbeNoStuckLiveRefuserA ==
    ~(/\ now >= Expire + Grace
      /\ edge[PayerEdgeL] = "pending"
      /\ ~HasReleaseL(PayerEdgeL)
      /\ Receiver(PayerEdgeL) \notin down)

(* The withheld confirmation (L2a, byzantine payer, no switches): the clean
   all-committed ending with the confirmation never signed — the payee ends
   even and UNSHIPPED: stuck, not short. *)
ProbeNoCleanUnshippedA == ~(AllCommittedCleanL /\ ~conf)

(* The BYZ-TIMED overlift: exposure past BoundL where the reassert that did
   it is byzantine-signed.  OverliftShapeL still bounds the road — the
   coalition cannot overlift MORE than the honest L2a clash (BoundL + 1);
   it can only choose WHEN, and against WHOM. *)
ProbeNoByzTimedOverliftA ==
    ~(\E e \in TallyEdges :
        /\ ReservedL(e) > BoundL
        /\ \E i \in ReassertIdxsL(e) : rel[e][i].by \in Byzantine)

--------------------------------------------------------------------------------
(* 13.6 leading-mix properties (header 13.6) — the finality predicate, the   *)
(* mix convergence law, the R-repair rest laws, and the probes.  Checked by  *)
(* the LocalMix3* configs; every pre-13.6 config is untouched (LateRanking   *)
(* defaults "final" and none of these names appears in their cfgs).          *)
--------------------------------------------------------------------------------

(* The per-edge value effect under the mix — BalA's effect, named once so
   the finality and convergence statements read it verbatim.  13.651
   re-route: StallRankValueL's first arm is RuleEffectL(e) /\ ~recov[e]
   verbatim with HumanStall off, so every pre-13.651 config is untouched;
   on human-stall carriers this is where the stall/override rank enters
   every study statement at once. *)
PerEdgeValueL(e) == StallRankValueL(e)

(* THE MIX CONVERGENCE LAW (ConvergesL2 extended with the recov term):
   per-edge value under the mix is a function of (edge status, release
   presence, reassert presence, reverse presence) ALONE — edge is
   commit-wins-convergent under Refinalize, rel is append-only, recov is
   monotone, so there is no first-wins lock in the VALUE path (the
   decision/releaseOnce lock is on the node's decision — header 13.6). *)
ConvergesMixL ==
    \A e \in TallyEdges :
        PerEdgeValueL(e) <=>
            (edge[e] = "commit" /\ (~HasReleaseL(e) \/ HasReassertL(e))
                /\ ~recov[e])

(* A reverse can still legally land on e — two arms, one per licence.
   FIRST (double-vote): recovery armed, e not yet reversed, and an
   equivocation proof exists or can still be produced.  Equivs reads VOTE
   faces (Cset \cap NCset), so with the mix's sole-voter payee "can still
   be produced" is exactly "the payee is byzantine (and vote equivocation
   is modelled)" — the payee-honesty read the finality predicate needs
   (A21).  A byzantine non-voter never enters ProducedEquivs, so the
   Voters intersection is the precise form.
   SECOND (13.64 release-trigger): some payer-side tally (ANY RIdx(u) <
   RIdx(e), not just the immediate prev) is released, reversed, or still
   un-committed ("could still be released").  SOUNDNESS of the negation:
   if every payer-side tally is committed-clean, none can ever be released
   (SignRelease / ByzEarlyRelease need an unratified edge, commits are
   permanent, CarriedRelease is excluded by the ASSUME) and none can be
   reversed by THIS wave (induction on RIdx: each trigger needs a released
   or reversed predecessor); a double-vote reversal of a payer-side tally
   is covered by the FIRST arm whenever such proof can form.  The
   transitivity is load-bearing: a committed-clean prev whose OWN prev is
   released can still be reversed, then trigger e — the immediate-prev-only
   form is UNSOUND.  A too-loose arm only withholds finality (the safe
   direction).
   NOTE: tightness of this second arm is MODEL-CHECKED by FinalValueStableL
   (a too-tight arm would declare finality before a reachable recov flip and
   FinalValueStableL would fail), and non-vacuously so — the UnwindWave
   witness proves recov flips are reachable here.  The belt-and-braces
   cross-check the implementer deferred (a FinalValueNaive-style variant
   built on the UNSOUND immediate-prev-only form, asserted VIOLATED) is NOT
   built; add it only if a later ranking mode makes the hand argument above
   harder to trust.  Tracked in 13.64 study ticket. *)
ReverseCanFormL(e) ==
    \/ /\ RecoveryEnabled
       /\ ~recov[e]
       /\ (ProducedEquivs # {} \/ (AllowVoteEquiv /\ Byzantine \cap Voters # {}))
    \/ /\ ReleaseTriggeredReversal
       /\ ~recov[e]
       /\ \E u \in TallyEdges :
            /\ RIdx(u) < RIdx(e)
            /\ (HasReleaseL(u) \/ recov[u] \/ edge[u] # "commit")

(* ----- 13.651 human-stall finality. ----- *)

(* An override can STILL be signed: the class is armed and nothing has
   decided.  CONSERVATIVE: the signers are untimed humans, so while the
   class is armed and nothing has decided, an override is treated as always
   still possible — the safe direction (a too-loose arm only withholds
   finality).  The measurable headline: while an override can still be
   signed, NOTHING below it is strictly final — the A21 shape keyed to the
   override instead of the byzantine payee. *)
OverrideCanFormL == HumanStall /\ OverrideClass # "none" /\ ovr = "none"

(* FinalValueL's human-stall form.  Stability of each arm (hand-checked):
   ovr is monotone once decided; the wave-mode recov only fires under
   ovr = "void", where value is already none or gated by the recov[e]
   conjunct; ~ReverseCanFormL is stable by the existing 13.6 argument; a
   committed edge never gains new stall halves (SignStall's edge # "commit"
   guard), so a half-stall on a committed tally stays inert-final; no
   release can ever land under the stall (the ~HumanStall gate on
   SignRelease + the ByzEarlyRelease/CarriedRelease ASSUMEs).  A stalled
   SelfHeal VOID edge is deliberately NOT final (commit-wins Refinalize
   could flip it to commit and the heal would move value) — conservative. *)
FinalValueHSL(e) ==
    \/ recov[e] /\ ~OverrideBeatsProof   \* the double-sig reverse is final
                                         \* above the override
    \/ ovr = "commit" /\ (OverrideBeatsProof \/ ~ReverseCanFormL(e))
    \/ ovr = "void" /\ (VoidOverrideMode = "direct" \/ recov[e])
    \/ /\ ~OverrideCanFormL /\ ovr = "none"
       /\ \/ recov[e]
          \/ /\ ~ReverseCanFormL(e)
             /\ \/ StalledL(e) /\ (~SelfHeal \/ edge[e] = "commit")
                \/ ~StalledL(e) /\ edge[e] = "commit" /\ ~HasReleaseL(e)

(* ----- 13.67 formal-seal finality. ----- *)

(* FinalValueL's formal-seal form.  Stability of each arm (hand-checked):
     - recov /\ ~SealBeatsProof: the proof is the top rank and recov is
       monotone (RecoveryStable) — none, forever (A21).
     - sealed AND record-ratified (SealedL /\ RuleEffectL): SealedL is
       monotone (seal append-only); RuleEffectL here is orig-good (the
       reassert arm is dead: L2a and repair are excluded by the ASSUMEs),
       orig is monotone and no release can land on a ratified edge
       (SignRelease/ByzEarlyRelease need edge # "commit"; CarriedRelease
       excluded) — so the committed value stands.  Under seal-wins the
       seal alone settles it (recov is ignored by SealRankValueL's shield
       arm); under proof-wins it also needs ~ReverseCanFormL (no proof can
       still form — with a byzantine payee that can still double-vote,
       nothing below the proof is ever strictly final: the fork's cost).
     - below the seal: the base R-final committed-clean arm verbatim.  A
       sealed tally whose edge is still PENDING is NOT final (all three
       participants can hold the proof and seal before any optional
       FinalizeL flips the edge — the ratification can still land and move
       value); a reversed-but-unsealed tally is NOT final under seal-wins
       (a completing seal would shield it and flip the value), and under
       proof-wins it is arm 1; a released tally below the seal is
       conservatively not final (costless under base (i): no release
       exists there). *)
FinalValueSL(e) ==
    \/ recov[e] /\ ~SealBeatsProof
    \/ /\ SealedL /\ RuleEffectL(e)
       /\ (SealBeatsProof \/ ~ReverseCanFormL(e))
    \/ /\ ~recov[e] /\ ~ReverseCanFormL(e)
       /\ edge[e] = "commit" /\ ~HasReleaseL(e) /\ ~CarriedRelease

(* ----- 13.68 escalation-ladder finality. ----- *)

(* THE SEAL IS BLOCKED, STABLY: some participant is outside the seal and
   can never enter it — it is down (crash is permanent), or it is a
   non-byzantine node whose HIGH key is on a void fact (SignSeal's 13.68
   one-signature guard refuses it forever — vvoid/bvoid are append-only —
   and ByzSealProven needs b \in Byzantine).  The predicate is STABLE:
   down/vvoid/bvoid only grow, and the blocked witness can never enter
   seal, so ~SealedL is stable alongside it.  This is what lets a decided
   void (or a bilateral void) be called FINAL below an incomplete seal —
   without it a late-completing seal would outrank the void
   (LadderRankValueL: sealed › majority-void). *)
SealBlockedL ==
    \E n \in Participants :
        /\ n \notin seal
        /\ \/ n \in down
           \/ /\ n \notin Byzantine
              /\ (n \in vvoid \/ \E e \in TallyEdges : n \in bvoid[e])

(* FinalValueL's escalation-ladder form.  Stability of each arm
   (hand-checked, and model-checked via FinalValueStableL):
     - recov /\ ~SealBeatsProof: the proof is the top rank and recov is
       monotone — none, forever (A21; inherited verbatim).
     - sealed AND record-ratified: FinalValueSL's sealed arm VERBATIM —
       the seal outranks BOTH voids (a complete seal past a majority void
       carries >= VoidNeedL double-signers, SealVoidExclusiveL), so no
       void conjunct is needed: the committed value stands.
     - decided majority void below a STABLY blocked seal: final none on
       every tally (lvoid is monotone; SealBlockedL keeps the seal — the
       only fact that outranks the void — out forever; recov also reads
       none, so a late proof changes nothing).
     - bilateral void below a stably blocked seal: final none for THAT
       tally, same argument per-tally.
   NO arm covers an unsealed commit below an UNDECIDED ladder: the
   HIGH-key voids are untimed people-action (the SignOverride liveness
   stance), so while a void can still be signed and the seal can still
   complete, nothing below a decided void / a complete seal / recov is
   strictly final — the conservative stance, stated in the findings. *)
FinalValueLadderL(e) ==
    \/ recov[e] /\ ~SealBeatsProof
    \/ /\ SealedL /\ RuleEffectL(e)
       /\ (SealBeatsProof \/ ~ReverseCanFormL(e))
    \/ lvoid /\ ~SealedL /\ SealBlockedL
    \/ BilatVoidedL(e) /\ ~SealedL /\ SealBlockedL

(* THE FINALITY PREDICATE (lift-rules.md § Finality): e's value is FINAL
   when no fact that outranks its current value can still legally be
   signed.  13.651: under HumanStall the rank is the stall-aware one and
   the predicate is FinalValueHSL above; otherwise the pre-13.651 body,
   byte-identical.  Sufficient (conservative) arms, from the rank +
   licences:
     - recov[e]: reverse is the top rank and recov is monotone
       (RecoveryStable) — none, forever.
     - Otherwise a reverse must be impossible (~ReverseCanFormL — with a
       byzantine payee nothing below reverse is ever strictly final, A21),
       and then:
       - committed clean: a first release needs an unratified edge
         (SignRelease / ByzEarlyRelease guards; CleanStaysCleanL's shape),
         so with the carried release off no release can ever land — value
         is final.
       - released, no reassert: none is final only while NO reassert
         licence is armed (neither L2a's confirmation licence nor
         R-repair's commit-proof licence).  Under R-repair a released none
         is NOT final while a commit proof can still arrive — the key
         R-repair difference.
       - reasserted: value revived; the release slot is used
         (~HasReleaseL guard blocks a second), orig cannot land on a
         released tally — only a reverse could change it, excluded above. *)
FinalValueL(e) ==
    IF HumanStall THEN FinalValueHSL(e)
    ELSE IF FormalSeal THEN
        (IF Ladder THEN FinalValueLadderL(e) ELSE FinalValueSL(e))
    ELSE \/ recov[e]
         \/ /\ ~ReverseCanFormL(e)
            /\ \/ (edge[e] = "commit" /\ ~HasReleaseL(e) /\ ~CarriedRelease)
               \/ (HasReleaseL(e) /\ ~HasReassertL(e)
                     /\ ConfirmRace # "L2a" /\ LateRanking # "repair")
               \/ HasReassertL(e)

(* A value, once final, never changes — the order-free "no first-wins lock
   in the value path" check stated as a property over BalA's per-edge
   effect. *)
FinalValueStableL ==
    [][\A e \in TallyEdges :
          FinalValueL(e) => (PerEdgeValueL(e) <=> (PerEdgeValueL(e))')]_varsL

(* The DELIBERATELY WRONG finality variant (non-vacuity of the check): it
   marks every released, un-reasserted tally final regardless of the
   ranking mode.  Under R-repair a later commit proof re-asserts the chit
   and the "final" value changes — FinalValueNaiveStableL is VIOLATED
   (scratch-LocalMix3NaiveFinal.cfg), proving FinalValueStableL is not
   passing vacuously. *)
FinalValueNaiveL(e) ==
    FinalValueL(e) \/ (HasReleaseL(e) /\ ~HasReassertL(e))

FinalValueNaiveStableL ==
    [][\A e \in TallyEdges :
          FinalValueNaiveL(e) =>
              (PerEdgeValueL(e) <=> (PerEdgeValueL(e))')]_varsL

(* ----- R-repair rest laws (the CarriedContainmentA / ConfirmedEvenA
   shapes, re-conditioned for the commit-proof reassert).  The plain
   CarriedContainmentA is deliberately NOT checked under R-repair: a
   mid-repair state — a give-tally reasserted beside a receive-tally
   released and not (yet) re-committed — sits inside its antecedent and
   really is short, exactly the repair-in-progress transient.  The two
   laws below split the space the way the L2a pair does. ----- *)

(* No reassert anywhere — the R-final-shaped half of the R-repair space. *)
NoReassertStateL == \A e \in TallyEdges : ~HasReassertL(e)

(* On that half the L1 containment law holds verbatim. *)
ContainmentNoReassertA ==
    (AllDealtL /\ CarryRestA /\ RecovQuietA /\ NoReassertStateL) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* THE HEALED REST: every released tally re-committed and re-asserted, the
   recovery wave quiet — everyone sits at exactly its committed intention
   (the repair repaid everyone; ConfirmedEvenA's shape with ReassertRestA
   as the conditioner). *)
MixHealedEvenA ==
    (AllDealtL /\ ReassertRestA /\ RecovQuietA) =>
        \A n \in Honest : BalA(n) = Intended(n)

(* ----- 13.6 probes (deliberately FALSE where so marked; scratch cfgs —
   complete searches at the LocalMix3 size, so a violation is a
   reachability proof and a clean finish is a proof of absence). ----- *)

(* A recovery chit fires while a release is present on the route — the two
   armed-together licences really interleave (deliberately FALSE,
   scratch-LocalMix3ReverseAfterRelease.cfg). *)
ProbeNoReverseAfterReleaseL ==
    ~(/\ \E e \in TallyEdges : recov[e]
      /\ \E f \in TallyEdges : HasReleaseL(f))

(* Under R-repair a commit really re-asserts a released tally
   (deliberately FALSE, scratch-LocalMix3CommitReassert.cfg; positive —
   vacuously — in every LateRanking = "final" config). *)
ProbeNoCommitReassertL ==
    ~(LateRanking = "repair" /\ \E e \in TallyEdges : HasReassertL(e))

(* A reverse outranks a reassert: one tally carries BOTH a reassert chit
   and a recovery chit — the holder legitimately held both the commit
   proof (licensing the reassert) and the double-sign proof (licensing
   the reverse); BalA gives none (ConvergesMixL, checked alongside, pins
   the value).  Deliberately FALSE,
   scratch-LocalMix3ReverseBeatsReassert.cfg. *)
ProbeNoReverseBeatsReassertL ==
    ~(\E e \in TallyEdges : HasReassertL(e) /\ recov[e])

--------------------------------------------------------------------------------
(* 13.603 leading-mix study statements (R-final search) — DEFINITIONS ONLY:  *)
(* no action or constant below, so no pre-existing config's state space      *)
(* moves (byte-identity comparator: the complete LocalDirectOff re-run       *)
(* recorded in findings/leading-mix.md).  Checked by the LocalMix* study     *)
(* configs; no earlier cfg names any of these.                               *)
--------------------------------------------------------------------------------

(* THE FALLBACK-SHAPED CONTAINMENT (CarriedContainmentA's antecedent adapted
   to the seek-then-sign release): under SeekFallback there is no carried
   wave to wait out — the receiver's seek/deadline duty is per-tally and
   leaves no mid-wave transient — so the fallback rest is AllDealtL itself
   (every tally ratified or released), with the recovery wave quiet.  At
   that rest no LIVE honest party except the PAYEE (the loss sink by mode
   choice) ends short.  EXPECTED STATUS: VIOLATED over free schedules (the
   13.48972 finding — free schedules short a relay at every Step; the mix
   study re-witnesses it with recovery armed), HOLDS on duty-compliant
   timely schedules (LocalMixTimely).  A violation whose short party sits
   OUTSIDE ByzNbhd in a run where the schedule duties are KEPT would be a
   remote-harm finding; over free schedules the short is schedule-caused
   and its adjacency is measured to the late/withheld message, not to the
   byzantine set. *)
FallbackContainmentA ==
    (AllDealtL /\ RecovQuietA) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* THE AUDIT'S "FIXABLE ALONE" LEG (audit/AuditRecovery.tla CanFix, restated
   over this model's machinery): n alone, now, with evidence it holds, can
   improve its own balance —
     - ratify a pending, unreleased receive-tally from the commit proof it
       holds (FinalizeL's licence), or
     - reverse a value-live give-tally with the double-sign proof it holds
       (AttachRecoveryL's licence).  The audit's May has no wave order (its
       Reverse fires on proof + boundary alone); AttachRecoveryL does, so
       "alone" here means n can RUN the wave itself: every not-yet-reversed
       tally before e in wave order is one n is an endpoint of — n attaches
       those first (each is reversible, RIdx < RIdx(e) <= XStarPos; a
       reversal of a void/released tally is legal and value-inert), and
       the wave reaches e.  The strict one-step reading (WaveReached NOW)
       is an artifact-maker: the 3-party victim holding the payee's double
       signature fails it while two attaches on its OWN two tallies fix it
       — measured 13.603, findings/leading-mix.md. *)
CanFixAloneA(n) ==
    \/ \E e \in TallyEdges :
         /\ n = Receiver(e) /\ edge[e] = "pending" /\ ~HasReleaseL(e)
         /\ Classify(held[n]) = "commit"
    \/ \E e \in TallyEdges :
         /\ n = Giver(e) /\ PerEdgeValueL(e)
         /\ HasProof(held[n]) /\ e \in ReversibleEdges
         /\ \A u \in TallyEdges :
                (RIdx(u) < RIdx(e) /\ ~recov[u]) => n \in u

(* THE AUDIT-SHAPED STUCK-SHORT TEST (audit NeverStuckShort, cited): every
   LIVE honest party except the payee is at or above its committed-lift
   floor, OR can fix its own balance alone with evidence it holds.
   MEASURED STATUS (13.603): VIOLATED on EVERY leg, including the timely
   one — but by the IN-FLIGHT TRANSIENT, not only by the loss.  The audit
   model shows the ratifying proof to the tally partner ATOMICALLY at
   Record (its Carry switch; its own nocarry4 run is violated), while this
   model carries proof by gossip (Push/Deliver) — so the instant the payee
   ratifies its receive, the relay one step toward the payer is "short"
   with its fixing evidence still in the network, and this one-step
   statement fires on normal mid-flight progress (minimal traces: 13
   states timely, 10 honest-free, 12 byz — findings/leading-mix.md).  The
   statement that separates the transient from the permanent loss is the
   REST form below (NeverStuckShortRestA).  The R-repair sibling adds the
   commit-proof reassert at the loss, not at the transient. *)
NeverStuckShortMixA ==
    \A n \in Honest :
        (n \notin down /\ n # Payee) =>
            (BalA(n) >= Intended(n) \/ CanFixAloneA(n))

(* THE REST-STATE STUCK-SHORT TEST: FallbackContainmentA weakened by the
   fix-alone disjunct — at the fallback rest (every tally ratified or
   released, recovery quiet) a live honest non-payee is at its floor OR
   still holds evidence that fixes it alone.  At that rest no receive is
   pending, so the ratify leg is dead and only the double-sign reverse
   licence can save a short party: on an honest carrier no proof can ever
   exist and this is exactly FallbackContainmentA; on the byzantine
   carrier it asks whether the at-rest victim holds the cheat's double
   signature.  EXPECTED: VIOLATED over free schedules (the late-commit
   victim holds no equivocation evidence — the loss is PERMANENT under
   LateRanking = "final"), the kept-assumptions green on timely duties. *)
NeverStuckShortRestA ==
    (AllDealtL /\ RecovQuietA) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) =>
                (BalA(n) >= Intended(n) \/ CanFixAloneA(n))

(* Cross-subsystem witness (deliberately FALSE, scratch cfg): a recovery
   chit and a release chit share ONE tally — the recovery wave reached a
   released tally (AttachRecovery never reads rel: reversing a value-dead
   chit is legal and harmless) or a release landed beside an earlier
   reverse (SignRelease never reads recov).  Both orders read none once
   via BalA (ContributionA's ~recov conjunct on an already-release-dead
   effect); UnitRangeA / OneUnitFloorL checked alongside pin no double
   count. *)
ProbeNoReverseOnReleasedL ==
    ~(\E e \in TallyEdges : recov[e] /\ HasReleaseL(e))

--------------------------------------------------------------------------------
(* 13.64 partition-unwind study statements — DEFINITIONS ONLY: no action or  *)
(* constant below, so no pre-existing config's state space moves             *)
(* (byte-identity comparator: the complete LocalDirectOff and                *)
(* scratch-LocalMix3NoRelFinal re-runs).  Checked by the *Unwind* study      *)
(* configs; no earlier cfg names any of these.                               *)
--------------------------------------------------------------------------------

(* THE WAVE AT REST: every triggered, not-yet-reversed tally with a live
   honest endpoint has been reversed.  The unwind's rest conditioner — the
   release-triggered wave is optional scheduling (ReverseOnRelease is a
   plain disjunct), so a "loss" state with the wave not yet fired is a
   TRANSIENT, and the laws below condition on the wave having run. *)
UnwindRestA ==
    \A e \in TallyEdges :
        (/\ ReverseTriggerL(e)
         /\ \E n \in e : n \in Honest /\ n \notin down)
            => recov[e]

(* THE UNWIND CONTAINMENT (the FallbackContainmentA shape re-conditioned on
   the wave's rest).  FallbackContainmentA itself CANNOT hold under the
   unwind — its RecovQuietA antecedent is FALSE at every cured state (the
   cure IS a recov chit) and TRUE at the pre-wave transient, so it keeps
   firing on the R-final loss state with the wave not yet fired
   (scratch-LocalMix3UnwindFbContain.cfg, deliberately VIOLATED).  This
   form claims the flip: at AllDealtL with the wave at rest, no live honest
   non-payee is short.  EXPECTED: HOLDS at 3 parties. *)
UnwindContainmentA ==
    (AllDealtL /\ UnwindRestA) =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* ALL-OR-NONE VALUE: once any release exists, the wave at rest leaves NO
   tally value-live — the whole payment is unwound, a late message costs a
   FAILED SALE, not a lost unit.  EXPECTED: HOLDS at 3 parties (the payee
   never releases under the armed PayeeNeverReleases, so the payer's give
   is the only releasable tally and every trigger chain starts there).
   EXPECTED VIOLATED at >= 4 parties (the mid-route-release hole: a relay
   releases its receive at deadline while the payer-side tally is already
   committed-clean — the chain runs only payee-ward of the break, the
   committed payer-side tally is unreachable, the payer has paid and its
   neighbour keeps the unit).  The 4-party witness is the study ticket's. *)
ProbeValueAllNoneA ==
    (/\ AllDealtL
     /\ UnwindRestA
     /\ \E e \in TallyEdges : HasReleaseL(e))
        => \A e \in TallyEdges : ~PerEdgeValueL(e)

(* CanFixAloneA extended with the release-trigger licence: n is the giver
   of a value-live, un-reversed, TRIGGERED tally — one signature of n's own
   (ReverseOnRelease) zeroes its give and fixes its balance.  No held-proof
   read: the trigger is on the shared record. *)
CanFixAloneUnwindL(n) ==
    \/ CanFixAloneA(n)
    \/ \E e \in TallyEdges :
         /\ n = Giver(e)
         /\ PerEdgeValueL(e)
         /\ ~recov[e]
         /\ ReverseTriggerL(e)

(* THE UNWIND STUCK-SHORT TEST (NeverStuckShortRestA re-based): at
   AllDealtL — WITHOUT waiting for the wave — every live honest non-payee
   is at its floor or can fix itself alone.  The pre-wave short IS
   self-fixable: the R-final victim is the GIVER of the triggered tally
   and reverses it with its own one signature (CanFixAloneUnwindL).
   EXPECTED: HOLDS at 3 parties, honest AND byzantine carriers (13.603's
   permanent byzantine rest-short becomes self-fixable: the victim's
   receive is released, so its give is triggered).  The reclassification of
   R-final's permanent loss into a self-fixable transient is the headline. *)
NeverStuckShortUnwindRestA ==
    AllDealtL =>
        \A n \in Honest :
            (n \notin down /\ n # Payee) =>
                (BalA(n) >= Intended(n) \/ CanFixAloneUnwindL(n))

(* GEOMETRY PIN: the payer's give has no RIdx-1 predecessor on either route
   shape, so it is never reverse-triggered — a payer-side release stays
   final (R-final on the payer's side).  EXPECTED: HOLDS. *)
PayerGiveNeverTriggeredL == ~ReverseTriggerL(PayerEdgeL)

(* ...and the only reversal that can land on it is the double-vote arm. *)
PayerGiveReverseOnlyByProofL == recov[PayerEdgeL] => ProducedEquivs # {}

(* THE SHIP GATE (confirmation as an L2b information-only gate): once the
   originator's confirmation is signed, the payee's receive is never
   reversed.  EXPECTED: HOLDS at 3 parties — the 3-party argument is a
   proof: the payee never releases (armed PayeeNeverReleases), the relay's
   only release target is the payer's give, which SignConfirm's
   all-committed-clean guard proves committed-clean, commits are permanent,
   and released-then-committed is blocked by SignConfirm's ~HasReleaseL
   read.  EXPECTED VIOLATED at >= 4 parties (the same mid-route-release
   hole: a release below the confirmed give seeds the chain AFTER the
   confirmation arrived — shipped, then unwound; the key counter-finding
   against the payer-confirmation ship gate on longer routes). *)
ConfShieldsPayeeEdgeL == conf => ~recov[PayeeEdgeL]

(* The same gate read at the payee's chair (goods move on SeenConfL(Payee),
   never on god's-eye conf).  Under the armed PayeeNeverReleases the
   payee-side loss shape is a REVERSAL, not a release — ProbeNoShipLossL is
   vacuously positive in every unwind config; THIS is the live form.
   EXPECTED: HOLDS at 3 parties, VIOLATED at >= 4. *)
ProbeNoShipReversalL == ~(SeenConfL(Payee) /\ recov[PayeeEdgeL])

(* Witness probes (deliberately FALSE; scratch cfgs — complete searches at
   the LocalMix3 size, so a violation is a reachability proof). *)

(* The wave really reaches the payee's receive with no double-vote proof
   anywhere — the pure release-triggered chain runs end to end
   (scratch-LocalMix3UnwindWave.cfg; the trace doubles as the
   spiteful-relay witness: the relay releases though it could have
   committed, the sale dies, the relay ends even). *)
ProbeNoReleaseWaveToPayeeL ==
    ~(/\ recov[PayeeEdgeL]
      /\ \E e \in TallyEdges : HasReleaseL(e)
      /\ ProducedEquivs = {})

(* A triggered reversal lands on a still-PENDING tally with no proof
   anywhere — reversing ahead of ratification is legal and value-inert
   (scratch-LocalMix3UnwindRevPending.cfg). *)
ProbeNoReverseOnPendingL ==
    ~(\E e \in TallyEdges :
        recov[e] /\ edge[e] = "pending" /\ ProducedEquivs = {})

(* A late commit lands an orig on an already-triggered-and-reversed tally
   with no proof anywhere — RelAfterCommit never reads recov; BalA still
   reads none (ContributionA's ~recov conjunct)
   (scratch-LocalMix3UnwindCommitOnRev.cfg). *)
ProbeNoCommitOnReversedL ==
    ~(\E e \in TallyEdges :
        recov[e] /\ HasOrigL(e) /\ ProducedEquivs = {})

--------------------------------------------------------------------------------
(* 13.651 human-stall study statements — DEFINITIONS ONLY: no action or       *)
(* constant below, so no pre-existing config's state space moves              *)
(* (byte-identity comparator: the complete LocalDirectOff and                 *)
(* scratch-LocalMix3NoRelFinal re-runs, which now also check StallInertL).    *)
(* Checked by the *HumanStall*/*Stall* study configs; no earlier cfg names    *)
(* any of these.                                                              *)
--------------------------------------------------------------------------------

(* The off-mode pin, checked on the byte-identity regression legs: with
   HumanStall off the whole stall/override layer never moves. *)
StallInertL ==
    /\ \A e \in TallyEdges : stall[e] = {}
    /\ ovr = "none"
    /\ \A o \in OvrOutcomes : ovrby[o] = {}
    /\ \A n \in Nodes : ~oheld[n]
    /\ onet = {}

(* A stall half only ever comes from the tally's own partners (SignStall's
   n \in e, checked rather than assumed). *)
StallByPartnersL == \A e \in TallyEdges : stall[e] \subseteq e

(* The rank with the stall arm REMOVED — HalfStallInertL's comparator: what
   the tally's value would be if the stall said nothing.  Mirrors
   StallRankValueL minus the StalledL arm. *)
NoStallValueHSL(e) ==
    IF ~HumanStall THEN RuleEffectL(e) /\ ~recov[e]
    ELSE IF ovr = "commit" /\ (OverrideBeatsProof \/ ~recov[e]) THEN TRUE
    ELSE IF ovr = "void" /\ VoidOverrideMode = "direct" THEN FALSE
    ELSE IF recov[e] THEN FALSE
    ELSE RuleEffectL(e)

(* TWO-SIGNEDNESS: a half-stall suspends NOTHING — on a tally with one
   signature but not both, the value is exactly what it would be with no
   stall at all.  The routine-key adversary cannot complete a stall alone
   (KeySeparationL), so it cannot suspend anything either. *)
HalfStallInertL ==
    \A e \in TallyEdges :
        (stall[e] # {} /\ ~StalledL(e)) =>
            (PerEdgeValueL(e) <=> NoStallValueHSL(e))

(* THE SUSPENSION: a stalled tally moves NO value until an override or a
   self-heal commit — the stall suspends, it does not decide. *)
StalledMovesNoneL ==
    \A e \in TallyEdges :
        (StalledL(e) /\ ovr = "none" /\ ~(SelfHeal /\ edge[e] = "commit"))
            => ~PerEdgeValueL(e)

(* A decided override carries its quorum and drives the value: whenever ovr
   is decided, the recorded signer set really satisfies the armed class's
   quorum, and (for a commit override, or a direct void) every tally not
   shielded by a superior recov proof reads exactly the override's face. *)
(* NOTE: this states only "decided => quorum satisfied", not the converse
   ("quorum satisfied => decided").  ovr is decided only inside a signing
   step (SignOverride/ByzOverride).  At 3 parties the two never diverge —
   under "stalled-partners" a signer must already be a partner of a stalled
   tally, so the edge whose pair completes a quorum is itself already
   stalled and the 2nd signature decides it in that step (hand-argued,
   confirmed in review).  On routes >= 4 a "stalled-partners" quorum can
   instead become satisfied by a LATER stall completing around
   already-accumulated signatures, with no signing step left to decide ovr
   — then value does not follow the latent quorum.  Re-derive, and expect
   to decide ovr on stall completion (or restate this invariant), before
   trusting OverrideDecidesL on the LocalMix4+ carriers (runs ticket
   13.652). *)
OverrideDecidesL ==
    ovr # "none" =>
        /\ OvrQuorumOnL(ovr, ovrby[ovr])
        /\ (ovr = "commit" \/ VoidOverrideMode = "direct") =>
               \A e \in TallyEdges :
                   (OverrideBeatsProof \/ ~recov[e]) =>
                       (PerEdgeValueL(e) <=> (ovr = "commit"))

(* KEY SEPARATION, checked rather than assumed: no routine-key adversary
   ever shows up on an override face or inside a stall half (override faces
   come only from honest high keys or stolen ones; stall halves only from
   honest partners). *)
KeySeparationL ==
    /\ \A o \in OvrOutcomes : ovrby[o] \subseteq (Honest \cup HighCompromised)
    /\ \A e \in TallyEdges : stall[e] \subseteq (e \cap Honest)

(* The human-stall rest conditioner (AllDealtL's stall-world form): every
   tally is ratified or stalled — the deadline duty was answered everywhere
   (by the record or by the alarm). *)
AllDealtHSL == \A e \in TallyEdges : edge[e] = "commit" \/ StalledL(e)

(* THE STALL-WORLD CONTAINMENT (the CarriedContainmentA shape re-conditioned
   for the stall): at the stall rest — everything dealt with, and the lift
   DECIDED (an override landed, a direct void zeroed it, a wave void fully
   ran, or no override exists and every stalled tally self-healed) — no
   live honest non-payee is short.  13.652 amendment: the EQUIVOCATION
   recovery wave, if begun, must have finished (ProducedEquivs/
   ReversibleEdges — RecoveredEvenA's mid-wave exclusion verbatim);
   CarriedContainmentA conditions on RecovQuietA for the same reason, but
   plain RecovQuietA would contradict the wave-void arm, where recov IS the
   resolution.  On the -model carriers recov never moved (RecovInertL
   green), so this conjunct is vacuously TRUE there — no -model verdict
   changes. *)
(* NOTE (13.652 review): this exclusion (verbatim from RecoveredEvenA) also
   makes the law vacuous in a STUCK wave — equivs produced but a holder
   crashed before attaching recov on every ReversibleEdge, so the antecedent
   never recloses.  A crashed holder is itself unprotected regardless
   (n \notin down), and the 7-min byz-payee cut + depth-60 sim found no
   live-honest-short stuck-wave rest; if a carrier ever makes one reachable,
   this law will not catch it — add a stuck-wave containment law then. *)
NoHonestShortStallRestA ==
    (/\ AllDealtHSL
     /\ ProducedEquivs # {} => \A e \in ReversibleEdges : recov[e]
     /\ \/ ovr = "commit"
        \/ ovr = "void" /\ VoidOverrideMode = "direct"
        \/ ovr = "void" /\ VoidOverrideMode = "wave"
              /\ \A e \in TallyEdges : recov[e]
        \/ ovr = "none" /\ \A e \in TallyEdges :
              StalledL(e) => (SelfHeal /\ edge[e] # "pending"))
        => \A n \in Honest : (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* THE STALL-MODE CONVERGENCE LAW (ConvergesMixL's successor on human-stall
   carriers — ConvergesMixL itself is deliberately FALSE there: the stall
   rank masks a committed edge's value, which is the point): per-edge value
   is a function of (ovr, recov, stall, edge, release) ALONE — all
   append-only/monotone facts, so reconnecting parties compute the same
   nets whatever order the evidence landed in. *)
ConvergesHSL ==
    \A e \in TallyEdges :
        PerEdgeValueL(e) <=>
            (IF ovr = "commit" /\ (OverrideBeatsProof \/ ~recov[e]) THEN TRUE
             ELSE IF ovr = "void" /\ VoidOverrideMode = "direct" THEN FALSE
             ELSE IF recov[e] THEN FALSE
             ELSE IF StalledL(e) THEN SelfHeal /\ edge[e] = "commit"
             ELSE edge[e] = "commit" /\ ~HasReleaseL(e))

(* ----- 13.651 witness probes (deliberately FALSE on their scratch cfgs;
   complete searches at the LocalMix3 size, so each violation is a
   reachability proof). ----- *)

(* A two-signed stall really forms. *)
ProbeNoStallL == ~(\E e \in TallyEdges : StalledL(e))

(* A stalled tally really self-heals COMMITTED (the late proof settles it,
   no person involved). *)
ProbeNoSelfHealCommitL ==
    ~(/\ SelfHeal
      /\ ovr = "none"
      /\ \E e \in TallyEdges : StalledL(e) /\ edge[e] = "commit")

(* ...and really self-heals VOID (the payee's NC settles it). *)
ProbeNoSelfHealVoidL ==
    ~(/\ SelfHeal
      /\ ovr = "none"
      /\ \E e \in TallyEdges : StalledL(e) /\ edge[e] = "void")

(* A commit override really decides. *)
ProbeNoOverrideCommitL == ~(ovr = "commit")

(* A void override really decides. *)
ProbeNoOverrideVoidL == ~(ovr = "void")

(* The self-heal vs override COEXISTENCE: an override is decided while some
   stalled tally has already settled itself — the sign is untimed, so the
   after-heal order is reachable; the rank (override on top) resolves it. *)
ProbeNoOverrideAfterHealL ==
    ~(/\ SelfHeal
      /\ ovr # "none"
      /\ \E e \in TallyEdges : StalledL(e) /\ edge[e] # "pending")

(* THE DARK PARTNER BLOCKS THE STALL — the central cost vs the one-signed
   release: a half-stall sits on a pending tally whose other partner is
   down, so the tally can neither release (no such action exists under the
   stall) nor stall — stuck until the partner returns or the lift decides
   elsewhere.  Run with Crashed <- CrashedRelayValue. *)
ProbeNoDarkHalfStallL ==
    ~(\E e \in TallyEdges :
        /\ stall[e] # {}
        /\ ~StalledL(e)
        /\ \E n \in e : n \in down
        /\ edge[e] = "pending")

(* The WAVE variant really fires: a void override zeroes through recov with
   no equivocation proof anywhere (VoidOverrideMode <- "wave"). *)
ProbeNoOverrideWaveL ==
    ~(/\ ovr = "void"
      /\ ProducedEquivs = {}
      /\ \E e \in TallyEdges : recov[e])

--------------------------------------------------------------------------------
(* 13.67 formal-seal study statements — DEFINITIONS ONLY: no action or        *)
(* constant below, so no pre-existing config's state space moves              *)
(* (byte-identity comparator: the complete LocalDirectOff and                 *)
(* scratch-LocalMix3NoRelFinal re-runs, which now also check SealInertL).     *)
(* Checked by the *Seal* study configs; no earlier cfg names any of these.    *)
--------------------------------------------------------------------------------

(* The off-mode pin, checked on the byte-identity regression legs: with
   FormalSeal off the whole seal layer never moves. *)
SealInertL ==
    /\ seal = {}
    /\ \A n \in Nodes : sheld[n] = {}
    /\ snet = {}

(* A seal half only ever comes from a participant (SignSeal/ByzSealProven's
   n \in Participants, checked rather than assumed — the StallByPartnersL
   precedent). *)
SealByParticipantsL == seal \subseteq Participants

(* Every HONEST sealer holds a real commit proof — sound because held is
   append-only and Classify is monotone-to-commit under commitwins.  The
   \cap Honest carve-out is forward-compatibility with the runs ticket's
   UNGROUNDED byzantine seal (here ByzSealProven is proof-guarded, so the
   unrestricted form over all of seal also holds today). *)
SealGroundedL == \A n \in (seal \cap Honest) : Classify(held[n]) = "commit"

(* SHIP SAFETY: once the payee HOLDS the complete seal, its receive is
   never reversed.  EXPECTED HOLDS at 3 parties on the HONEST carrier only
   — on the byzantine-payee carrier it is reachable-violated by the
   payee's OWN fraud (it seals via ByzSealProven, double-votes, and the
   wave reverses its own receive: self-harm, attributable — that IS the
   exclusivity finding, SealProofExclusiveL).  Do not put it in a byz cfg. *)
ShipSafeSealL == SeenCompleteSealL(Payee) => ~recov[PayeeEdgeL]

(* EXCLUSIVITY: a sealed lift coexists with a reversal only alongside a
   self-proving double-signer (the sole-voter payee equivocating: its C
   face let it seal proof-backed, its NC face licensed the reverse).  It
   is the ATTRIBUTABILITY, not an absence, that this claim asserts. *)
SealProofExclusiveL ==
    (SealedL /\ \E e \in TallyEdges : recov[e]) => ProducedEquivs # {}

(* VALUE WHILE UNSEALED — the committed, not-yet-sealed rest law: at base
   (i)'s rest (all committed; no release exists) no live honest non-payee
   is short.  The recovery carve-out is NoHonestShortStallRestA's wave-done
   exclusion verbatim (vacuously TRUE on the honest carrier, where recov
   never moves). *)
NoHonestShortSealRestA ==
    (/\ AllDealtL
     /\ ProducedEquivs # {} => \A e \in ReversibleEdges : recov[e])
        => \A n \in Honest : (n \notin down /\ n # Payee) => BalA(n) >= Intended(n)

(* THE SEAL-MODE CONVERGENCE LAW: per-edge value is a function of (edge
   status, release presence, reassert presence, reverse presence, the
   complete seal) ALONE — all append-only/monotone facts.  Under the
   default fork it coincides with ConvergesMixL (which may therefore ALSO
   be checked on default-fork seal carriers); under seal-wins check only
   this (ConvergesMixL masks the shielded value — the 13.651 caveat,
   verbatim). *)
ConvergesSealL ==
    \A e \in TallyEdges :
        PerEdgeValueL(e) <=>
            (/\ edge[e] = "commit" /\ (~HasReleaseL(e) \/ HasReassertL(e))
             /\ ((SealedL /\ SealBeatsProof) \/ ~recov[e]))

(* ----- 13.67 witness probes (deliberately FALSE on their scratch cfgs;
   complete searches at the LocalMix3 size, so each violation is a
   reachability proof). ----- *)

(* A seal really forms. *)
ProbeNoSealFormsL == seal = {}

(* A complete seal really forms. *)
ProbeNoCompleteSealL == ~SealedL

(* The payee really HOLDS the complete seal — the ship state is reachable. *)
ProbeNoShipL == ~SeenCompleteSealL(Payee)

(* THE LIVENESS SEED: an absent participant blocks the complete seal at
   the committed-but-unsealed rest — value committed, nothing final,
   nobody short, credit reserved.  Run with Crashed <- CrashedRelayValue
   ({B}; reachable — only C votes, and A can finalize {A,B} after B
   crashes).  The lasso the runs ticket closes with a liveness spec. *)
ProbeNoSealBlockedByDarkL ==
    ~(/\ \E n \in Participants : n \in down
      /\ ~SealedL
      /\ \A e \in TallyEdges : edge[e] = "commit")

(* The fork, seal-wins face: a sealed tally carrying a recov reads
   COMMITTED value (the seal shields).  Byzantine-payee carrier,
   SealBeatsProof <- TRUE. *)
ProbeNoSealWinsL ==
    ~(SealedL /\ \E e \in TallyEdges : recov[e] /\ PerEdgeValueL(e))

(* The fork, proof-wins face: the same clash and the PROOF wins (value
   none on the reversed tally).  Byzantine-payee carrier, default fork. *)
ProbeNoProofWinsSealL ==
    ~(SealedL /\ \E e \in TallyEdges : recov[e] /\ ~PerEdgeValueL(e))

--------------------------------------------------------------------------------
(* 13.68 escalation-ladder study statements — DEFINITIONS ONLY (no action or  *)
(* constant below; the byte-identity comparator re-runs are the check).       *)
(* Named only by the 13.68 *Ladder* study cfgs; no earlier cfg names any of   *)
(* these.                                                                      *)

(* The off-mode pin, checked on the byte-identity regression legs: with
   Ladder off the whole repair/vote-void/bilateral-void layer never moves. *)
LadderInertL ==
    /\ repair = {}
    /\ vvoid = {}
    /\ ~lvoid
    /\ \A n \in Nodes : ~lvheld[n]
    /\ lvnet = {}
    /\ \A e \in TallyEdges : bvoid[e] = {}

(* THE EXCLUSIVITY BOUND (the headline safety property): a seal needs ALL
   N participants, a majority void needs VoidNeedL of them, so a lift both
   sealed AND majority-voided carries >= VoidNeedL participants whose seal
   ("I hold the full commit proof") and void vote BOTH exist — more than
   half the lift self-proving equivocation (SealProofExclusiveL's ONE
   double-signer scaled to VoidNeedL).  CHECKED, not assumed; on the
   honest carrier the antecedent is UNREACHABLE (the one-signature
   discipline — like SealProofExclusiveL on the honest seal carrier), so
   the non-vacuity witness is the colluding stolen-key carrier
   (scratch-...LadderSealVoidCoexist). *)
SealVoidExclusiveL ==
    (SealedL /\ lvoid) =>
        Cardinality(seal \cap vvoid \cap Participants) >= VoidNeedL

(* Rung 3 vs the seal, same shape: a bilateral void on a sealed lift needs
   BOTH of that tally's partners as seal-and-void double-signers. *)
BilatSealExclusiveL ==
    \A e \in TallyEdges :
        (SealedL /\ BilatVoidedL(e)) => e \subseteq (seal \cap bvoid[e])

(* The ladder rank with the bilateral branch REMOVED — HalfBilatVoidInertL's
   comparator (the NoStallValueHSL shape): what the tally's value would be
   if the bilateral void said nothing. *)
NoBilatValueLadderL(e) ==
    IF recov[e] /\ ~(SealedL /\ SealBeatsProof) THEN FALSE
    ELSE IF SealedL THEN RuleEffectL(e)
    ELSE IF lvoid THEN FALSE
    ELSE RuleEffectL(e)

(* TWO-SIGNEDNESS: a HALF bilateral void suspends NOTHING — on a tally
   with one half but not both, the value is exactly what it would be with
   no bilateral void at all.  A dark partner therefore blocks rung 3 (the
   needs-off-protocol residue — rung 4, the tally contract, deliberately
   unmodelled). *)
HalfBilatVoidInertL ==
    \A e \in TallyEdges :
        (bvoid[e] # {} /\ ~BilatVoidedL(e)) =>
            (PerEdgeValueL(e) <=> NoBilatValueLadderL(e))

(* n CONSENTED to a void rung: its HIGH key is on the vote-void face or on
   some bilateral half.  The rest law below carves these out — THE
   SECESSION BOUNDARY FALLS ON A CONSENTER: whoever ends short at a ladder
   rest signed the void that made it so (measured by
   ProbeNoBilatVoidShortL). *)
LadderConsentedL(n) == n \in vvoid \/ \E e \in TallyEdges : n \in bvoid[e]

(* The ladder rest conditioner: every tally is ratified or killed — by the
   record (commit), by its partners (bilateral void), or by the lift-level
   majority void. *)
AllDealtLadderL ==
    \A e \in TallyEdges : edge[e] = "commit" \/ BilatVoidedL(e) \/ lvoid

(* THE LADDER REST LAW (NoHonestShortSealRestA's successor on ladder
   carriers — the plain seal form is deliberately EXCLUDED there: a
   bilateral void of one tally beside a committed neighbour leaves the
   honest signer of that void at -1 while AllDealtL holds, which is the
   secession boundary working as designed, not a loss imposed on a
   bystander).  At the ladder rest no live honest non-payee who signed NO
   void fact is short.  The recovery carve-out is the wave-done exclusion
   verbatim (vacuous on carriers where recov never moves). *)
NoHonestShortLadderRestA ==
    (/\ AllDealtLadderL
     /\ ProducedEquivs # {} => \A e \in ReversibleEdges : recov[e])
        => \A n \in Honest :
             (n \notin down /\ n # Payee /\ ~LadderConsentedL(n)) =>
                 BalA(n) >= Intended(n)

(* THE LADDER CONVERGENCE LAW (ConvergesSealL's successor on ladder
   carriers — ConvergesMixL and ConvergesSealL are both deliberately FALSE
   there: a decided void masks a committed edge's value, which is the
   point — the 13.651 caveat pattern): per-edge value is a function of
   (edge status, release/reassert presence, reverse presence, the complete
   seal, the decided void, both bilateral halves) ALONE — all
   append-only/monotone facts, so reconnecting parties compute the same
   nets whatever order the evidence landed in. *)
ConvergesLadderL ==
    \A e \in TallyEdges :
        PerEdgeValueL(e) <=>
            (/\ edge[e] = "commit" /\ (~HasReleaseL(e) \/ HasReassertL(e))
             /\ ((SealedL /\ SealBeatsProof) \/ ~recov[e])
             /\ (SealedL \/ (~lvoid /\ ~BilatVoidedL(e))))

(* CATCH-UP, the adversarial leg: no late unsealed commit proof overturns
   a decided majority void — a reconnecting party holding one finds
   majority-void › unsealed-commit, so the void stands on EVERY tally.
   The only road over a decided void is COMPLETING the seal, which needs
   the void-voters to double-sign (the exclusivity bound again —
   self-proving). *)
CatchUpL ==
    (lvoid /\ ~SealedL) => \A e \in TallyEdges : ~PerEdgeValueL(e)

(* KEY SEPARATION, checked rather than assumed (the KeySeparationL shape):
   no routine-key adversary ever shows up on a ladder fact — repair and
   vote-void faces come only from honest HIGH keys or stolen ones, and a
   bilateral half additionally only from the tally's own partners (or a
   stolen key). *)
LadderKeySeparationL ==
    /\ repair \subseteq (Honest \cup HighCompromised)
    /\ vvoid \subseteq (Honest \cup HighCompromised)
    /\ \A e \in TallyEdges :
           bvoid[e] \subseteq ((e \cap Honest) \cup HighCompromised)

(* DECIDED-ONCE SOUNDNESS, both directions.  The decision carries its
   quorum... *)
VoidDecidedSoundL == lvoid => VoidQuorumL(vvoid)

(* ...and no quorum ever sits LATENT (the 13.651 latent-quorum hole closed
   by construction: EVERY vvoid writer re-checks the quorum in its own
   step, so at ANY route size the completing signature decides in that
   step — contrast OverrideDecidesL's >= 4-party caveat). *)
NoLatentVoidQuorumL == VoidQuorumL(vvoid) => lvoid

(* THE STOLEN-KEY HEADLINE (the 13.651 any-one fix, measured): a decided
   majority void was completed by at least one UNCOMPROMISED participant
   key — one stolen key decides nothing alone (contrast
   scratch-LocalMix3StallAnyOneStolen, where one stolen key decided the
   whole lift).  Checked on the HighCompromised = {C} carrier. *)
VoidNeedsSoundKeyL ==
    lvoid => ((vvoid \cap Participants) \ HighCompromised) # {}

(* ...and a completed bilateral void needs at least one uncompromised
   half: one stolen key cannot kill even a single tally alone. *)
BilatNeedsSoundKeyL ==
    \A e \in TallyEdges :
        BilatVoidedL(e) => (bvoid[e] \ HighCompromised) # {}

(* ----- 13.68 witness probes (deliberately FALSE on their scratch cfgs;
   each violation is a reachability proof — exact BFS where feasible). ----- *)

(* A repair roll call really convenes (one signer, no partner). *)
ProbeNoRepairL == repair = {}

(* RUNG 2's COMMIT ARM: a roll call convened and the seal then COMPLETED —
   "humans route the original proof to a starved participant" is witnessed
   as repair-then-sealed; gossip (Push/Deliver + the seal layer) is
   already free, so NO new action exists for it (rung 1 is the seal
   completing, period). *)
ProbeNoRepairSealL == ~(repair # {} /\ SealedL)

(* RUNG 2's VOID ARM: VoidNeedL HIGH-key votes really DECIDE. *)
ProbeNoMajorityVoidL == ~lvoid

(* RUNG 3: a bilateral void really completes (both partners signed). *)
ProbeNoBilateralVoidL == ~(\E e \in TallyEdges : BilatVoidedL(e))

(* The exclusivity antecedent is REACHABLE (so SealVoidExclusiveL is
   non-vacuous): sealed-and-majority-voided coexist — needs VoidNeedL
   double-signers (byz seal via ByzSealProven, stolen-key votes via
   ByzVoidVote). *)
ProbeNoSealVoidCoexistL == ~(SealedL /\ lvoid)

(* THE SECESSION BOUNDARY MEASURED: a completed bilateral void leaves an
   honest partner short — and that partner is a SIGNER of the void
   (expected violated; the short party consented — the boundary falls on a
   consenter, never a bystander: NoHonestShortLadderRestA's carve-out is
   exactly this witness). *)
ProbeNoBilatVoidShortL ==
    ~(\E e \in TallyEdges :
        BilatVoidedL(e) /\ \E n \in (e \cap Honest) : BalA(n) < Intended(n))

(* THE REFUSAL LOCK IS GONE (the direct answer to ProbeNoRefusalLockL): a
   single participant convenes the roll call ALONE — no partner's
   cooperation — and the lift reaches a DECISION (here the majority void)
   with the byzantine refuser never cooperating. *)
ProbeNoSoloRepairDecideL == ~(repair # {} /\ lvoid)

(* ----- 13.675 seal RUNS statements — DEFINITIONS ONLY (no action or
   constant; the byte-identity comparator re-runs are the check).  Named
   only by the 13.675 *Seal* study cfgs. ----- *)

(* BASE (ii) — the release armed beside the seal: can a complete seal
   coexist with a released (stranded) tally on its route?  SignSeal's
   guard is "holds the full commit proof" ONLY (the documented decision at
   the action — it does NOT exclude a node that released earlier), so a
   receiver that released at its deadline can later receive the proof and
   still seal.  EXPECTED therefore VIOLATED on the base-(ii) witness cfg
   (the violation is the measurement): the ship gate alone does not
   exclude stranded value below it.  Checked as a HOLDS invariant nowhere
   — base (i) carriers have no release to exclude. *)
SealExcludesReleaseL == SealedL => \A e \in TallyEdges : ~HasReleaseL(e)

(* THE SEAL vs THE CONFIRMATION as ship signals (the 13.64 HEADLINE-2
   contrast): a state where the payee HOLDS the payer's confirmation — it
   would ship under the L2b gate — while a release sits on the route (the
   exact seed of the 13.64 unwind wave; the wave itself is excluded beside
   the seal by ASSUME) and the payee does NOT hold the complete seal: the
   seal gate withholds the ship exactly where the confirmation fired.
   Deliberately FALSE on its witness cfg (base (ii) + L2b, 4 parties). *)
ProbeNoSealConfGapL ==
    ~(/\ SeenConfL(Payee)
      /\ ~SeenCompleteSealL(Payee)
      /\ \E e \in TallyEdges : HasReleaseL(e))

--------------------------------------------------------------------------------
(* 13.681 escalation-ladder RUNS statements — DEFINITIONS ONLY (no action or  *)
(* constant; the byte-identity comparator re-runs are the check).  Named only *)
(* by the 13.681 *Ladder* runs cfgs; no earlier cfg names any of these.       *)

(* RUNG 2 SURVIVES A DARK PARTY (the fixed count's tolerance, witnessed): a
   majority void DECIDES while a participant is down — the quorum needs any
   VoidNeedL participants, no specific one (contrast the seal's all-N).
   Deliberately FALSE on its witness cfg (one crashed participant). *)
ProbeNoVoidPastDarkL == ~(lvoid /\ down # {})

(* RUNG 2's DEATH SHAPE (what the fixed count costs when many are dark):
   the lift is stuck (unsealed), the roll call has convened, and the set of
   parties that could ever complete the void quorum — the live participants
   plus the participant votes already cast — is BELOW VoidNeedL.  From this
   state no continuation decides a void: SignVoteVoid requires n \notin
   down and down is monotone (crash is permanent); ByzVoidVote requires a
   stolen HIGH key (none on the witness cfg).  Nor can the seal complete
   (SignSeal requires n \notin down for the dark parties).  Rung 2 is DEAD
   at dark-count > N - VoidNeedL; the residue is rung 3 among live
   partners, else rung 4.  Deliberately FALSE on its witness cfg (two
   crashed participants at N = 4, VoidNeedL = 3) — the violation is the
   reachability proof; the forever is the action-set argument above. *)
ProbeNoRung2DeadL ==
    ~(/\ ~lvoid /\ ~SealedL /\ repair # {}
      /\ Cardinality((Participants \ down) \cup (vvoid \cap Participants))
             < VoidNeedL)

(* RUNG 3's DEATH SHAPE (a dark partner blocks the bilateral void): one
   partner's half is signed, the other partner is down without having
   signed — the half frees nothing (HalfBilatVoidInertL) and the completing
   half can never come (SignBilateralVoid requires n \notin down; down is
   monotone; ByzBilatVoid needs a stolen key).  The residue is rung 4, the
   tally contract.  Deliberately FALSE on its witness cfg. *)
ProbeNoRung3DarkPartnerL ==
    ~(\E e \in TallyEdges :
        /\ ~BilatVoidedL(e)
        /\ \E n \in e : n \in bvoid[e]
        /\ \E m \in e : m \in down /\ m \notin bvoid[e])

(* CATCH-UP WITNESSED (CatchUpL is the law; this is the state): a party
   that did NOT vote holds the DELIVERED decided void beside its own
   record-committed, still-unsealed tally — it recomputes that tally to
   none (majority-void › unsealed-commit) and overturns nothing.
   Deliberately FALSE on its witness cfg. *)
ProbeNoCatchUpL ==
    ~(/\ lvoid /\ ~SealedL
      /\ \E n \in Nodes :
           /\ lvheld[n] /\ n \notin vvoid
           /\ \E e \in TallyEdges :
                n \in e /\ edge[e] = "commit" /\ ~PerEdgeValueL(e))

--------------------------------------------------------------------------------
(* 13.682 escalation-ladder ATTACK statements — DEFINITIONS ONLY (no action or *)
(* constant; the byte-identity comparator re-runs are the check).  Named only  *)
(* by the 13.682 *Ladder* attack cfgs; no earlier cfg names any of these.      *)

(* THE STOLEN KEY NEVER DECIDES ALONE (the 13.651 any-one cap, stated
   directly): a decided majority void whose PARTICIPANT votes are all
   stolen keys is unreachable whenever VoidNeedL exceeds the stolen
   participant count — with one stolen key and VoidNeedL > 1 this is
   exactly "one stolen key casts ONE vote and decides nothing alone".
   EXPECTED GREEN (holds) — checked as an invariant on the stolen-key
   carriers, NOT a deliberately-violated witness, despite the Probe name
   (kept for the contrast with scratch-LocalMix3StallAnyOneStolen, where
   the same question VIOLATED under 13.651's "any-one": one key WAS the
   lift).  Strictly implied by VoidNeedsSoundKeyL; stated separately so
   the any-one answer is one named line. *)
ProbeNoStolenKeyAloneL ==
    ~(lvoid /\ (vvoid \cap Participants) \subseteq HighCompromised)

================================================================================
