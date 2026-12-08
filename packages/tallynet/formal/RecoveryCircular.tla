--------------------------- MODULE RecoveryCircular ----------------------------
(***************************************************************************)
(* Recovery on a CIRCULAR lift (13.4881): ring <<A, B, C, D>> (originator  *)
(* A — both payer and payee), Voters = {A, B, C}, strict majority 2/3,     *)
(* vote equivocation on.  ONE module, TWO sub-case configs:                *)
(*                                                                         *)
(*   RecoveryCircular.cfg      Byzantine <- ByzantineValue     = {C}       *)
(*     X an ORDINARY ring member, route position 3.                        *)
(*   RecoveryCircularOrig.cfg  Byzantine <- ByzantineOrigValue = {A}       *)
(*     the ORIGINATOR itself equivocates (the plan's explicit case).       *)
(*                                                                         *)
(* GEOMETRY — the ring wrap is the subtle part.  Value flows A -> B -> C   *)
(* -> D -> A; the four tallies deliver at RIdx 2 ({A,B}), 3 ({B,C}),       *)
(* 4 ({C,D}) and 5 ({D,A} — the WRAP edge: its receiver A sits at          *)
(* sequence position 1, but it delivers at the END of the flow, which is   *)
(* exactly why ReversibleEdges compares RIdx, not Pos(Receiver): the       *)
(* naive form would score the wrap edge 1 and wrongly put it on the        *)
(* payer's side of every boundary).  "Payer's side of X" is the ARC from   *)
(* the originator up to X.  Expected ReversibleEdges, pinned per sub-case: *)
(*                                                                         *)
(*   X = C (member):     {{A,B}, {B,C}}            (RIdx 2,3 <= 3)         *)
(*     standing:         {{C,D}, {D,A}}            (RIdx 4,5  > 3)         *)
(*   X = A (originator): ALL FOUR edges — BoundaryPos maps the cheating    *)
(*     originator to its PAYEE identity, position Len+1 = 5, so every      *)
(*     edge (RIdx <= 5) may be reversed and the lift fully unwinds.        *)
(*                                                                         *)
(* THE WAVE, sub-case by sub-case.  X = C: A (or B — either honest         *)
(* endpoint) reverses {A,B}, B passes it to {B,C}; stops at X.  Steady     *)
(* state: Bal(A) = +1 (its outgoing payment reversed, its incoming wrap    *)
(* receipt STANDS — on a ring the arc repair leaves the originator one     *)
(* unit AHEAD, the mirror of the cheater's -1), Bal(B) = 0, Bal(C) = -1    *)
(* (X bears the amount), Bal(D) = 0.  NoHonestShort holds (cycle Intended  *)
(* is 0 for everyone; +1 >= 0).                                            *)
(* X = A: start and stop points COINCIDE at the originator.  The edge      *)
(* WaveReached order (first edge RIdx 2, then downstream) does not         *)
(* deadlock there: {A,B}'s GIVER is X itself, so the honest RECEIVER B     *)
(* attaches first (AttachRecovery's either-endpoint rule exists for        *)
(* exactly this), then C, D pass it on and D reverses the wrap {D,A}.      *)
(* Steady state: every party at Bal = 0 — the full unwind; the cheating    *)
(* originator paid itself, every honest ring member ends even.             *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec), common to both configs: TypeInvariantR,  *)
(* SettledNoHonestShort, ReversedStaysReversible, VoidSafety;              *)
(* PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.              *)
(* Sub-case invariants: X = C — XBearsAmount, GeometryInvMember,           *)
(* WaveOrderedMember, PayeeSideNeverReversedMember, RingMemberBalances;    *)
(* X = A — GeometryInvOrig, WaveOrderedOrig, FullUnwindEvenOrig            *)
(* (XBearsAmount deliberately NOT checked for the originator: it ends at   *)
(* 0, not -1 — both ends of the lift are its own, so there is no amount    *)
(* left for it to bear once everything unwinds).  Expected: ALL HOLD.      *)
(* Non-vacuity: ProbeNoFullRecovery VIOLATED from                          *)
(* scratch-RecoveryCircularProbe.cfg (X = C) and                           *)
(* scratch-RecoveryCircularOrigProbe.cfg (X = A).                          *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       -config RecoveryCircular.cfg     RecoveryCircular.tla             *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       -config RecoveryCircularOrig.cfg RecoveryCircular.tla             *)
(* (+ -simulate -depth 80 for simulation sweeps).                          *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue     == {C}      \* sub-case (i):  X an ordinary ring member
ByzantineOrigValue == {A}      \* sub-case (ii): the originator equivocates
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* X's double vote is the proof under test
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the ring shape: FOUR tally edges including the wrap {D, A} (a cycle
   has no message-only closing link — every adjacency is a tally). *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, A}}

--------------------------------------------------------------------------------
(* Sub-case (i) guards — X = C, an ordinary ring member.                     *)
--------------------------------------------------------------------------------

(* The arc from the originator to X, and nothing past it — in particular
   NOT the wrap edge {D,A} (the RIdx-vs-Pos(Receiver) trap above). *)
GeometryInvMember ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrderedMember == recov[{B, C}] => recov[{A, B}]

(* The wave stops at X: X's payee-side giving tally and the wrap both
   stand. *)
PayeeSideNeverReversedMember == ~recov[{C, D}] /\ ~recov[{D, A}]

(* The recovered steady state, pinned exactly: the originator ends one unit
   AHEAD (reversed outgoing, standing incoming wrap), the cheater one unit
   behind, everyone else even. *)
RingMemberBalances ==
    (ProducedEquivs # {} /\ WaveDone) =>
        /\ Bal(A) = 1
        /\ Bal(B) = 0
        /\ Bal(C) = -1
        /\ Bal(D) = 0

--------------------------------------------------------------------------------
(* Sub-case (ii) guards — X = A, the originator equivocates.                 *)
--------------------------------------------------------------------------------

(* Everything may be reversed: the cheating originator's boundary is its
   payee identity, Len + 1 = 5. *)
GeometryInvOrig ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE TallyEdges

WaveOrderedOrig ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]
    /\ recov[{D, A}] => recov[{C, D}]

(* The full unwind: nobody moved any value — every party ends even. *)
FullUnwindEvenOrig ==
    (ProducedEquivs # {} /\ WaveDone) => \A n \in Nodes : Bal(n) = 0

==============================================================================
