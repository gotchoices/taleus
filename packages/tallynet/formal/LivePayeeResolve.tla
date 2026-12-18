---------------------------- MODULE LivePayeeResolve ---------------------------
(***************************************************************************)
(* Liveness kernel for "payee decides" (13.489), honest-commit leg: the    *)
(* 3-node shrink of PayeeHonestCommit, per the 13.46 budget rule           *)
(* (temporal properties live on the smallest carrier that shows the        *)
(* mechanism; the 4-node polyline exceeds what a liveness run finishes).   *)
(*                                                                         *)
(* Linear lift <<A, B, C>> (payer A, intermediary B, payee C),             *)
(* Voters = {C}, CommitNeed = VoidNeed = 1, everyone honest, no clock      *)
(* void (Expire 1 > TimeLimit 0).  The mechanism under test survives the   *)
(* shrink intact: one non-voting intermediary still sits between payer and *)
(* payee, so the payee's single C must propagate across a node with no     *)
(* say in the outcome.                                                     *)
(*                                                                         *)
(* Checked (SPECIFICATION LiveSpec): PROPERTY Resolves — every honest      *)
(* participant eventually finalises.  WF on Promise drives the full        *)
(* promise set, WF on Push/DeliverTo drains it to the payee, WF on         *)
(* Vote(C) casts the single deciding C, and WF on Push/DeliverTo/Finalize  *)
(* locks every participant on commit.  Expected: HOLDS (exhaustive).  The  *)
(* safety invariants ride along (same expected verdicts as                 *)
(* PayeeHonestCommit's 4-node run).                                        *)
(*                                                                         *)
(* Liveness discipline (13.46): model-checking mode only (-simulate        *)
(* cannot check temporal properties), NO CONSTRAINT, NetGC = TRUE,         *)
(* AllowLoss = FALSE.  Run from packages/tallynet/formal/:                 *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LivePayeeResolve.tla *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C}              \* the payee, and nobody else
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1                \* Expire > TimeLimit: no clock void, ever
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape: two tally edges, closing link <<C, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

(* "No clock voids the lift", as in PayeeHonestCommit. *)
ClockNeverExpires == now < Expire

(* No NC face is ever signed, by anyone — see PayeeHonestCommit.tla. *)
ProbeNoNCFromClock == \A n \in Nodes : \A s \in held[n] : s.face # "NC"

==============================================================================
