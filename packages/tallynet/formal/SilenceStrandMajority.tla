------------------------- MODULE SilenceStrandMajority --------------------------
(***************************************************************************)
(* PERMANENT SILENCE, single break, STRICT-MAJORITY base (13.48952 — the   *)
(* second voter basis): the SilenceStrand route <<A, B, X, C, D>> with     *)
(* every participant a voter, CommitNeed = VoidNeed = 3 (strict majority   *)
(* of 5), Crashed = {X}, commit-wins, Expire 1 < TimeLimit 2.  The claim   *)
(* under test is BASE-INDEPENDENCE of the who-is-short geometry: the       *)
(* majority base changes WHICH votes ratify a tally (three of five,        *)
(* reachable among the honest-and-up voters even with X dark — A, B, C, D  *)
(* are four), but not WHO ends short — the stranded shape still costs the  *)
(* silence's payee-side partner C exactly one unit, transiently, and       *)
(* nobody else anything.  See SilenceStrand.tla's header for the full      *)
(* geometry argument; invariants here are the same set re-suffixed.        *)
(*                                                                         *)
(* With five honest single-voting voters no held set ever carries both a   *)
(* deciding C count and a deciding NC count (3 + 3 > 5), so                *)
(* Atomicity/EdgeAtomicity carry over.                                     *)
(*                                                                         *)
(* NO ExploreFrontier.  State-heavy (five voters): one bounded BFS chunk   *)
(* is the checked leg (the ticket's base-independence spot check).  Run    *)
(* from packages/tallynet/formal/:                                         *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       SilenceStrandMajority.tla                                         *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, B, X, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, X, C, D>> }
VotersValue    == {A, B, X, C, D}  \* every participant votes
ByzantineValue == {}
CrashedValue   == {X}
CommitNeedValue == 3               \* strict majority of 5
VoidNeedValue   == 3
TimeLimitValue == 2
ExpireValue    == 1                \* Expire < TimeLimit: timeout window reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: four tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, X}, {X, C}, {C, D}}

GeometryInvSSM == ReversibleEdges = {}

WaveOrderedSSM ==
    /\ recov[{B, X}] => recov[{A, B}]
    /\ recov[{X, C}] => recov[{B, X}]
    /\ recov[{C, D}] => recov[{X, C}]

(* The stranded shape and its verdicts — SilenceStrand's, re-suffixed. *)
StrandedSSM == RuleEffectS({C, D}) /\ ~RuleEffectS({X, C})

StrandOneUnitSSM == StrandedSSM => BalS(C) = -1

StrandNoOtherShortSSM ==
    StrandedSSM => \A n \in Honest \ {C} : BalS(n) >= Intended(n)

SilentEvenAtDoneSSM == WaveDone => BalS(X) = 0

(* Non-vacuity on this basis (deliberately FALSE, scratch .cfg): the
   stranded shape is reachable under the majority base too. *)
ProbeNoStrandSSM == ~StrandedSSM

==============================================================================
