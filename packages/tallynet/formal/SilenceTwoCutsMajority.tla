------------------------- MODULE SilenceTwoCutsMajority -------------------------
(***************************************************************************)
(* TWO permanent silences, STRICT-MAJORITY base (13.48952 — the second     *)
(* voter basis): the SilenceTwoCuts route <<A, X1, B, X2, C, D>> with      *)
(* every participant a voter, CommitNeed = VoidNeed = 4 (strict majority   *)
(* of 6), Crashed = {X1, X2}, commit-wins, Expire 1 < TimeLimit 2.  The    *)
(* claim under test is BASE-INDEPENDENCE of the two-cut who-is-short       *)
(* geometry: the majority base changes which votes ratify (four of six —   *)
(* note B's own vote now matters, and it can only travel through the       *)
(* silences, so the commit set may be unreachable outright if both crash   *)
(* early — a stall, not a short), but not WHO can end short: still only    *)
(* the isolated B, by one unit, via its silent partner's one-sided         *)
(* ratification.  See SilenceTwoCuts.tla's header for the geometry;        *)
(* invariants here are the same set re-suffixed.                           *)
(*                                                                         *)
(* With six honest single-voting voters no held set carries both a         *)
(* deciding C count and a deciding NC count (4 + 4 > 6), so                *)
(* Atomicity/EdgeAtomicity carry over.                                     *)
(*                                                                         *)
(* NO ExploreFrontier.  State-heavy (six voters): one bounded BFS chunk +  *)
(* a -simulate witness run are the checked legs.  Run from                 *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       SilenceTwoCutsMajority.tla                                        *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, X1, B, X2, C, D

CyclesValue    == {}
PolylinesValue == { <<A, X1, B, X2, C, D>> }
VotersValue    == {A, X1, B, X2, C, D}  \* every participant votes
ByzantineValue == {}
CrashedValue   == {X1, X2}
CommitNeedValue == 4               \* strict majority of 6
VoidNeedValue   == 4
TimeLimitValue == 2
ExpireValue    == 1                \* Expire < TimeLimit: timeout window reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: five tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, X1}, {X1, B}, {B, X2}, {X2, C}, {C, D}}

(* The silence-remote tallies, pinned non-empty (SilenceTwoCuts's note). *)
RemoteEdgesTCM == { e \in TallyEdges : \A n \in e : n \notin Crashed }

ASSUME RemoteEdgesTCM = {{C, D}}   \* # {} — non-vacuity of the containment claims

GeometryInvTCM == ReversibleEdges = {}

WaveOrderedTCM ==
    /\ recov[{X1, B}] => recov[{A, X1}]
    /\ recov[{B, X2}] => recov[{X1, B}]
    /\ recov[{X2, C}] => recov[{B, X2}]
    /\ recov[{C, D}]  => recov[{X2, C}]

OneUnitFloorTCM == \A n \in Nodes : BalS(n) >= -1

RemotePartyNeverShortTCM == BalS(D) >= 0

EdgeContainmentTCM ==
    \A e \in RemoteEdgesTCM : \A n \in e :
        (n \in Honest /\ edge[e] # "pending" /\ decision[n] # "pending")
            => edge[e] = decision[n]

IsolatedShortShapeTCM ==
    BalS(B) = -1 => (RuleEffectS({B, X2}) /\ ~RuleEffectS({X1, B}))

IsolatedShortByPartnerTCM ==
    BalS(B) = -1 =>
        \A i \in DOMAIN ledger[{B, X2}] :
            ledger[{B, X2}][i].kind \in {"orig", "reassert"}
                => ledger[{B, X2}][i].by = X2

CutPartnerShortShapeTCM ==
    BalS(C) = -1 => (RuleEffectS({C, D}) /\ ~RuleEffectS({X2, C}))

SilentEvenAtDoneTCM == WaveDone => (BalS(X1) = 0 /\ BalS(X2) = 0)

(* Everything B can ever come to hold (see SilenceTwoCuts.ReachableByB). *)
ReachableByBM ==
    held[B] \cup UNION { m.sigs : m \in { mm \in BagToSet(net) : mm.to = B } }

(* Non-vacuity on this basis (deliberately FALSE): the permanent B-short
   ending is reachable under the majority base too.  Witnessed via the
   restricted module SilenceTwoCutsMajorityWitness.tla (ProbeNoIsolatedShortWM),
   sound by step-inclusion — a uniform sim over the full action set does not
   reach it.  Kept here as the SSpec-level statement of the claim. *)
ProbeNoIsolatedShortTCM ==
    ~(/\ X1 \in down
      /\ X2 \in down
      /\ BalS(B) = -1
      /\ Classify(ReachableByBM) # "commit")

==============================================================================
