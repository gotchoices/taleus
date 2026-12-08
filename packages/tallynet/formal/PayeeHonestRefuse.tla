---------------------------- MODULE PayeeHonestRefuse --------------------------
(***************************************************************************)
(* "Payee decides" (13.489), refusal leg: PayeeHonestCommit's exact        *)
(* constants with AllowHonestRefuse = TRUE — a participant may refuse      *)
(* (sign NP) instead of promising.  The claim checked: under the sole-     *)
(* payee-voter rule a refusal STALLS the lift, it never splits it.         *)
(*                                                                         *)
(* Mechanics: an honest refuser never signs P (both actions guard          *)
(* ~HasPromiseFace), so PromiseComplete is false everywhere forever and    *)
(* Vote(D) — the only commit-vote source — is disabled: no commit proof    *)
(* can ever exist in a refusal branch (RefusalBlocksCommit, the            *)
(* CommitWinsHonestRefuse argument re-run under the sole-voter rule).      *)
(* The refusal branch is not a dead end, though: the NP reaches the payee  *)
(* and RefuseVote(D) — live even under "commitwins", it is voter           *)
(* behaviour — lets the sole decider sign NC and settle the lift VOID      *)
(* (VoidNeed = 1), still the payee's own signature and nobody else's.      *)
(* Until the payee acts, everything is pending: a stall, not a split.      *)
(*                                                                         *)
(* Checked (SPECIFICATION Spec, safety): INVARIANTS TypeInvariant,         *)
(* Atomicity, EdgeAtomicity, VoidSafety, ClockNeverExpires,                *)
(* RefusalBlocksCommit.  Expected: ALL HOLD (exhaustive).  Non-vacuity:    *)
(* ProbeNoRefusalVoid must be VIOLATED from                                *)
(* scratch-PayeeHonestRefuseProbe.cfg — a refusal branch really settles    *)
(* void off the payee's NC, so RefusalBlocksCommit is not holding for      *)
(* want of reachable refusals.  No liveness property here: whether the     *)
(* payee EVENTUALLY voids a refused lift is the payee's choice by design   *)
(* (the same silence exposure PayeeSilent witnesses).                      *)
(*                                                                         *)
(* NO CONSTRAINT (commit-wins discipline).  Run from                       *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> PayeeHonestRefuse.tla *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee, and nobody else
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1                \* Expire > TimeLimit: no clock void, ever
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == TRUE     \* the one delta from PayeeHonestCommit
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* "No clock voids the lift", as in PayeeHonestCommit: the one NC this
   config can reach is the payee's own RefuseVote, never DeadlineVote. *)
ClockNeverExpires == now < Expire

(* An honest participant's refusal kills the commit side outright: no honest
   node's held set ever classifies commit and no honest node locks commit —
   so the sole decider's power to commit dies with the refusal, and the
   worst a refusal does is stall (pending) until the payee voids.  Same
   shape as CommitWinsHonestRefuse.tla's RefusalBlocksCommit. *)
RefusalBlocksCommit ==
    (\E p \in Participants \ Byzantine : Sig(p, "NP") \in held[p]) =>
        (\A n \in Honest : decision[n] # "commit" /\ Classify(held[n]) # "commit")

(* Vacuity probe (deliberately FALSE "invariant", scratch cfg under Spec):
   its VIOLATION witnesses a refusal branch settling void — a refusal
   exists AND some honest node locked void (off the payee's NC, the only
   void source here). *)
ProbeNoRefusalVoid ==
    ~(\E p \in Participants : Sig(p, "NP") \in held[p] /\ (\E n \in Honest : decision[n] = "void"))

==============================================================================
