------------------------------- MODULE LiveBreakSilent -------------------------
(***************************************************************************)
(* Liveness configuration (13.46): the FIRST excluded case of lift-model   *)
(* C13 ("a fully promised lift can break — stay pending — only when the    *)
(* votes cast cannot reach a deciding majority on either side"), made      *)
(* concrete as a SILENT DECIDING VOTER SET — lift-model C6's stall, where  *)
(* the voters whose silence blocks both sides simply never vote.           *)
(*                                                                         *)
(* Ring A-B (one tally edge), Voters = {A, B}, Byzantine = {B}: byzantine  *)
(* nodes get NO fairness, so B may stay silent forever.  The rule is the   *)
(* N = 2 strict majority — unanimity, CommitNeed = VoidNeed = 2 — so the   *)
(* silent B sits in EVERY commit quorum and EVERY void quorum: honest A's  *)
(* one vote leaves both sides short, in every behaviour.  (At N = 2 a      *)
(* single voter is already a deciding set; C6's "deciding voter majority   *)
(* can stall the lift" is this config's shape with the smallest possible   *)
(* numbers.  The ticket's original version — a byzantine voter MAJORITY    *)
(* {B, C} on the triangle with the deadline live — is ~10^8 raw states,    *)
(* past what a liveness run can finish, so it is shrunk to this 2-node     *)
(* kernel per the 13.46 shrink-don't-constrain rule.)  Corrected rule,     *)
(* deadline LIVE (Expire = 1, TimeLimit = 1) so A really casts a vote:     *)
(* the break is "votes cast cannot reach a deciding majority", not "no     *)
(* votes were cast".                                                       *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec and PROPERTY Resolves.  Expected:   *)
(* Resolves VIOLATED — a lasso in which A promises and (the promise set    *)
(* never completing, B silent) deadline-votes NC; VoidCount = 1 < 2,       *)
(* CommitCount = 0 < 2; pending forever.  THIS IS NOT A BUG: it is C13's   *)
(* excluded case witnessed and C6's voter stall.  The lasso is the         *)
(* deliverable; see README.md § Findings.  The four safety invariants      *)
(* still hold and are checked.                                             *)
(*                                                                         *)
(* Same liveness discipline as LiveResolve.tla: model-checking mode only,  *)
(* NO CONSTRAINT, NetGC = TRUE, AllowLoss = FALSE.                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {B}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

==============================================================================
