----------------------------- MODULE RecoveryCollude ---------------------------
(***************************************************************************)
(* ABUSE CASE 1 (13.4882): a PAYER COLLUDING WITH AN EQUIVOCATOR.  Linear  *)
(* lift <<A, B, C, D>> (payer A, payee D), Voters = {A, B, C}, strict      *)
(* majority 2/3, Byzantine = {A, C}: the colluding payer A and the         *)
(* equivocating voter C ("X"), both free to act.  The classic worry: the   *)
(* colluders let the lift commit (goods delivered — GOODS ARE OUTSIDE THE  *)
(* MODEL; every goods claim in the README is marked reasoning), then A     *)
(* uses C's equivocation proof to reverse its own payer-side tally {A,B}   *)
(* and keep the value.                                                     *)
(*                                                                         *)
(* THE COLLUDERS' REACH (the ticket's "a collusion config must state what  *)
(* the colluders can send where"):                                         *)
(*   - the inherited byzantine actions: ByzEquivocate / ByzVoteEquivocate  *)
(*     broadcast both faces to Peers(b) (route-adjacent nodes; there are   *)
(*     no referees here), and Push offers a byzantine node's full held     *)
(*     set to any peer — nothing new;                                      *)
(*   - ColludeShare (new): the side channel of the conspiracy — either     *)
(*     colluder merges the other's held set directly, no message, no      *)
(*     honest relay.  A and C are NOT route-adjacent, so without this the  *)
(*     proof could only reach A through honest gossip; a real conspiracy   *)
(*     is not so constrained;                                              *)
(*   - ByzAttachRecovery (new): a byzantine holder attaches a recovery     *)
(*     chit to a tally IT IS AN ENDPOINT OF.  The guards model what the    *)
(*     PARTNER CAN VERIFY, not byzantine politeness: the chit must carry   *)
(*     a proof — a double vote of some participant x held by the attacher  *)
(*     — and the tally must lie on the payer's side of x                   *)
(*     (RIdx(e) <= BoundaryPos(x)); the wave order (WaveReached) is NOT    *)
(*     required — a cheat attaches out of order.  Because the chit         *)
(*     carries the proof, attaching DELIVERS x's two vote faces into the   *)
(*     partner's held set (the partner validated them to accept the        *)
(*     chit).  That carriage is what ColludeNoStrand checks: the one       *)
(*     honest mid-party B holds the proof the moment any reversal          *)
(*     touches it, so the colluders can never park B in a short state B    *)
(*     cannot repair itself out of.                                        *)
(*                                                                         *)
(* THE YARDSTICK (the ticket's rule: a trick is an attack only if it nets  *)
(* the cheats MORE than plainly walking away).  In this chit model the     *)
(* walk-away baseline is the all-void lift: both colluders at Bal = 0,     *)
(* combined 0 (PlainDefaultColludersBal).  Checked outcome: at every       *)
(* recovered quiescent state the coalition's combined balance is EXACTLY   *)
(* -1 (ColludePinned) — the committed lift's price, however they shuffle   *)
(* it between themselves (reversing {A,B} moves A's -1 onto C, nothing     *)
(* more) — so ColludeGainBounded (<= 0, the walk-away baseline) holds      *)
(* with a unit to spare.  The value-layer reading (README, marked          *)
(* reasoning): with goods worth +1 delivered to A off-model, the trick     *)
(* nets the coalition 0 = exactly plain take-the-goods-and-default, and    *)
(* the party left holding the bad outcome is the CO-CONSPIRATOR C, not    *)
(* A's honest partner B — recovery converts "A defaults, B eats it"        *)
(* (C3/C4's bounded harm) into "A defaults, C eats it".                    *)
(*                                                                         *)
(* Checked (SPECIFICATION CSpec = RSpec + ColludeShare +                   *)
(* ByzAttachRecovery): INVARIANTS TypeInvariantR, SettledNoHonestShort,    *)
(* XBearsAmount, ColludeGainBounded, ColludePinned, ColludeFinalPinned,    *)
(* ColludeNoStrand, GeometryInvCollude, PayeeSideNeverReversedCollude,     *)
(* ReversedStaysReversible, VoidSafety; PROPERTIES RecoveryStable,         *)
(* CommitStable, BoundaryMonotone.  Expected: ALL HOLD.  NOTE: WaveOrdered *)
(* is deliberately ABSENT — ByzAttachRecovery skips the wave order, and    *)
(* ProbeNoByzOutOfOrder's violation (scratch cfg) witnesses that it        *)
(* really does.  ProbeNoColludeFull witnesses the full                     *)
(* collusion-then-recovery quiescent state.  The CONTRAST run              *)
(* (RecoveryColludeOff.cfg, RecoveryEnabled = FALSE, same colluders)       *)
(* checks ColludeGainBoundedOff / ColludePinnedOff / ColludeOffHonestEven  *)
(* over the all-chits-good states and HOLDS ProbeNoRecovery (nothing       *)
(* attaches), so the README can put the two columns side by side.          *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryCollude.tla  *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {A, C}       \* the colluding payer and the equivocator
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* C's double vote is the proof the colluders use
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The colluders' two extra actions (module comment: reach).                *)
--------------------------------------------------------------------------------

(* The conspiracy's side channel: one colluder hands the other everything it
   holds, directly (no message, no honest relay).  Monotone held growth, so
   every inherited monotonicity argument survives; the subset guard is the
   same state-space prune Push uses. *)
ColludeShare(m, n) ==
    /\ m \in Byzantine /\ n \in Byzantine /\ m # n
    /\ m \notin down /\ n \notin down
    /\ ~(held[m] \subseteq held[n])
    /\ held' = [held EXCEPT ![n] = @ \cup held[m]]
    /\ UNCHANGED <<decision, net, now, down, edge, recov>>

(* A byzantine endpoint attaches a recovery chit.  Guards = what the honest
   partner verifies on the chit itself: a carried double-vote proof of some
   participant x, and the tally on the payer's side of x.  NOT required:
   the wave order (a cheat attaches out of order) and honesty.  The chit
   carries the proof, so the partner's held gains x's two vote faces
   atomically with the attach — accepting the chit IS seeing the proof.
   RIdx(e) <= BoundaryPos(x) <= XStarPos keeps ReversedStaysReversible:
   a byzantine attach can jump the queue but never cross the boundary —
   a chit on a payee-side tally fails the partner's validation
   (PayeeSideNeverReversedCollude is the checked form). *)
ByzAttachRecovery(n) ==
    /\ RecoveryEnabled
    /\ n \in Byzantine
    /\ n \notin down
    /\ \E e \in TallyEdges, x \in (Equivs(held[n]) \cap Participants) :
         /\ n \in e
         /\ RIdx(e) <= BoundaryPos(x)
         /\ ~recov[e]
         /\ recov' = [recov EXCEPT ![e] = TRUE]
         /\ held' = [held EXCEPT ![CHOOSE m \in e : m # n] =
                        @ \cup {Sig(x, "C"), Sig(x, "NC")}]
    /\ UNCHANGED <<decision, net, now, down, edge>>

CNext ==
    \/ RNext
    \/ \E b \in Byzantine : ByzAttachRecovery(b)
    \/ \E m, n \in Byzantine : ColludeShare(m, n)

CSpec == RInit /\ [][CNext]_varsR

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

AllGood == \A e \in TallyEdges : edge[e] = "commit"

ColludersBal == Bal(A) + Bal(C)

(* The walk-away baseline: the colluders simply let the lift void (or never
   start it) and keep their money — both at Bal 0.  The value-layer default
   (take goods, never redeem the pledge) is outside the model; README marks
   it reasoning.  C3/C4's bound — one Bound with the direct partner — is one
   unit here. *)
PlainDefaultColludersBal == 0

(* THE YARDSTICK: at every recovered quiescent state the coalition nets no
   more than walking away. *)
ColludeGainBounded == WaveDone => ColludersBal <= PlainDefaultColludersBal

(* The exact pin: the coalition always ends at -1 once the chits stand and
   the wave has run — the committed lift's price, wherever they shift it. *)
ColludePinned == WaveDone => ColludersBal = -1

ColludeFinalPinned ==
    (C \in ProducedEquivs /\ WaveDone) =>
        /\ Bal(A) = 0      \* the payer's payment came back...
        /\ Bal(B) = 0      \* ...no honest party pays for it...
        /\ Bal(C) = -1     \* ...the co-conspirator does
        /\ Bal(D) = 1      \* the payee keeps the payment

(* The colluders cannot park honest B in a short state it cannot repair:
   any reversal touching B's tallies comes either from B itself (it had the
   proof) or from a byzantine attach (the chit delivered the proof).
   Stable under "equiv-any": held only grows and Equivs only grows. *)
ColludeNoStrand ==
    /\ recov[{A, B}] => HasProof(held[B])
    /\ recov[{B, C}] => HasProof(held[B])

(* Boundary geometry: only C's double vote exposes anything (A's own, at
   route position 1, licenses nothing — no tally delivers at or below 1). *)
GeometryInvCollude ==
    ReversibleEdges = IF C \in ProducedEquivs THEN {{A, B}, {B, C}} ELSE {}

PayeeSideNeverReversedCollude == ~recov[{C, D}]

(* Contrast operators for the RecoveryEnabled = FALSE run: with no recovery
   the committed collusion leaves A at -1 and C at 0 (combined -1, the same
   coalition price), and the honest parties whole at the chit layer. *)
ColludeGainBoundedOff == AllGood => ColludersBal <= PlainDefaultColludersBal
ColludePinnedOff     == AllGood => ColludersBal = -1
ColludeOffHonestEven == AllGood => (Bal(B) = 0 /\ Bal(D) = 1)

(* Deliberately FALSE probes (one scratch .cfg each; violation = witness):
   ProbeNoByzOutOfOrder — a byzantine attach really skips the wave order
   (only ByzAttachRecovery can reverse {B,C} before {A,B}: the honest
   attach is WaveReached-gated and A is not an endpoint of {B,C});
   ProbeNoColludeFull — the full collusion-then-recovery quiescent state
   is reached (the antecedent the pins condition on). *)
ProbeNoByzOutOfOrder == ~(recov[{B, C}] /\ ~recov[{A, B}])

ProbeNoColludeFull == ~(C \in ProducedEquivs /\ WaveDone)

==============================================================================
