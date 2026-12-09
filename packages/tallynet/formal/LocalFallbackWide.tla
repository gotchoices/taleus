--------------------------- MODULE LocalFallbackWide ---------------------------
(***************************************************************************)
(* 13.48972 fallback study, UNBOUNDED-DELIVERY leg at Step = 2: the        *)
(* LocalFallback constants (payment lift <<A,B,C,D>>, payer A, payee D the *)
(* sole voter, 1/1, commit-wins, everyone honest, SeekFallback TRUE /      *)
(* SeekFirst FALSE, Grace 0) with the deadline spacing WIDENED to Step = 2 *)
(* and the clock raised to cover it (TimeLimit 5 >= Expire + Grace +       *)
(* 2 * Step, the payer-side deadline — Local.tla ReleaseTimeL NOTE).       *)
(* Delivery stays UNBOUNDED (DelayBound FALSE, the default).               *)
(*                                                                         *)
(* Purpose: the study's Q1 generality leg.  LocalFallback (Step 1) already *)
(* witnesses the honest shortfall; this module witnesses the SAME          *)
(* shortfall with the spacing doubled — the schedule just waits the wider  *)
(* deadline out (the payee's vote is not clock-gated and delivery is       *)
(* unbounded, so no finite Step outruns it).  Witness carrier only: the    *)
(* committed Step-1 holding-set verdict is LocalFallback's; this module    *)
(* carries scratch probes, no committed cfg.                               *)
(*                                                                         *)
(* Probes (each deliberately FALSE, -simulate):                            *)
(*   ProbeNoStrandL (Local.tla) — an honest relay short with its receive   *)
(*     released, Step 2: scratch-LocalFallbackWideStrand.cfg.              *)
(*   ProbeNoPayerFreedBlindL (below) — the payer's give-tally released at  *)
(*     its per-position deadline while the route is still undecided: the   *)
(*     Q5 freed-while-blind witness (the fallback frees payer-side credit  *)
(*     after a bounded wait; strict ordering never does):                  *)
(*     scratch-LocalFallbackWideFreedBlind.cfg.                            *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config scratch-LocalFallbackWideStrand.cfg -simulate \     *)
(*       -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalFallbackWide.tla      *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 5                \* covers the payer-side deadline 1 + 2*2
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
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)

(* The 13.4897 switches (overridable definitions in Local.tla). *)
StepValue         == 2
SeekFallbackValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Q5's freed-while-blind witness shape (deliberately FALSE): the payer's
   give-tally {A,B} carries a release while the next tally payee-ward is
   still pending — B freed A at (or after) {A,B}'s own deadline
   Expire + Grace + 2 * Step with the route's outcome still unknown to it.
   The payer's reserved unit is BACK before the lift has even resolved —
   the wait the fallback buys, priced at PositionL * Step. *)
ProbeNoPayerFreedBlindL ==
    ~(/\ HasReleaseL({A, B})
      /\ edge[{B, C}] = "pending"
      /\ edge[{A, B}] = "pending")

==============================================================================
