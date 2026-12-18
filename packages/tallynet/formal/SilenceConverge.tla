---------------------------- MODULE SilenceConverge -----------------------------
(***************************************************************************)
(* Silence rule, PAYEE-DECIDES base (13.48951 — run first, per the study's *)
(* ground rule): linear lift <<A, B, C, D>> (payer A, payee D), the payee  *)
(* is the only voter (Voters = {D}, CommitNeed = VoidNeed = 1,             *)
(* commit-wins) — the PayeeReferee/PayeeEquiv base minus the referee and   *)
(* minus the byzantine payee.  Everyone honest; silence is purely a        *)
(* schedule (a node that has not pushed/voted yet — see Silence.tla's      *)
(* header; Crashed = {} because crashing only disables actions and adds    *)
(* no reachable chit-layer state).  Expire (1) < TimeLimit (2), so the     *)
(* timeout window is reachable AND the un-clock-guarded Vote can land      *)
(* after it — both the commit-before-timeout path (orig, no reversal       *)
(* licensable afterwards) and the timeout-then-commit path (reverse, then  *)
(* reassert) are reachable, as is the timeout-only ending (D never acts).  *)
(*                                                                         *)
(* Expected (checked): ConvergesS and the whole holding set HOLD — the     *)
(* ledger-derived net equals the commit-present net in every reachable     *)
(* state, whatever order timeouts and ratifications land in.  The          *)
(* reversal geometry: ReversibleEdges stays {} (no equivocation is         *)
(* producible), every reverse chit is a TIMEOUT chit, and the wave is      *)
(* payer-ordered (WaveOrderedSC).                                          *)
(*                                                                         *)
(* NOTE (carried from PayeeEquiv): under the sole-voter rule VoidNeed = 1  *)
(* means one NC alone void-locks a holder; with an HONEST payee the        *)
(* NC-before-C transient cannot arise (one vote face ever), but do not     *)
(* port these constants to a byzantine-payee or non-"commitwins" config    *)
(* without re-reading PayeeEquiv.tla's NOTE at RefusalRuleValue.           *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins discipline + live AttachTimeout).  Run  *)
(* from packages/tallynet/formal/:                                         *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> SilenceConverge.tla  *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire < TimeLimit: timeout window reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* The equivocation layer stays empty: no equivocator is ever produced, so
   XStarPos = 0 and AttachRecoveryS is structurally dead — every reverse
   chit here is a timeout chit. *)
GeometryInvSC == ReversibleEdges = {}

(* The wave order on the full chain, payer -> silence (recov is monotone,
   so the implications are stable): no tally is reversed before the one
   on its payer side. *)
WaveOrderedSC ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

==============================================================================
