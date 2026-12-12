--------------------------- MODULE LocalDirectOff ------------------------------
(***************************************************************************)
(* Local lift L0, the payee->payer direct channel OFF (13.48961 — open     *)
(* choice (b)): does a payer-side party still learn the outcome when the   *)
(* result must come back ALONG THE ROUTE and the route breaks?  Linear     *)
(* <<A, B, C>> (payer A, interior B, payee C — sole voter, 1/1,            *)
(* commit-wins), Crashed = {B}, clock LIVE (Expire 1 + Grace 0 <           *)
(* TimeLimit 2) so releases and the deadline NC exist — unlike             *)
(* LinearSilent (the R5/R31 precedent this leg sharpens), where the clock  *)
(* was quiescent and only the commit outcome existed.                      *)
(*                                                                         *)
(* THE CHANNEL SWITCH.  Local's LNext gossips over PushL = Settlement's    *)
(* broadcast Push, whose Peers() reach INCLUDES the message-only closing   *)
(* link <<C,A>> — the direct channel ON (every other Local* config).       *)
(* Here Push is replaced by DPushOff over the directed edge set            *)
(*   REdgesOff = { <<A,B>>, <<B,C>>, <<C,B>>, <<B,A>> }                    *)
(* — promises forward along the route, the result back along it, and NO    *)
(* closing-link edge: the payee C cannot push to the payer A at all.       *)
(* DPushOff is SettlementDelivery.DPush's exact shape (+ UNCHANGED recov,  *)
(* rel) defined inline: SettlementDelivery cannot be co-extended (it and   *)
(* Recovery both EXTEND Settlement — the diamond), and its ContactPoints/  *)
(* Pull tiers are deliberately absent: this is the committed no-help tier, *)
(* the worst case choice (b) asks about.  Deliver/Drop/Tick and every      *)
(* other Local action are unchanged.                                       *)
(*                                                                         *)
(* THE CLAIM (PayerStrandedOff, an INVARIANT): once B is down without      *)
(* itself holding a deciding block, the payer A never holds one — COMMIT   *)
(* OR VOID.  Soundness (the LinearSilent argument, widened to both         *)
(* outcomes): A's only inbound push path is from B (pinned by ASSUME), so  *)
(* held[A] grows only from B's whole-held snapshots plus A's own P_A (A    *)
(* is honest, not a voter, AllowHonestRefuse = FALSE).  Any outcome at A   *)
(* under commit-wins needs a signature of C's — the C vote for commit,     *)
(* the deadline NC for void (VoidNeed = 1; no NP exists) — and C's         *)
(* signature reaches A only through a B snapshot that contained it, which  *)
(* itself classifies: a C_C snapshot carried C's complete promise set     *)
(* (Vote's guard), an NC_C snapshot settles void unless B also holds the   *)
(* commit set — either way HoldsOutcome(B).  Contrapositive:               *)
(* ~HoldsOutcome(B) => no C-signature in held[B] => none in held[A] =>     *)
(* ~HoldsOutcome(A).  Leans on whole-held snapshots and Byzantine = {}     *)
(* (single-signature injection would break it) — LinearSilent's NOTE       *)
(* carries over.  So the plan's "do payer-side parties learn of a VOID     *)
(* without the direct channel?" is answered NO by the same stranding.      *)
(*                                                                         *)
(* WHAT THE RELEASE ADDS (the L0-specific part, the probes):               *)
(*   ProbeNoPayerOutcomeOff — the intact contrast: when B relays, A DOES   *)
(*     hold the outcome (violated by any circuit-intact run), so the       *)
(*     stranding is the silence, not an unreachable result.                *)
(*   ProbeNoFreedStrandedOff — B signed {A,B}'s release then crashed: A    *)
(*     is FREED (its unit back, capacity clear) yet never learns the       *)
(*     outcome — knowledge and capacity part ways: the release repairs     *)
(*     A's capacity, not A's knowledge.                                    *)
(*   ProbeNoLockedStrandedOff — B dark BEFORE signing: A has no outcome,   *)
(*     no release, window open — stuck on BOTH knowledge and capacity,     *)
(*     with only the dark B ever able to free it (contrast L1's carried    *)
(*     release, which is built to repair exactly this).                    *)
(*                                                                         *)
(* Expected (checked): the generic L0 holding set + PayerStrandedOff       *)
(* HOLD; the three probes VIOLATED from their scratch cfgs.                *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalDirectOff.tla   *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {B}              \* the interior relay may go dark
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

(* Topology pins: two tally edges; the closing link {C,A} is a message path
   in the geometry (PolyClosing) but carries NO push edge here — that is
   the switch under test. *)
ASSUME TallyEdges = { {A, B}, {B, C} }
ASSUME PolyClosing = { <<C, A>> }
ASSUME {C, A} \notin TallyEdges

(* The directed push edges with the direct channel OFF: promises forward
   (A->B->C), the result back along the route (C->B->A), no <<C,A>>. *)
REdgesOff == { <<A, B>>, <<B, C>>, <<C, B>>, <<B, A>> }

DPushTargetsOff(n) == { m \in Nodes \ {n} : <<n, m>> \in REdgesOff }

(* THE KEY STRUCTURAL PIN: A's only inbound push path is from B. *)
ASSUME \A n \in Nodes : (A \in DPushTargetsOff(n)) <=> (n = B)

(* SettlementDelivery.DPush's shape, inline (see module comment), pinning
   Local's extra variables — the L0 ledger, the L1 token layer AND the L2
   block varsC (the add-a-variable trap: the L2 regression re-run of this
   module caught exactly this conjunct missing). *)
DPushOff(n) ==
    /\ n \notin down
    /\ held[n] # {}
    /\ \E m \in DPushTargetsOff(n) :
        LET msg == [to |-> m, sigs |-> held[n]] IN
            /\ ~(held[n] \subseteq held[m])
            /\ ~BagIn(msg, net)
            /\ net' = net (+) SetToBag({msg})
    /\ UNCHANGED <<held, decision, now, down, edge, recov, rel, rheld, rnet,
                   msgs>>
    /\ UNCHANGED varsC /\ UNCHANGED varsH /\ UNCHANGED varsSe /\ UNCHANGED varsLadder
    \* NOTE (13.48971): msgs pinned, NOT stamped — this module never arms
    \* DelayBound; arming it here would leave DPushOff traffic unbounded
    \* (superset-safe but not the bound you asked for — stamp it first).

(* Local's LNext with DPushOff in place of the broadcast PushL. *)
OffNext ==
    \/ \E p \in Participants : PromiseL(p) \/ HonestRefuseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v) \/ RefuseVoteL(v)
    \/ \E b \in Byzantine : ByzEquivocateL(b) \/ ByzVoteEquivocateL(b)
    \/ \E n \in Nodes :
           DPushOff(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ RefinalizeVoidL(n)
           \/ CrashL(n) \/ AttachRecoveryL(n) \/ SignRelease(n)
    \/ DeliverL
    \/ DropL
    \/ TickL

OffSpec == LInit /\ [][OffNext]_varsL

(* R31's stranding, both outcomes (soundness argument in the module
   comment): B silent without a deciding block => the payer A never holds
   one — it neither learns the commit NOR the void. *)
PayerStrandedOff == (B \in down /\ ~HoldsOutcome(B)) => ~HoldsOutcome(A)

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* The intact contrast: with B relaying, A really does obtain the outcome. *)
ProbeNoPayerOutcomeOff == ~HoldsOutcome(A)

(* Freed but in the dark: B signed {A,B}'s release and crashed — A's
   capacity is repaired, its knowledge is not. *)
ProbeNoFreedStrandedOff ==
    ~(/\ HasReleaseL({A, B})
      /\ B \in down
      /\ ~HoldsOutcome(A))

(* Locked AND in the dark: B dark before signing — A has no outcome, no
   release, the window open, and no live party can ever free it. *)
ProbeNoLockedStrandedOff ==
    ~(/\ B \in down
      /\ ~HoldsOutcome(A)
      /\ edge[{A, B}] = "pending"
      /\ ~HasReleaseL({A, B})
      /\ now >= Expire + Grace)

==============================================================================
