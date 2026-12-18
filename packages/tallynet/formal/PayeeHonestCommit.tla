---------------------------- MODULE PayeeHonestCommit --------------------------
(***************************************************************************)
(* "Payee decides", candidate 1 (13.489), honest-commit leg: THE PAYEE IS  *)
(* THE ONLY VOTER.  Linear lift <<A, B, C, D>> (payer A, payee D),         *)
(* Voters = {D}, CommitNeed = VoidNeed = 1 — once every participant has    *)
(* promised, the payee's single C settles the lift, and nothing else does. *)
(* This is lift-model R24's stated exception ("no single voter decides the *)
(* lift UNLESS IT IS THE ONLY VOTER") taken at face value.                 *)
(*                                                                         *)
(* NO CLOCK VOIDS THE LIFT — load-bearing: Expire (1) > TimeLimit (0), so  *)
(* now < Expire in every reachable state and DeadlineVote's now >= Expire  *)
(* guard never fires (pinned by ClockNeverExpires); the only vote that can *)
(* ever exist is the payee's own C (pinned by ProbeNoNCFromClock — no NC   *)
(* face is ever signed: DeadlineVote is the only NC source in this config, *)
(* AllowHonestRefuse = FALSE kills RefuseVote's NP precondition, and there *)
(* is no byzantine node).  The payee decides even when time is up, because *)
(* the payee is the party that wants the payment.                          *)
(*                                                                         *)
(* All honest, Byzantine = {}: with one decider there are no honest vote   *)
(* ties, so the deadline-race stalemate LiveStalemate witnesses (13.46)    *)
(* cannot arise.  Base rule "commitwins" (the recovery layer's base, R25/  *)
(* R26/R27), though with no NC reachable the classifier choice is inert    *)
(* here.  CommitNeed = 1 over a ONE-ELEMENT voter set also confirms the    *)
(* ASSUME CommitNeed \in 1..Cardinality(Voters) boundary at its minimum —  *)
(* the small-voter-set well-formedness R24 flags as open.                  *)
(*                                                                         *)
(* Checked (SPECIFICATION Spec, safety): INVARIANTS TypeInvariant,         *)
(* Atomicity (one decider cannot split), EdgeAtomicity, VoidSafety,        *)
(* ProbeNoNCFromClock, ClockNeverExpires.  Expected: ALL HOLD.             *)
(* Non-vacuity: ProbeNoCommit must be VIOLATED from                        *)
(* scratch-PayeeHonestCommitProbe.cfg (a commit really locks).  The        *)
(* LIVENESS claim — WF on Vote(payee) + Push/DeliverTo/Finalize drives     *)
(* every honest participant to a commit lock (Resolves) — lives on the     *)
(* shrunken 3-node kernel LivePayeeResolve.tla: a temporal PROPERTY on     *)
(* this 4-node carrier exceeds the 13.46 liveness budget (measured: >3.4M  *)
(* distinct at depth 20 and still expanding), and the recorded rule is     *)
(* shrink, never constrain.  The refusing-participant sibling (a stall is  *)
(* not a split) is PayeeHonestRefuse.tla.                                  *)
(*                                                                         *)
(* NO CONSTRAINT (commit-wins discipline), NetGC = TRUE, AllowLoss =       *)
(* FALSE.  Run from packages/tallynet/formal/:                             *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> PayeeHonestCommit.tla *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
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
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* "No clock voids the lift", pinned directly: the deadline tick is never
   reached, so DeadlineVote's now >= Expire guard is false in every
   reachable state. *)
ClockNeverExpires == now < Expire

(* No NC face is ever signed, by anyone: DeadlineVote (disabled by the
   clock), RefuseVote (needs an NP; AllowHonestRefuse = FALSE and no
   byzantine promise-equivocator exists) and ByzVoteEquivocate (no
   byzantine voter) are the only NC sources.  The honest payee that commits
   never acquires an NC — the ticket's "even when time is up" claim. *)
ProbeNoNCFromClock == \A n \in Nodes : \A s \in held[n] : s.face # "NC"

(* Vacuity probe (deliberately FALSE "invariant", scratch cfg under Spec):
   its VIOLATION witnesses that a commit really locks — the sole decider's
   C is sufficient, not just permitted. *)
ProbeNoCommit == ~(\E n \in Honest : decision[n] = "commit")

==============================================================================
