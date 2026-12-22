------------------------------ MODULE GatedStall -------------------------------
(***************************************************************************)
(* The NOMINATOR STALL-BOND layer over design (c) (13.992.2; the design    *)
(* note is findings/ballot-voting.md § 13.992 "bonding against stalls").   *)
(* § 13.991 (GatedLiability) made the proposer pay when its panel LIES and *)
(* the route SPLITS (both certificates).  This module makes it pay when    *)
(* its panel GOES SILENT and the route STALLS (neither certificate): no    *)
(* value moves, but every route party goes on holding the credit it        *)
(* reserved, a cost that is a RATE OVER TIME, not a unit.  The design's    *)
(* answer is a second bond: the proposer owes each other route party its   *)
(* stall compensation — its stall rate times its holding window — riding   *)
(* the route tallies back-to-back toward the proposer, ADDITIVELY (each    *)
(* relay keeps its own compensation and passes the rest inward), capped by *)
(* the H1 unreserve deadline at rate * deadline * (L - 1).                 *)
(*                                                                         *)
(* THE BOUNDED LOGICAL CLOCK.  GatedBalance kills the inherited clock      *)
(* (TimeLimitValue = 0: Tick is dead).  Here every config re-enables it    *)
(* with TimeLimit <- Dl (ASSUMEd below): now runs 0..Dl via the wrapped    *)
(* TickGS, and Dl = 2 is the H1 UNRESERVE DEADLINE in ticks.  The clock is *)
(* LOGICAL (ballot/exchange time, C11), not wall time, and the bound is a  *)
(* MODEL BOUND chosen so BFS terminates — not a protocol claim.  Because   *)
(* the clock stops at Dl, every holding window in this model is exactly Dl *)
(* ticks: H1 ("a party unreserves at the deadline, ending its accrual") is *)
(* built into the bound as an ASSUMPTION, per the design note — accrual    *)
(* past the deadline is exactly what H1 rules out, so the model never      *)
(* represents it.                                                          *)
(*                                                                         *)
(* THE STALL ORACLE (PanelDark).  A stall is the panel emitting NEITHER    *)
(* certificate.  The oracle's two actions are nondeterministic disjuncts,  *)
(* so "neither certificate YET at now >= Dl" is reachable even within      *)
(* budget — the oracle simply has not fired — and a licence that read bare *)
(* Stalled would charge a merely-slow panel in the within-budget config    *)
(* (breaking StallDormant).  "The panel has not decided yet" and "the      *)
(* panel can NEVER decide" differ only in liveness, which a safety model   *)
(* cannot see; the distinction is Half B's 13.92 content, imported as a    *)
(* switch the way OverBudget imports TimekeeperTwoLiars:                   *)
(*   PanelDark (FALSE by default; the stall cfgs set SwitchOn) is the      *)
(*   LiveBallotDarkQuorum fact — TWO DARK VOTERS OF FOUR leave no 3-of-4   *)
(*   quorum on either side, so neither certificate can EVER assemble.      *)
(*   The wrapped CertReceivedGS/CertExpiredGS decline under it (both       *)
(*   gated actions stay dead, every tally stays pending: a stalled panel   *)
(*   "cannot take value", C6).  Note this is a DIFFERENT over-budget fault *)
(*   than OverBudget's two liars (both certificates): dark quorum is over  *)
(*   the STALL budget n - Q = 1, and the two faults are disjoint per lift  *)
(*   (received /\ expired vs neither — StallSplitDisjoint below).          *)
(* The licence is then god's-eye, like received/expired themselves:        *)
(*   StallProven == PanelDark /\ Stalled.                                  *)
(* The per-party give-up-attestation / rebuttal mechanics of § 13.992 Q2   *)
(* (a claim scoped to ballot b, rebuttable by a certificate at <= b) are a *)
(* DELIVERY-LAYER concern and stay unmodelled — the same standing per-     *)
(* party-delivery limit the GatedBalance header records.  A consequence:   *)
(* under PanelDark no LATE certificate ever forms, so the design's "a late *)
(* certificate settles the lift but does not refund the delay" is not      *)
(* exercised here (it needs certificate timestamps the oracle abstracts    *)
(* away).                                                                  *)
(*                                                                         *)
(* THE STALL COMPENSATION CHIT (sliab).  Unlike liab (a boolean reversing  *)
(* one committed unit) sliab carries an ACCRUED AMOUNT per route tally:    *)
(* sliab[e] is how much stall compensation has moved across tally e from   *)
(* the INWARD party (nearer the proposer — Receiver(e), since value flows  *)
(* payer->payee and the proposer is the payee end) to the OUTWARD party    *)
(* (Giver(e)).  A party's inward route tally is thus the unique e with     *)
(* Giver(e) = n; the proposer D gives on no route tally and so holds no    *)
(* inward guarantee — the chain's terminus, exactly as in GatedLiability.  *)
(* StallCharge(n) raises sliab on n's own inward tally one rate-unit at a  *)
(* time while n is under-compensated (StallBal(n) < StallOwed(n), with     *)
(* StallOwed = StallRate * Dl, the closed H1 window).  The wave is         *)
(* ADDITIVE, not cancelling (the § 13.992 netting rule, the one place the  *)
(* stall accounting differs from the split bond's): a relay's inward       *)
(* charge is its outward pass-through PLUS its own compensation, so after  *)
(* paying outward it keeps exactly its own, and the sum GROWS inward —     *)
(* sliab {A,B} -> Dl, {B,C} -> 2*Dl, {C,D} -> 3*Dl at the fixpoint, the    *)
(* proposer bearing rate * Dl * (L - 1) in full (ProposerBearsStall).      *)
(* L - 1 = 3 is CHECKED at this carrier only; the L - 1 generalisation is  *)
(* argued (every non-proposer party holds credit and is owed, and the      *)
(* telescoping inward sum pays each exactly its own), the same status as   *)
(* the split cap's ceil((L-2)/2).                                          *)
(*                                                                         *)
(* THE UNRESERVE FLAG (unreserved, H1).  A still-holding route party may   *)
(* set its own monotone flag once the stall is proven: the H1 act that     *)
(* closes its holding window.  At this clock bound the window already ends *)
(* at Dl (the clock stops), so the flag's accrual-ending effect is carried *)
(* by the bound rather than by the flag — the flag itself is checked for   *)
(* reachability (scratch-GatedStallUnreserveProbe), justification          *)
(* (UnreservedJustified) and monotonicity, and models H1 as an ASSUMPTION: *)
(* the balance consequence of a LATE COMMIT after unreserve (a balance     *)
(* pushed past its own Bound for a while) is NOT modelled here — reserved  *)
(* capacity is unmodelled everywhere in these findings (the GatedBalance   *)
(* H1 note), and under PanelDark no late commit exists to model.  Claiming *)
(* (StallCharge) is deliberately NOT gated on the claimant's own flag:     *)
(* compensation is owed for the window whether or not the party has yet    *)
(* exercised H1, and coupling them would let a never-unreserving party     *)
(* read as "settled" while uncompensated.                                  *)
(*                                                                         *)
(* VARIANTS.  This value model does NOT distinguish the proposer and       *)
(* leaderless ballot variants — the oracle is variant-agnostic (a stall is *)
(* a stall).  Which variant can reach a stall within/over budget is HALF   *)
(* B, argued over the 13.92 liveness runs (LiveBallotDarkQuorum,           *)
(* LiveBallotLiarLeaderless, LiveBallotLiarProposer) in the design note's  *)
(* formal subsection — the standing "no composed model" caveat.            *)
(*                                                                         *)
(* Checked configs (each a -config run on this module; see runs.md):       *)
(*   GatedStallDormant.cfg — within budget, oracle live, CLOCK LIVE        *)
(*     (TimeLimit = Dl): StallDormant + the full inherited                 *)
(*     GatedLiabilityWithinBudget set under the re-enabled clock (the      *)
(*     stall layer is inert; a certificate can form before Dl —            *)
(*     scratch-GatedStallEarlyCertProbe witnesses that branch).            *)
(*   GatedStallProposer.cfg — THE HEADLINE: PanelDark (the dark-quorum     *)
(*     stall): ProposerBearsStall, NoPartyUncompensatedStall,              *)
(*     StallWithinCap, StallProposerNeverAhead, SliabJustified,            *)
(*     UnreservedJustified, StallSplitDisjoint, LiabilityDormant (the      *)
(*     split bond stays dormant in a stall), both gates.                   *)
(*   scratch-GatedStallPinned.cfg — the add-a-variable regression:         *)
(*     StallOn off over the LEADERLESS over-budget base (OverBudget +      *)
(*     Attributable on, clock live), so every inherited action — LiabCharge*)
(*     and VoterRecover included — fires while StallDormant and            *)
(*     MonotoneStall must HOLD: every wrapped action pins unreserved AND   *)
(*     sliab.                                                              *)
(*   scratch-GatedStall*Probe.cfg — the vacuity witnesses (each a          *)
(*     deliberately-FALSE invariant; the greens are meaningless without    *)
(*     them), including the inherited ProbeNoMixed re-run under this       *)
(*     module (PanelDark off, OverBudget on: the added layer removes no    *)
(*     previously-reachable state).                                        *)
(*                                                                         *)
(* Same standing discipline as GatedBalance/GatedLiability: no CONSTRAINT  *)
(* in any config, no ExploreFrontier.  Run from packages/tallynet/formal/: *)
(*   ./bin/tlc -fpmem 0.5 -metadir <local> -config <cfg> GatedStall.tla    *)
(***************************************************************************)

EXTENDS GatedLiability

(* The H1 unreserve deadline, in logical ticks — the model bound.  Every
   config of this module re-enables the inherited clock with TimeLimit <- Dl
   (GatedBalance's TimeLimitValue = 0 kept Tick dead); the ASSUME pins the
   two to coincide, so "the clock's end" and "the deadline" are one point
   and every holding window is exactly Dl ticks (the H1 assumption — see
   the module header). *)
Dl == 2

ASSUME TimeLimit = Dl

(* The stall rate, one rate-unit per tick per party (§ 13.992 Q1 fixes only
   that a rate exists and is agreed in the lift terms; its denomination is
   a parameter, so the model takes 1). *)
StallRate == 1

(* Route length L (= 4 on this carrier). *)
CardRoute == Len(RouteSeq)

(* TRUE by default; the pinned scratch cfg turns it off so StallCharge and
   Unreserve are dead and StallDormant must HOLD — certifying every wrapped
   action pins the two new variables (the add-a-variable trap; the
   scratch-GatedLiabilityPinned precedent). *)
StallOn == TRUE

(* FALSE by default (the oracle keeps its normal nondeterminism: a
   certificate CAN form).  The stall cfgs set SwitchOn, modelling the
   LiveBallotDarkQuorum fact — two dark voters of four, no quorum on either
   side, NEITHER certificate can ever assemble (see the module header; the
   OverBudget-switch precedent). *)
PanelDark == FALSE

--------------------------------------------------------------------------------

VARIABLES
    unreserved, \* [Nodes -> BOOLEAN], MONOTONE (FALSE -> TRUE only): the
                \* party has exercised H1 — stopped holding capacity for the
                \* stuck chit, closing its holding window.  The late-commit
                \* balance consequence is unmodelled (the module header).
    sliab       \* [TallyEdges -> 0..(Dl * CardRoute)], MONOTONE (never
                \* decreases): accrued stall compensation moved across that
                \* route tally, inward party -> outward party.  Unlike liab
                \* an AMOUNT, not a boolean — the wave is additive.

varsGS == <<held, decision, net, now, down, edge, recov, received, expired,
            liab, vrecov, unreserved, sliab>>

GSInit == GLInit /\ unreserved = [n \in Nodes |-> FALSE]
                 /\ sliab = [e \in TallyEdges |-> 0]

(* The stall state: the deadline passed with neither certificate. *)
Stalled == (now >= Dl) /\ ~received /\ ~expired

(* The verifiable stall — god's-eye, like received/expired (the module
   header): the deadline passed AND the panel is dark (can never decide).
   NOTE: the PanelDark conjunct is load-bearing — bare Stalled ("deadline
   passed, no certificate") is reachable even within budget (the oracle just
   has not fired yet) and would license charges against a merely-slow live
   panel.  An implementation gets this separation from § 13.992 Q2's
   give-up-attestation / rebuttal exchange (unmodelled here): a claim must
   stay rebuttable long enough for a live panel's certificate to arrive, or
   the bond charges proposers for ordinary latency. *)
StallProven == PanelDark /\ Stalled

--------------------------------------------------------------------------------
(* The stall value layer.                                                     *)
--------------------------------------------------------------------------------

(* What a non-proposer party is owed for a stalled lift: its rate times its
   holding window, which at this bound is the full deadline span Dl (H1
   closes every window at Dl; the clock stops there). *)
StallOwed(n) == StallRate * Dl

(* n's net stall compensation: received on its inward tally (where n is the
   Giver — the party nearer the payer; compensation flows against lift
   direction) minus paid on its outward one (where n is the Receiver).  The
   proposer D is Receiver on {C, D} and Giver nowhere: pure payer of the
   accumulated total. *)
\* NOTE: polyline-carrier assumption.  D being Giver on NO route tally — so
\* StallBal(D) = -sliab[{C,D}] alone and the cap is rate*Dl*(L-1) — holds only
\* because the carrier is a polyline with D at the payee terminus.  A CYCLE
\* config would make D a Giver on the wrap edge and change this accounting.
\* Inherited from GatedLiability (NominatorGL = D, Receiver-only) and shared by
\* the whole Gated* family; every config here pins a polyline (IsCycle = FALSE).
StallContribution(n, e) ==
    IF n = Giver(e) THEN sliab[e] ELSE IF n = Receiver(e) THEN -sliab[e] ELSE 0

RECURSIVE SumStallContrib(_, _)
SumStallContrib(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN StallContribution(n, e) + SumStallContrib(n, S \ {e})

StallBal(n) == SumStallContrib(n, { e \in TallyEdges : n \in e })

--------------------------------------------------------------------------------
(* The two stall actions.                                                     *)
--------------------------------------------------------------------------------

(* An under-compensated honest party claims on its OWN inward route tally
   (the unique tally where it is the Giver), one rate-unit at a time, while
   its net stall compensation is below its owed window.  The inward
   neighbour pays, then — newly under-compensated by the pass-through —
   claims on ITS inward tally in turn, so the charge WAVES proposer-ward
   and ACCUMULATES (additive, § 13.992's netting rule).  The proposer is
   excluded structurally (it gives on no route tally) and by name.  The
   claimed tally is still PENDING — a stalled lift settles nothing — which
   SliabJustified pins.  Deliberately NOT gated on unreserved[n] (the
   module header). *)
StallCharge(n) ==
    /\ StallOn
    /\ StallProven
    /\ n \in Honest \ {NominatorGL}
    /\ n \notin down
    /\ StallBal(n) < StallOwed(n)
    /\ \E e \in TallyEdges :
         /\ Giver(e) = n
         /\ edge[e] = "pending"
         /\ sliab' = [sliab EXCEPT ![e] = @ + 1]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, received,
                   expired, liab, vrecov, unreserved>>

(* The H1 act: a still-holding route party (some incident tally pending)
   stops reserving for the stuck chit, once the stall is proven.  Monotone;
   ends that party's accrual (degenerately at this bound — the window
   already ends at Dl; see the module header). *)
Unreserve(n) ==
    /\ StallOn
    /\ StallProven
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges : n \in e /\ edge[e] = "pending"
    /\ ~unreserved[n]
    /\ unreserved' = [unreserved EXCEPT ![n] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, received,
                   expired, liab, vrecov, sliab>>

--------------------------------------------------------------------------------
(* GatedLiability's actions, wrapped to pin the two new variables (the       *)
(* add-a-variable trap; scratch-GatedStallPinned.cfg is the regression).     *)
(* The two certificate actions additionally decline under PanelDark — the    *)
(* dark-quorum oracle (the module header).                                    *)
--------------------------------------------------------------------------------

PromiseGS(p)      == PromiseGL(p)      /\ UNCHANGED <<unreserved, sliab>>
VoteGS(v)         == VoteGL(v)         /\ UNCHANGED <<unreserved, sliab>>
PushGS(n)         == PushGL(n)         /\ UNCHANGED <<unreserved, sliab>>
DeliverGS         == DeliverGL         /\ UNCHANGED <<unreserved, sliab>>
TickGS            == TickGL            /\ UNCHANGED <<unreserved, sliab>>
GatedCommitGS(n)  == GatedCommitGL(n)  /\ UNCHANGED <<unreserved, sliab>>
GatedReleaseGS(n) == GatedReleaseGL(n) /\ UNCHANGED <<unreserved, sliab>>
LiabChargeGS(n)   == LiabCharge(n)     /\ UNCHANGED <<unreserved, sliab>>
VoterRecoverGS    == VoterRecover      /\ UNCHANGED <<unreserved, sliab>>
CertReceivedGS    == CertReceivedGL    /\ ~PanelDark
                                       /\ UNCHANGED <<unreserved, sliab>>
CertExpiredGS     == CertExpiredGL     /\ ~PanelDark
                                       /\ UNCHANGED <<unreserved, sliab>>

GSNext ==
    \/ \E p \in Participants : PromiseGS(p)
    \/ \E v \in Voters : VoteGS(v)
    \/ \E n \in Nodes : PushGS(n) \/ GatedCommitGS(n) \/ GatedReleaseGS(n)
                            \/ LiabChargeGS(n) \/ StallCharge(n) \/ Unreserve(n)
    \/ CertReceivedGS
    \/ CertExpiredGS
    \/ VoterRecoverGS
    \/ DeliverGS
    \/ TickGS

GSSpec == GSInit /\ [][GSNext]_varsGS

--------------------------------------------------------------------------------
(* Properties.                                                                *)
--------------------------------------------------------------------------------

TypeInvariantGS ==
    /\ TypeInvariantGL
    /\ unreserved \in [Nodes -> BOOLEAN]
    /\ sliab \in [TallyEdges -> 0..(Dl * CardRoute)]

(* A stall claim is still outstanding: some honest non-proposer party with a
   pending inward tally is under its owed compensation (StallCharge's guard
   as a state predicate, minus the config switch — GatedLiability's
   ClaimPending idiom). *)
StallClaimPending ==
    /\ StallProven
    /\ \E e \in TallyEdges :
         /\ Giver(e) \in Honest \ {NominatorGL}
         /\ edge[e] = "pending"
         /\ StallBal(Giver(e)) < StallOwed(Giver(e))

StallSettled == StallProven /\ ~StallClaimPending

(* THE HEADLINE: at a proven-stall terminal with all claims run, the
   proposer is out EXACTLY the accrued total — rate * Dl for each of the
   L - 1 other route parties — and (NoPartyUncompensatedStall) nobody else
   is out anything.  L - 1 = 3 is checked here; the general L - 1 is argued
   (the module header). *)
ProposerBearsStall ==
    StallSettled =>
        StallBal(NominatorGL) = -(StallRate * Dl * (CardRoute - 1))

(* Every honest non-proposer party ends with stall compensation at least
   its own accrued holding cost: nobody eats its own delay (the analogue of
   NoHonestShortLiable; with ProposerBearsStall it pins "each keeps exactly
   its own" — the additive wave's telescoping sum). *)
NoPartyUncompensatedStall ==
    StallSettled =>
        \A n \in Honest \ {NominatorGL} : StallBal(n) >= StallOwed(n)

(* THE CAP (§ 13.992 Q3), as a state invariant: the proposer is never out
   more than rate * deadline * (L - 1), at ANY point of the run — the
   bounded pot the reserve rule needs.  CHECKED AT L = 4 ONLY. *)
StallWithinCap ==
    StallBal(NominatorGL) >= -(StallRate * Dl * (CardRoute - 1))

(* THE INCENTIVE PIN: the proposer never ends AHEAD on the stall layer — a
   proposer colluding with silent voters (= the PanelDark oracle; GSNext
   gives D no extra action) cannot profit from a stall it caused. *)
StallProposerNeverAhead == StallBal(NominatorGL) <= 0

(* In the no-stall configs (and the pinned regression) the bond is DORMANT:
   no stall charge, no unreserve — the bond adds nothing when the lift does
   not stall (§ 13.992: a standing promise, not a per-lift fee). *)
StallDormant ==
    /\ \A e \in TallyEdges : sliab[e] = 0
    /\ \A n \in Nodes : ~unreserved[n]

(* Structural pins: every stall charge sits under the proven stall on a
   still-holding (pending) tally — a stalled lift settles nothing — and
   unreserve happened only under the proven stall.  Both stable: under
   PanelDark received/expired stay FALSE and no edge writer is enabled, so
   StallProven and the pending edges are permanent. *)
SliabJustified ==
    \A e \in TallyEdges :
        sliab[e] > 0 => (StallProven /\ edge[e] = "pending")

UnreservedJustified == \A n \in Nodes : unreserved[n] => StallProven

(* A split charge (liab, needs received /\ expired) and a stall charge
   (sliab, needs neither) never coexist in one run — the "one reserve or
   two" disjointness of § 13.992 Q3, checked in EVERY config. *)
StallSplitDisjoint ==
    ~(/\ \E e1 \in TallyEdges : liab[e1]
      /\ \E e2 \in TallyEdges : sliab[e2] > 0)

(* The two new variables only grow (an action property; with the layer off
   — the pinned run — it also certifies every wrapped action pins them). *)
MonotoneStall == [][ /\ \A e \in TallyEdges : sliab[e] <= sliab'[e]
                     /\ \A n \in Nodes : unreserved[n] => unreserved'[n] ]_varsGS

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each      *)
(* VIOLATION is a reachability witness — the greens above are meaningless    *)
(* without them).  All must HOLD in scratch-GatedStallPinned.cfg (the layer  *)
(* is off).  The inherited ProbeNoMixed is re-run under this module          *)
(* (scratch-GatedStallMixedProbe.cfg, PanelDark off, OverBudget on): the     *)
(* added layer removes no previously-reachable state.                        *)
--------------------------------------------------------------------------------

(* The stall chit really fires. *)
ProbeNoStallCharge == \A e \in TallyEdges : sliab[e] = 0

(* A party really unreserves at the deadline. *)
ProbeNoUnreserve == \A n \in Nodes : ~unreserved[n]

(* The charge waves MORE THAN ONE HOP and ACCUMULATES: two adjacent route
   tallies both charged with the inner one ({C, D}, nearer the proposer)
   STRICTLY LARGER — the additive wave, § 13.992's central claim (the
   cancelling wave of the split bond would never show it). *)
ProbeNoStallWave == ~(sliab[{B, C}] > 0 /\ sliab[{C, D}] > sliab[{B, C}])

(* The fully-charged stall terminal — ProposerBearsStall's exact antecedent
   (at it, the invariants force D out 3 * StallRate * Dl with A, B, C each
   compensated exactly StallRate * Dl). *)
ProbeNoStallSettledTerminal == ~StallSettled

(* StallDormant's non-vacuity branch in the dormant config: a certificate
   really can form BEFORE the deadline under the live clock. *)
ProbeNoEarlyCertificate == ~((received \/ expired) /\ now < Dl)

================================================================================
