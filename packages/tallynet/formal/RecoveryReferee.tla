---------------------------- MODULE RecoveryReferee ----------------------------
(***************************************************************************)
(* THE REFEREE EQUIVOCATOR (13.4883): the cheater is a voter with NO       *)
(* position on the route.  Linear lift <<A, B, C, D>> (payer A, payee D),  *)
(* Voters = {A, B, R} with R a REFEREE (a voter that is not a              *)
(* participant), Byzantine = {R} with vote equivocation on, strict         *)
(* majority 2/3, commit-wins base, RecoveryProof = "equiv-any",            *)
(* RecoveryEnabled = TRUE.  The rule under test: R is ANCHORED AT ITS      *)
(* NOMINATOR'S ROUTE POSITION — Nominator = (R :> C), participant C at     *)
(* position 3 named R as a voter and answers for it.                       *)
(*                                                                         *)
(* GEOMETRY.  With R anchored at Pos(C) = 3 the boundary falls exactly     *)
(* where RecoveryVoteEquiv's own equivocating C put it:                    *)
(*   payer side  : {A,B}, {B,C}   (receiver positions 2, 3 <= 3)           *)
(*   payee side  : {C,D}          (position 4 — never reversible)          *)
(* so the two configs reach the SAME reversible set and the SAME final     *)
(* balances — A 0, B 0, C -1, D +1 — with one decisive difference in who   *)
(* that -1 lands on:                                                       *)
(*                                                                         *)
(* THE FINDING — THE NOMINATOR PAYS, AND THE NOMINATOR IS HONEST.  R has   *)
(* no tally: it is an endpoint of no edge (the route-pin ASSUME),          *)
(* AttachRecovery's "n \in e" guard can never select it, Bal(R) = 0        *)
(* structurally (RefereeNoBalance — a bug that gave R a phantom tally      *)
(* would trip it), and nothing of R's can be made short or reversed.  The  *)
(* amount therefore lands on honest C's balance (NominatorBears), which    *)
(* makes the module-level headline SettledNoHonestShort FALSE HERE BY      *)
(* DESIGN — the one recovery config where an honest party ends short at    *)
(* quiescence, and exactly why a real nominator must answer for (or vet,   *)
(* or bond) the referee it names.  The committed .cfg therefore checks     *)
(* OthersWholeRef (every honest party EXCEPT the nominator ends whole) in  *)
(* the headline's place, and the finding itself is TLC-checked from        *)
(* scratch-RecoveryRefereeShort.cfg, where SettledNoHonestShort is         *)
(* EXPECTED VIOLATED (the witness trace is the referee's bill arriving at  *)
(* its nominator).                                                         *)
(*                                                                         *)
(* The deadline is quiescent (TimeLimit = 0 < Expire) and no NP face can   *)
(* exist (all participants honest, AllowHonestRefuse = FALSE), so honest   *)
(* votes are commit-only and the lift either commits or pends: no          *)
(* provisional voids, no Refinalize — the referee's double vote is the     *)
(* only fault line, which keeps the finding unconfounded.  R's C can be    *)
(* PIVOTAL ({A,R} commits before B votes) or REDUNDANT ({A,B} commits      *)
(* honestly first) — both orders are in the state space, and the           *)
(* reversal licence is the same either way under "equiv-any".              *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec) in RecoveryReferee.cfg:                   *)
(*   INVARIANTS TypeInvariantR, OthersWholeRef, NominatorBears,            *)
(*   RefereeNoBalance, GeometryInvRef (the Nominator anchoring is exactly  *)
(*   the nominator's payer side, both ways), WaveOrderedRef,               *)
(*   PayeeSideNeverReversedRef, ReversedStaysReversible, VoidSafety.       *)
(*   PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.            *)
(* Expected: ALL HOLD.  Scratch expectations: ProbeNoFullRecovery          *)
(* VIOLATED (scratch-RecoveryRefereeProbe.cfg — the recovered quiescent    *)
(* state is reachable, so NominatorBears/OthersWholeRef are not vacuous);  *)
(* SettledNoHonestShort VIOLATED (scratch-RecoveryRefereeShort.cfg — the   *)
(* finding).  XBearsAmount is NOT checked: XStar = R and Bal(R) = 0 # -1   *)
(* — the cheater itself cannot be made to bear anything, which IS the      *)
(* referee problem (see the XBearsAmount comment in Recovery.tla).         *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryReferee.tla  *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, R}    \* R is a referee: a voter off the route
ByzantineValue == {R}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* R's double vote is the proof under test
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

NominatorValue == (R :> C)     \* participant C nominated referee R

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only — and R is an endpoint of none of them. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Boundary geometry under the anchoring rule: once R's double vote exists
   anywhere, the reversible set is exactly the payer side of R's NOMINATOR
   (position 3) — checked both ways, empty before. *)
GeometryInvRef ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrderedRef == recov[{B, C}] => recov[{A, B}]

PayeeSideNeverReversedRef == ~recov[{C, D}]

(* The phantom-tally guard: the referee never enters the value layer.  A
   wiring bug that scored R as a giver or receiver would move this off 0. *)
RefereeNoBalance == Bal(R) = 0

(* WHO PAYS: at the recovered quiescent state the nominator bears the
   amount — the boundary is its position, its payee-side giving tally
   {C,D} stands, its payer-side receipt {B,C} was reversed. *)
NominatorBears == (ProducedEquivs # {} /\ WaveDone) => Bal(C) = -1

(* Every honest party EXCEPT the nominator ends whole — the headline minus
   the party the anchoring rule deliberately bills.  SettledNoHonestShort
   itself is FALSE here (the finding; witnessed from the Short scratch
   cfg), so the committed cfg checks this in its place. *)
OthersWholeRef ==
    WaveDone => \A n \in Honest \ {C} : Bal(n) >= Intended(n)

==============================================================================
