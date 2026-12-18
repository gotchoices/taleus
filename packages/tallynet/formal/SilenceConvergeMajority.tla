------------------------- MODULE SilenceConvergeMajority ------------------------
(***************************************************************************)
(* Silence rule, STRICT-MAJORITY base (13.48951 — the study's second voter *)
(* basis): linear lift <<A, B, C, D>>, Voters = {A, B, C},                 *)
(* CommitNeed = VoidNeed = 2 (strict majority of 3) — the                  *)
(* RecoveryDoubleReverse topology and counts, with Byzantine = {} (this    *)
(* ticket studies the honest rule; abuse is the siblings') and the clock   *)
(* live: Expire (1) < TimeLimit (2), so the timeout window is reachable    *)
(* and un-voted voters may DeadlineVote NC past it.  Mixed vote outcomes   *)
(* (some C, some deadline NC) are reachable, but with three honest         *)
(* single-voting voters no held set ever carries both a deciding C count   *)
(* and a deciding NC count, so Atomicity/EdgeAtomicity carry over.         *)
(*                                                                         *)
(* Expected (checked): the same holding set as SilenceConverge — the       *)
(* convergence verdict is voter-basis-independent.  ReversibleEdges stays  *)
(* {} (no equivocation producible); every reverse chit is a timeout chit;  *)
(* the wave is payer-ordered (WaveOrderedSM).                              *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins discipline + live AttachTimeout).  Run  *)
(* from packages/tallynet/formal/:                                         *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       SilenceConvergeMajority.tla                                       *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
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
GeometryInvSM == ReversibleEdges = {}

(* The wave order on the full chain, payer -> silence (recov is monotone,
   so the implications are stable): no tally is reversed before the one
   on its payer side. *)
WaveOrderedSM ==
    /\ recov[{B, C}] => recov[{A, B}]
    /\ recov[{C, D}] => recov[{B, C}]

==============================================================================
