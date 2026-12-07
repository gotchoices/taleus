--------------------------------- MODULE LiveResolve ---------------------------
(***************************************************************************)
(* Liveness configuration (13.46): the POSITIVE half of lift-model C13 —   *)
(* when a deciding majority is reachable, a fully promised lift eventually *)
(* finishes (commit or void) for every honest participant.                 *)
(*                                                                         *)
(* Ring A-B-C, Voters = Participants = {A, B, C}, NO byzantine node,       *)
(* strict majority CommitNeed = VoidNeed = 2 (sum 4 = N + 1: by the 13.41  *)
(* bound 3 a full honest turnout always decides — no stalemate), corrected *)
(* rule, deadline QUIESCENT (Expire = 1 beyond TimeLimit = 0, exactly like *)
(* the safety configs on this ring): with every node honest, fairness      *)
(* drives promises -> full propagation -> three commit votes -> every      *)
(* Finalize, no deadline needed.  The deadline-RACE positive case (votes   *)
(* may split C/NC and a sum-N+1 rule still always decides) is checked      *)
(* separately in LiveResolveRace.tla — the deadline-live version of THIS   *)
(* triangle was tried first and its raw state space is ~10^8 (the vote     *)
(* race multiplies message interleavings), far past what a liveness run    *)
(* can finish, so per the 13.46 shrink-don't-constrain rule the deadline   *)
(* race moved to the smallest topology that carries it (the 2-node ring).  *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec (Spec + Fairness) and PROPERTY      *)
(* Resolves.  Expected: Resolves HOLDS, exhaustively.  The four safety     *)
(* invariants are checked too (they still hold; LiveSpec refines Spec).    *)
(*                                                                         *)
(* LIVENESS DISCIPLINE: model-checking mode only (-simulate cannot check   *)
(* temporal properties), and NO CONSTRAINT — a state constraint cuts the   *)
(* graph the liveness SCC search runs over and is unsound.  The space is   *)
(* bounded by the finite signature set + TimeLimit alone; NetGC = TRUE is  *)
(* sound here (it only collapses protocol-irrelevant lingering messages,   *)
(* never a reachable <<held, decision, edge>> projection).  AllowLoss      *)
(* stays FALSE: no retransmit is modelled, so unbounded loss would fail    *)
(* Resolves for a modelling reason, not a protocol one.                    *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).  *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probe (see CorrectedSoleReferee.tla): a deliberately FALSE
   "invariant" checked from a scratch .cfg under Spec; its violation
   witnesses that every participant really locks commit — the green
   Resolves verdict is not "resolved" vacuously.  (On this config commit
   is the only reachable outcome: no byzantine node, no refusal, deadline
   quiescent, so no NC or NP face ever exists.) *)
ProbeNoAllCommit == ~(\A p \in Participants : decision[p] = "commit")

==============================================================================
