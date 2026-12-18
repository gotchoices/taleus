------------------------------ MODULE PayeeSilent ------------------------------
(***************************************************************************)
(* "Payee decides" (13.489), silence leg: the sole decider GOES SILENT.    *)
(* PayeeHonestCommit's topology and rule — linear lift <<A, B, C, D>>,     *)
(* Voters = {D}, 1/1, no clock void (Expire > TimeLimit) — with            *)
(* Byzantine = {D}: byzantine nodes get NO fairness (the LiveBreakSilent   *)
(* idiom, 13.46), so D may never vote, and with AllowVoteEquiv = FALSE it  *)
(* cannot vote-equivocate either.  (ByzEquivocate — D's PROMISE            *)
(* equivocation — stays structurally enabled, but under "commitwins" an NP *)
(* is classifier-inert and no vote exists to count, so no branch settles   *)
(* anything; the silent-payee reading is unaffected.)                      *)
(*                                                                         *)
(* No C or NC can ever be signed: Vote/DeadlineVote/RefuseVote are honest- *)
(* only and D is the only voter; DeadlineVote is clock-dead anyway; there  *)
(* is no NP for RefuseVote (AllowHonestRefuse = FALSE and ByzEquivocate's  *)
(* NP never reaches an honest VOTER — there is none).  So nothing ever     *)
(* settles: Resolves must FAIL, and the lasso — every honest participant   *)
(* pending forever — is the WITNESS of the rule's price, not a bug.  Who   *)
(* is stuck: EVERYONE (A, B, C, D all pending).  For how long: FOREVER,    *)
(* until the payee acts.  This is lift-model C13's "the votes cast cannot  *)
(* reach a deciding majority" degenerated to a single silent decider, and  *)
(* the R31 broken-circuit reading: the silent party strands the rest.  No  *)
(* value moves, but every participant's reserved capacity stays locked up  *)
(* (H1 — the lighter unreserve step; permanent release is the silence      *)
(* ticket tallynet-formal-silence-recovery's scope).                       *)
(*                                                                         *)
(* Checked HERE (SPECIFICATION Spec, safety): INVARIANTS TypeInvariant,    *)
(* Atomicity, EdgeAtomicity, VoidSafety, NothingEverLocks — the positive   *)
(* content, NOTHING EVER LOCKS in any reachable state.  Expected: ALL      *)
(* HOLD.  (The ticket sketched the lock probe as ~(\A p : pending),        *)
(* expected to hold; that polarity is violated at Init by construction,    *)
(* so it is stated here in its positive form with the same content.)       *)
(* The LIVENESS half — Resolves expected to FAIL, the pending-forever      *)
(* lasso as witness — lives on the shrunken 3-node kernel                  *)
(* LivePayeeSilent.tla, per the 13.46 budget rule (a temporal PROPERTY on  *)
(* a 4-node carrier does not finish; shrink, never constrain).             *)
(*                                                                         *)
(* NO CONSTRAINT (commit-wins discipline), NetGC = TRUE, AllowLoss =       *)
(* FALSE.  Run from packages/tallynet/formal/:                             *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> PayeeSilent.tla      *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee, and nobody else
ByzantineValue == {D}              \* no fairness: D may stay silent forever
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

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* The positive content of the silence case, as a plain state invariant
   expected to HOLD over the whole reachable space: with the sole decider
   silent, no decision ever locks anywhere — the stall is total.  Its
   holding here plus LivePayeeSilent's Resolves lasso is the "everyone,
   forever" stuck report. *)
NothingEverLocks == \A n \in Nodes : decision[n] = "pending"

==============================================================================
