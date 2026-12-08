---------------------------- MODULE RecoveryDeadLift ---------------------------
(***************************************************************************)
(* ABUSE CASE 3 (13.4882): REVIVING A DEAD LIFT.  Linear lift              *)
(* <<A, B, C, D>> (payer A, payee D), Voters = {A, B, C, D} — ALL FOUR,    *)
(* Byzantine = {C} ("X") with vote equivocation on.  The vote counts are   *)
(* DELIBERATELY NON-EXCLUSIVE: CommitNeed = VoidNeed = 2 over 4 voters     *)
(* (2 + 2 <= 4), because that is exactly where one withheld C can          *)
(* complete a commit set after the honest votes already decided void —     *)
(* honest B and D refuse-vote NC ("the honest votes killed it"), honest A  *)
(* votes C, and X's late C makes Cset = {A, X} = CommitNeed.  Under        *)
(* commit-wins the classifier checks commit FIRST and Refinalize re-locks  *)
(* void -> commit: the dead lift REVIVES.                                  *)
(*                                                                         *)
(* THE HEADLINE FINDING (checked, and carried to the write-up ticket's     *)
(* proof-strength table): DeadStaysDead is a DECISION-LAYER property, and  *)
(* RecoveryProof CANNOT touch it — the knob gates only AttachRecovery      *)
(* (which writes recov), never Classify/Finalize/Refinalize.  The sweep    *)
(* over all three knob values therefore returns the SAME decision-layer    *)
(* verdict; what blocks or admits the revival is the COUNTING RULE:        *)
(*   - at these non-exclusive counts DeadStaysDead is VIOLATED             *)
(*     (scratch-RecoveryDeadLiftRevive.cfg — the witness), and it is       *)
(*     violated EVEN WITH NO CHEAT AT ALL                                  *)
(*     (scratch-RecoveryDeadLiftHonestRevive.cfg, Byzantine = {}: honest   *)
(*     A and C vote C late while honest B and D already deadline-voted a   *)
(*     deciding NC set — revival is a THRESHOLD artifact, not an           *)
(*     equivocation attack, and no proof of anything exists to claw it     *)
(*     back);                                                              *)
(*   - under strict majority (RecoveryDeadLiftMajority.cfg, 3/3 over 4)    *)
(*     DeadStaysDead HOLDS: one equivocator cannot complete both a         *)
(*     deciding honest void set and a commit set — arithmetic: a revival   *)
(*     with one double voter needs CommitNeed + VoidNeed <= V, i.e. a      *)
(*     non-exclusive rule (the 13.41 exclusivity bound wearing its         *)
(*     recovery hat).  The recorded choice in Recovery.tla — should a      *)
(*     PROVEN equivocator's C keep counting toward CommitNeed              *)
(*     (CommitCountCW counts Cset whole)? — is the other lever; this       *)
(*     module measures the rule as proposed, the write-up ticket owns the  *)
(*     comparison.                                                         *)
(*                                                                         *)
(* THE VALUE LAYER (where the knob DOES act): when X revives the lift by   *)
(* equivocation, the proof exists, the payer side ({A,B}, {B,C}) reverses, *)
(* and the revived lift's quiescent state is the usual repaired one        *)
(* (ReviveRepairPinned): A 0, B 0, X -1, D +1 — X pays for its own         *)
(* revival, honest parties whole, so the revival nets X LESS than walking  *)
(* away (0), not more.  Knob differences observed at this layer:           *)
(*   - "equiv-any" / "void-set": proof, once available, stays available    *)
(*     (Equivs and NCset only grow) — the wave can always finish;          *)
(*   - "equiv-submajority": proof is NON-MONOTONE — a LATE HONEST C vote   *)
(*     (D's) can make X non-pivotal and retract everyone's licence         *)
(*     mid-wave, stranding {A,B} reversed and {B,C} not                    *)
(*     (scratch-RecoveryDeadLiftStrandProbe.cfg witnesses it; the          *)
(*     quiescence-conditioned invariants stay vacuously true there — the   *)
(*     stall analysis is the silence ticket's).                            *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec) in RecoveryDeadLift.cfg ("equiv-any"),    *)
(* RecoveryDeadLiftSubmaj.cfg, RecoveryDeadLiftVoidSet.cfg: INVARIANTS     *)
(* TypeInvariantR, SettledNoHonestShort, XBearsAmount,                     *)
(* ReviveRepairPinned, GeometryInvDead, WaveOrderedDead,                   *)
(* PayeeSideNeverReversedDead, ReversedStaysReversible, VoidSafety;        *)
(* PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.  Expected:   *)
(* ALL HOLD under all three knobs.  RecoveryDeadLiftMajority.cfg adds      *)
(* DeadStaysDead (HOLDS at 3/3; its antecedent's reachability is           *)
(* witnessed by ProbeNoHonestDead).  Scratch expectations: DeadStaysDead   *)
(* VIOLATED at 2/2 (with and without a byzantine voter); ProbeNoDeadRevive *)
(* VIOLATED (a void-locked node bound to flip — the revival moment);       *)
(* ProbeNoRevivedRepair VIOLATED (the repaired revival is reached);        *)
(* ProbeNoStrandedWave VIOLATED under "equiv-submajority" only.            *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryDeadLift.tla *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C, D} \* all four: the dead/revive split needs 2+2
ByzantineValue == {C}          \* X, at route position 3
CrashedValue   == {}
CommitNeedValue == 2           \* NON-EXCLUSIVE on purpose (module comment);
VoidNeedValue   == 2           \* the Majority cfg overrides both to 3
TimeLimitValue == 0            \* RefuseVote (via X's equivocated NP) supplies
ExpireValue    == 1            \* honest NCs; the no-cheat scratch run overrides
                               \* TimeLimit = 1 to reach them by DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"   \* the knob cfgs override this
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The dead-lift property and its witnesses.                                 *)
--------------------------------------------------------------------------------

(* "The honest votes decide void": a deciding void count exists among the
   HONEST voters' own signed NC faces (a voter's own signature is in its own
   held set from the moment it signs, so this counts votes CAST, not votes
   delivered). *)
HonestNCSigned == { v \in Voters \ Byzantine : Sig(v, "NC") \in held[v] }

HonestVoidDecided == Cardinality(HonestNCSigned) >= VoidNeed

(* The ticket's DeadStaysDead: once the honest votes decide void, no honest
   node ever locks commit.  VIOLATED at the 2/2 counts (the revival finding,
   byzantine or not); HOLDS at 3/3 (strict majority). *)
DeadStaysDead ==
    HonestVoidDecided => ~(\E n \in Honest : decision[n] = "commit")

(* Boundary geometry: X = C at position 3, payer side {A,B}, {B,C}. *)
GeometryInvDead ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrderedDead == recov[{B, C}] => recov[{A, B}]

PayeeSideNeverReversedDead == ~recov[{C, D}]

(* The revived dead lift's repaired quiescent state: X pays for the revival,
   every honest party whole, the payee paid — the revival nets X strictly
   less than walking away. *)
ReviveRepairPinned ==
    (HonestVoidDecided /\ C \in ProducedEquivs /\ WaveDone) =>
        /\ Bal(A) = 0
        /\ Bal(B) = 0
        /\ Bal(C) = -1
        /\ Bal(D) = 1

(* Deliberately FALSE probes (one scratch .cfg each; violation = witness):
   ProbeNoDeadRevive    — the revival moment: honest votes decided void,
                          some honest node sits locked void while its held
                          set now classifies commit (Refinalize is enabled);
   ProbeNoRevivedRepair — the repaired revival is reached (the
                          ReviveRepairPinned antecedent);
   ProbeNoStrandedWave  — "equiv-submajority" only: the wave stranded
                          half-done with NOBODY holding a proof any more (a
                          late honest C vote made X non-pivotal);
   ProbeNoHonestDead    — the Majority cfg's antecedent witness: three
                          honest NCs really get cast. *)
ProbeNoDeadRevive ==
    ~(/\ HonestVoidDecided
      /\ \E n \in Honest : decision[n] = "void" /\ Classify(held[n]) = "commit")

ProbeNoRevivedRepair == ~(HonestVoidDecided /\ C \in ProducedEquivs /\ WaveDone)

ProbeNoStrandedWave ==
    ~(/\ recov[{A, B}]
      /\ ~recov[{B, C}]
      /\ \A n \in Nodes : ~HasProof(held[n]))

ProbeNoHonestDead == ~HonestVoidDecided

==============================================================================
