---------------------------- MODULE LivePayeeSilent ----------------------------
(***************************************************************************)
(* Liveness kernel for "payee decides" (13.489), silence leg: the 3-node   *)
(* shrink of PayeeSilent, per the 13.46 budget rule (the LiveBreakSilent   *)
(* precedent — the silent-decider break is shrunk to the smallest carrier  *)
(* that shows it).                                                         *)
(*                                                                         *)
(* Linear lift <<A, B, C>> (payer A, intermediary B, payee C),             *)
(* Voters = {C}, 1/1, no clock void — and Byzantine = {C}: byzantine       *)
(* nodes get NO fairness, so the sole decider may stay silent forever,     *)
(* and with AllowVoteEquiv = FALSE it cannot vote-equivocate either.  No   *)
(* C or NC can ever be signed (the vote actions are honest-only;           *)
(* DeadlineVote is clock-dead; no NP reaches an honest voter — there is    *)
(* none), so nothing ever settles.                                         *)
(*                                                                         *)
(* Checked (SPECIFICATION LiveSpec): PROPERTY Resolves — expected to       *)
(* FAIL.  The lasso — every honest participant pending forever while the   *)
(* silent payee casts nothing — is the WITNESS of the rule's price, not a  *)
(* bug: lift-model C13's "votes cast cannot reach a deciding majority"     *)
(* degenerated to a single silent decider, and R31's broken circuit (the   *)
(* silent party strands the rest).  Who is stuck: everyone.  For how       *)
(* long: forever, until the payee acts (H1: reserved capacity stays        *)
(* locked; permanent release is tallynet-formal-silence-recovery's         *)
(* scope).  The exhaustive nothing-ever-locks invariant over the 4-node    *)
(* route is PayeeSilent.tla's safety run.                                  *)
(*                                                                         *)
(* Liveness discipline (13.46): model-checking mode only, NO CONSTRAINT,   *)
(* NetGC = TRUE, AllowLoss = FALSE.  Run from packages/tallynet/formal/:   *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LivePayeeSilent.tla  *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C}              \* the payee, and nobody else
ByzantineValue == {C}              \* no fairness: C may stay silent forever
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1                \* Expire > TimeLimit: no clock void, ever
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE       \* silence, not equivocation (PayeeEquiv has that)
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape: two tally edges, closing link <<C, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

==============================================================================
