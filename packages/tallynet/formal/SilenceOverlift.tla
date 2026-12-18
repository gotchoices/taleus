---------------------------- MODULE SilenceOverlift -----------------------------
(***************************************************************************)
(* The silence rule's ABUSE/LIMITS study (13.48953, plan 13.4895): the     *)
(* withhold-then-reveal OVERLIFT, the per-party cap that stops it, and the *)
(* re-assertion cut-off.  Built on Silence.tla's rule unchanged; this is   *)
(* the module that finally models the H1 CAPACITY layer the value-layer    *)
(* siblings deliberately left unrepresented (Silence.tla's NOTE at         *)
(* AttachTimeout points here).                                             *)
(*                                                                         *)
(* THE ATTACK (H1, C4, C9).  A silent payee — or any colluding neighbour — *)
(* HANGS a lift by withholding the commit set past the payer side's        *)
(* deadline.  The payer-side giver times out and reverses (the H1          *)
(* unreserve: its reserved capacity toward that partner is freed), then    *)
(* REUSES the freed room on another lift, which commits.  Now the withheld *)
(* commit set is revealed: the hung lift RE-ASSERTS — correctly, per the   *)
(* rule (commit outranks timeout, no cut-off) — and the re-taken value     *)
(* stacks ON TOP of the reused capacity.  Two valid commitments coexist    *)
(* where one Bound's worth of room was promised: the honest giver is       *)
(* FORCED PAST its per-partner credit limit.  Nothing is stolen at the     *)
(* value layer (every re-assertion is backed by a real commit set — the    *)
(* ConvergesS regression below stays green); the damage is the overlift    *)
(* itself, a capacity fact.  The withholder needs NO byzantine action:     *)
(* "withhold" is any schedule in which the payee's vote/Push lands after   *)
(* Expire (Vote is deliberately not clock-guarded), and "reveal" is that   *)
(* delayed Push finally firing — the same silence-as-schedule stance as    *)
(* Silence.tla's header.  Every node here is Honest.                       *)
(*                                                                         *)
(* THE CAPACITY LAYER.  Reservation is DERIVED, not a new variable: a      *)
(* tally edge e exposes its giver by one unit toward Receiver(e) iff the   *)
(* lift's chit on e is live — pending (giver promised, not reversed, not   *)
(* voided) or ratified (orig/reassert; committed debt occupies the credit  *)
(* it consumed).  A timeout reversal releases the unit; a re-assertion     *)
(* re-takes it; a void releases it (provisionally — see the NOTE at        *)
(* Exposure1O).  Bound is the per-partner credit limit, set 1 in every     *)
(* config.  The SECOND lift — the one that reuses the freed room — is the  *)
(* ONE new variable, lift2 : [TallyEdges -> {"none","pending","commit"}],  *)
(* deliberately ABSTRACT: its own route, voters and consensus are elided   *)
(* (Promise2 reserves, Commit2 ratifies).  That is the adversary-best      *)
(* case for stacking exposure — a worst-case witness generator, not a      *)
(* second protocol instance — and it is what keeps the state space         *)
(* checkable (the ticket's "two-lift witness" option, chosen over a        *)
(* per-party counter variable because the counter is derivable and the     *)
(* second lift is not).  lift2 never reverses: a second lift that also     *)
(* hangs only re-runs the same analysis one level up.                      *)
(*                                                                         *)
(* HONEST CAPACITY DISCIPLINE.  The base Promise has no capacity guard     *)
(* (the value-layer modules never needed one), so without more an honest   *)
(* giver could simply over-promise and "witness" an overlift by its own    *)
(* misbehaviour.  Here both promise actions are guarded by the live        *)
(* exposure at promise time (PromiseO: the other lift's exposure < Bound;  *)
(* Promise2: this lift's exposure < Bound) — an honest party NEVER signs   *)
(* past its limit against what it can see.  The overlift therefore         *)
(* arises ONLY via the reveal: OverliftShapeO (checked) pins that every    *)
(* over-Bound state carries a re-assertion AND a reused slot.             *)
(*                                                                         *)
(* AttachTimeoutO is AttachTimeout narrowed to the capacity-sound licence  *)
(* the base module's NOTE demands: only a PENDING tally the giver actually *)
(* PROMISED on holds a reservation to free, so the reverse chit may only   *)
(* land there (the base action fires on never-promised and voided tallies  *)
(* too, harmlessly — value-inert — but "freeing" room that was never       *)
(* reserved would corrupt the capacity accounting here).                   *)
(*                                                                         *)
(* THE PER-PARTY CAP (the ticket's proposed limit).  Cap bounds the        *)
(* timed-out-but-still-returnable chits (reversed, not ratified —          *)
(* ReturnableO) a party tolerates toward one partner while still           *)
(* extending NEW credit there: Promise2 requires ReturnableO(e) < Cap.     *)
(* Cap = 1 (refuse new credit while any returnable is outstanding) stops   *)
(* the overlift cold — NoOverliftO holds, CapNoCoexistO pins that a        *)
(* reused slot and a returnable chit never coexist on one tally — but the  *)
(* freed capacity is then UNUSABLE exactly while the reversal is           *)
(* outstanding: the party is back to holding a stuck chit, i.e. the        *)
(* original stall the rule was built to escape.  The cap TRADES OVERLIFT   *)
(* RISK FOR STALL RISK; there is no free lunch (the rule's cost, not a     *)
(* defect).  In general the worst overlift excess is (returnables that     *)
(* return) — unbounded in the number of lifts the withholder can hang      *)
(* without a cap, at most Cap - 1 with one (new credit is only extended    *)
(* while returnables < Cap).  This module carries ONE hangable lift, so    *)
(* the in-model worst case is excess 1 (witnessed) and Cap = 1 is the      *)
(* binding cap; the general bound is argument, not run.                    *)
(*                                                                         *)
(* THE CUT-OFF (C9/C11/C13).  The rule's precise reading says a            *)
(* re-assertion backed by a valid commit set CANNOT be refused and HAS NO  *)
(* CUT-OFF DATE.  ReassertCutoff tests the alternative: past the cut-off   *)
(* tick, a reversed tally refuses to ratify (CommittableO guards the       *)
(* commit writes in FinalizeO/RefinalizeO; void writes are untouched).     *)
(* Disarmed by setting ReassertCutoff > TimeLimit (now never reaches it).  *)
(* Armed, it reintroduces the deadline race the commit-wins line was       *)
(* built to avoid: the commit set re-asserts at one tally just before the  *)
(* cut-off and is refused at the NEXT tally just after it — the party      *)
(* between is re-asserted AGAINST on its give (it paid) but cannot pass    *)
(* the re-assertion on (its receive stays refused), and the refusal is     *)
(* PERMANENT (now is monotone — CutoffRefusedStaysO), so that party is     *)
(* short FOR GOOD while holding the full commit proof — the C8/C13 split   *)
(* shape, witnessed by ProbeNoCutoffShort's violation.                     *)
(*                                                                         *)
(* DISCIPLINE.  No ExploreFrontier (re-assertion and the capacity actions  *)
(* stay live after decisions lock — the commit-wins hazard, again).  The   *)
(* add-a-variable trap: every inherited action is wrapped UNCHANGED        *)
(* lift2; scratch-SilenceOverliftPinned.cfg is the regression              *)
(* (AllowLift2 = FALSE, ProbeNoLift2 must HOLD).  Configs (all linear      *)
(* <<A,B,C,D>>, payee-decides, commit-wins, Expire 1):                     *)
(*   SilenceOverlift.cfg         — Bound 1, Cap 2 (never binds: one        *)
(*                                 hangable lift), no cut-off: the green   *)
(*                                 holding set + OverliftShapeO.           *)
(*   scratch-SilenceOverliftWitness.cfg — NoOverliftO deliberately FALSE:  *)
(*                                 the withhold-then-reveal witness.       *)
(*   SilenceOverliftCap.cfg      — Cap 1: NoOverliftO + CapNoCoexistO      *)
(*                                 HOLD (the cap works, at the stall       *)
(*                                 price); scratch-SilenceOverliftCapLift2 *)
(*                                 is its non-vacuity (lift2 still         *)
(*                                 reachable under the cap).               *)
(*   SilenceOverliftCutoff.cfg   — cut-off armed (2 < TimeLimit 3), lift2  *)
(*                                 off: green set + CutoffRefusedStaysO;   *)
(*                                 scratch-SilenceOverliftCutoffStraddle   *)
(*                                 is the straddle witness.                *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, B, C, D

CONSTANTS
    Bound,          \* per-partner credit limit, in lift units (1 here)
    Cap,            \* max still-returnable reversed chits tolerated toward a
                    \* partner while extending NEW credit there; Promise2
                    \* requires ReturnableO(e) < Cap
    AllowLift2,     \* TRUE enables the abstract second lift (Promise2/Commit2)
    ReassertCutoff  \* the re-assertion deadline tick; > TimeLimit = disarmed
                    \* (the rule's own reading: no cut-off exists)

ASSUME Bound \in Nat \ {0}
ASSUME Cap \in Nat
ASSUME AllowLift2 \in BOOLEAN
ASSUME ReassertCutoff \in Nat

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
ExpireValue    == 1                \* Expire < TimeLimit: timeout window reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

VARIABLE
    lift2   \* [TallyEdges -> {"none","pending","commit"}]: the abstract
            \* second lift's per-tally chit — the capacity reuser.  Its own
            \* route/consensus are elided (see the header); monotone
            \* none -> pending -> commit (Lift2MonotoneO).

varsO == <<held, decision, net, now, down, edge, recov, ledger, lift2>>

Lift2States == {"none", "pending", "commit"}

--------------------------------------------------------------------------------
(* The derived capacity layer (H1 made concrete).                            *)
--------------------------------------------------------------------------------

PromisedGiverO(e) == Sig(Giver(e), "P") \in held[Giver(e)]

(* The primary lift's exposure on e against its giver: 1 while the chit is
   live — ratified (orig/reassert: committed debt occupies the credit it
   consumed) or pending (promised, not reversed, not voided) — else 0.  A
   reverse releases the unit (the H1 unreserve); a reassert re-takes it.
   NOTE: a VOID releases the unit although commit-wins void is provisional
   (Refinalize can flip it back, re-taking exposure with no reverse chit
   involved — a second reuse vector in principle).  Unreachable in these
   configs: the sole honest voter D signs one vote face ever, so held never
   classifies commit after a real void and Refinalize never fires.  A
   byzantine-voter or voidwins capacity study would have to decide whether
   releasing on provisional void is honest at all. *)
Exposure1O(e) ==
    IF RuleEffectS(e) THEN 1
    ELSE IF edge[e] = "void" THEN 0
    ELSE IF PromisedGiverO(e) /\ ~recov[e] THEN 1
    ELSE 0

Exposure2O(e) == IF lift2[e] = "none" THEN 0 ELSE 1

(* Total exposure the giver of e carries toward Receiver(e).  The overlift
   is ReservedO(e) > Bound at an honest giver — reachable only via the
   reveal (OverliftShapeO). *)
ReservedO(e) == Exposure1O(e) + Exposure2O(e)

(* A timed-out chit that could still return: reversed, not (yet) ratified.
   What the per-party cap counts. *)
ReturnableO(e) == IF HasReverseS(e) /\ ~RuleEffectS(e) THEN 1 ELSE 0

--------------------------------------------------------------------------------
(* Actions: capacity-guarded promises, the capacity-sound timeout, the      *)
(* cut-off-guarded finalisations, the abstract second lift, and every other *)
(* inherited action pinned.                                                 *)
--------------------------------------------------------------------------------

(* The primary lift's promise, under honest capacity discipline: p signs
   only while the OTHER lift's exposure on its giving tally leaves room
   (an honest party never promises past Bound against what it can see;
   without this guard the overlift would be witnessable by plain honest
   over-promising, which is not the attack). *)
PromiseO(p) ==
    /\ PromiseS(p)
    /\ \A e \in TallyEdges : p = Giver(e) => Exposure2O(e) < Bound
    /\ UNCHANGED lift2

(* AttachTimeout narrowed to the capacity-sound licence (the Silence.tla
   NOTE at AttachTimeout, discharged here): only a PENDING tally the giver
   PROMISED on holds a reservation to free.  Same evidence ranking and wave
   order otherwise. *)
AttachTimeoutO(n) ==
    /\ RecoveryEnabled
    /\ n \in Honest
    /\ n \notin down
    /\ now >= Expire
    /\ \E e \in TallyEdges :
         /\ n \in e
         /\ n = Giver(e)
         /\ edge[e] = "pending"
         /\ PromisedGiverO(e)
         /\ ~HasReassertS(e)
         /\ ~recov[e]
         /\ WaveReached(e)
         /\ recov'  = [recov  EXCEPT ![e] = TRUE]
         /\ ledger' = [ledger EXCEPT ![e] =
                          Append(@, [kind |-> "reverse", by |-> n])]
    /\ UNCHANGED <<held, decision, net, now, down, edge>>
    /\ UNCHANGED lift2

(* The cut-off licence: a reversed tally may (re-)ratify only before the
   cut-off tick.  With ReassertCutoff > TimeLimit (the rule's own reading)
   this is always TRUE and FinalizeO/RefinalizeO behave exactly as
   FinalizeS/RefinalizeS. *)
CommittableO(e) == recov[e] => now < ReassertCutoff

(* Finalize re-derived (not wrapped) so the commit write is per-edge
   cut-off-guarded: a pending incident edge takes n's decision, EXCEPT that
   a reversed edge past the cut-off refuses a commit (void writes are
   untouched — the cut-off refuses re-assertions, not aborts).
   LedgerAfterCommit keys on the edge transition, so the refused edge gets
   no reassert entry either (LedgerCommitConsistentS carries over). *)
FinalizeO(n) ==
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "pending"
    /\ Classify(held[n]) \in {"commit", "void"}
    /\ decision' = [decision EXCEPT ![n] = Classify(held[n])]
    /\ edge' = [e \in TallyEdges |->
                   IF /\ n \in e
                      /\ edge[e] = "pending"
                      /\ (Classify(held[n]) = "void" \/ CommittableO(e))
                   THEN Classify(held[n]) ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>
    /\ UNCHANGED recov
    /\ ledger' = LedgerAfterCommit(n)
    /\ UNCHANGED lift2

RefinalizeO(n) ==
    /\ RefusalRule = "commitwins"
    /\ n \in Honest
    /\ n \notin down
    /\ decision[n] = "void"
    /\ Classify(held[n]) = "commit"
    /\ decision' = [decision EXCEPT ![n] = "commit"]
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] # "commit" /\ CommittableO(e)
                   THEN "commit" ELSE edge[e]]
    /\ UNCHANGED <<held, net, now, down>>
    /\ UNCHANGED recov
    /\ ledger' = LedgerAfterCommit(n)
    /\ UNCHANGED lift2

(* The capacity reuse: the giver of e extends new credit on the same tally.
   Honest discipline twice over — room left under Bound counting the
   primary lift's LIVE exposure (so this is only enabled on a reserved
   tally once the reversal freed it: the reuse), and the per-party cap on
   still-returnable reversed chits (the ticket's proposed limit; Cap set
   above the reachable returnable count = no cap). *)
Promise2(n) ==
    /\ AllowLift2
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges :
         /\ n = Giver(e)
         /\ lift2[e] = "none"
         /\ Exposure1O(e) < Bound
         /\ ReturnableO(e) < Cap
         /\ lift2' = [lift2 EXCEPT ![e] = "pending"]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, ledger>>

(* The second lift ratifies — its route and consensus abstracted away (the
   adversary-best case: a lift2 that voided would only SHRINK exposure). *)
Commit2 ==
    /\ AllowLift2
    /\ \E e \in TallyEdges :
         /\ lift2[e] = "pending"
         /\ lift2' = [lift2 EXCEPT ![e] = "commit"]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, ledger>>

(* Every other inherited action pins lift2 (the add-a-variable trap;
   scratch-SilenceOverliftPinned.cfg is the regression).  The S-suffix
   forms already pin recov and ledger. *)
HonestRefuseO(p)      == HonestRefuseS(p)      /\ UNCHANGED lift2
VoteO(v)              == VoteS(v)              /\ UNCHANGED lift2
DeadlineVoteO(v)      == DeadlineVoteS(v)      /\ UNCHANGED lift2
RefuseVoteO(v)        == RefuseVoteS(v)        /\ UNCHANGED lift2
ByzEquivocateO(b)     == ByzEquivocateS(b)     /\ UNCHANGED lift2
ByzVoteEquivocateO(b) == ByzVoteEquivocateS(b) /\ UNCHANGED lift2
PushO(n)              == PushS(n)              /\ UNCHANGED lift2
RefinalizeVoidO(n)    == RefinalizeVoidS(n)    /\ UNCHANGED lift2
CrashO(n)             == CrashS(n)             /\ UNCHANGED lift2
AttachRecoveryO(n)    == AttachRecoveryS(n)    /\ UNCHANGED lift2
DeliverO              == DeliverS              /\ UNCHANGED lift2
DropO                 == DropS                 /\ UNCHANGED lift2
TickO                 == TickS                 /\ UNCHANGED lift2

OInit ==
    /\ SInit
    /\ lift2 = [e \in TallyEdges |-> "none"]

ONext ==
    \/ \E p \in Participants : PromiseO(p) \/ HonestRefuseO(p)
    \/ \E v \in Voters : VoteO(v) \/ DeadlineVoteO(v) \/ RefuseVoteO(v)
    \/ \E b \in Byzantine : ByzEquivocateO(b) \/ ByzVoteEquivocateO(b)
    \/ \E n \in Nodes :
           PushO(n) \/ FinalizeO(n) \/ RefinalizeO(n) \/ RefinalizeVoidO(n)
           \/ CrashO(n) \/ AttachRecoveryO(n) \/ AttachTimeoutO(n)
           \/ Promise2(n)
    \/ Commit2
    \/ DeliverO
    \/ DropO
    \/ TickO

OSpec == OInit /\ [][ONext]_varsO

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

TypeInvariantO ==
    /\ TypeInvariantS
    /\ lift2 \in [TallyEdges -> Lift2States]

(* THE OVERLIFT QUESTION, stated as the credit limit it breaches.
   Deliberately FALSE in the no-cap config (scratch-SilenceOverliftWitness:
   the violation IS the withhold-then-reveal witness, ReservedO = Bound + 1
   at the honest giver); expected to HOLD under Cap = 1 (the cap works). *)
NoOverliftO == \A e \in TallyEdges : ReservedO(e) <= Bound

(* The overlift's SHAPE — the honest-discipline claim: the only way past
   Bound is a re-assertion stacked on a reused slot (both promises were
   signed within Bound against the then-visible exposure; only the reveal
   breaks the limit).  Checked green in the no-cap config, where the
   overlift itself is reachable. *)
OverliftShapeO ==
    \A e \in TallyEdges :
        ReservedO(e) > Bound => (HasReassertS(e) /\ lift2[e] # "none")

(* The cap's mechanism, pinned (Cap = 1 configs): a reused slot and a
   still-returnable reversed chit never coexist on one tally — new credit
   is refused exactly while a reversal could still return.  The stall
   reading is the same fact from the other side: while ReturnableO(e) = 1
   the freed capacity is unusable, i.e. the party still effectively holds
   the stuck chit. *)
CapNoCoexistO ==
    \A e \in TallyEdges : lift2[e] = "none" \/ ReturnableO(e) = 0

(* lift2 only moves forward (and only via Promise2/Commit2 — with
   AllowLift2 = FALSE this plus ProbeNoLift2 is the add-a-variable
   regression for the new variable). *)
Lift2MonotoneO ==
    [][\A e \in TallyEdges :
          /\ lift2[e] = "commit"  => lift2'[e] = "commit"
          /\ lift2[e] = "pending" => lift2'[e] \in {"pending", "commit"}]_varsO

(* The cut-off refusal is PERMANENT: a reversed, unratified tally at or
   past the cut-off never commits (now is monotone, so CommittableO stays
   false forever).  Vacuous while disarmed (now never reaches the
   cut-off); checked in the armed config — it is what makes the straddle a
   permanent short, not a transient. *)
CutoffRefusedStaysO ==
    [][\A e \in TallyEdges :
          (recov[e] /\ edge[e] # "commit" /\ now >= ReassertCutoff)
              => edge'[e] # "commit"]_varsO

(* Shape invariants, as in the sibling configs: no equivocation is
   producible, so every reverse chit is a timeout chit, and the wave is
   payer-ordered. *)
GeometryInvO == ReversibleEdges = {}
WaveOrderedO ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

--------------------------------------------------------------------------------
(* Probes (deliberately FALSE "invariants" in the config named; a           *)
(* VIOLATION is the witness).                                               *)
--------------------------------------------------------------------------------

(* No second lift ever starts.  HOLDS (positively) in the pinned regression
   and the cut-off config (AllowLift2 = FALSE there); deliberately FALSE
   under Cap = 1 (scratch-SilenceOverliftCapLift2) — the capped config's
   non-vacuity: the cap only refuses credit while a returnable is
   outstanding, it does not kill the second lift outright. *)
ProbeNoLift2 == \A e \in TallyEdges : lift2[e] = "none"

(* THE CUT-OFF STRADDLE (C9/C11/C13), deliberately FALSE in the armed
   config: an honest party whose GIVE tally was re-asserted (it paid, just
   before the cut-off) while its RECEIVE tally stays reversed-unratified at
   or past the cut-off, with the full commit proof in hand — re-asserted
   against, refused forward, short for good (CutoffRefusedStaysO makes the
   refusal permanent).  The deadline race the no-cut-off rule exists to
   avoid, reintroduced. *)
ProbeNoCutoffShort ==
    ~(\E n \in Honest :
        \E g, r \in TallyEdges :
            /\ n = Giver(g)
            /\ n = Receiver(r)
            /\ HasReassertS(g)
            /\ recov[r] /\ ~RuleEffectS(r)
            /\ now >= ReassertCutoff
            /\ Classify(held[n]) = "commit")

================================================================================
