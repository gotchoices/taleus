-------------------------------- MODULE LiveStalemate --------------------------
(***************************************************************************)
(* Liveness configuration (13.46): the SECOND excluded case of lift-model  *)
(* C13 — "the voting rules leave room for a stalemate among honest voters  *)
(* split by the deadline race" — as a genuine terminal lasso under         *)
(* fairness, not just a reachable state.                                   *)
(*                                                                         *)
(* Ring A-B (one tally edge), Voters = Participants = {A, B}, NO byzantine *)
(* node — every voter is honest and fairness makes every voter vote — with *)
(* the N = 2 strict majority (unanimity), CommitNeed = VoidNeed = 2: sum   *)
(* 4 = N + 2, PAST the 13.41 sweet spot.  By bound 2 that buys f = 1       *)
(* equivocation tolerance (no split with one equivocating voter); by       *)
(* bound 3 it necessarily admits a full-turnout honest stalemate — the     *)
(* 13.41 headline tradeoff, here checked as LIVENESS.  Deadline LIVE       *)
(* (Expire = 1, TimeLimit = 1): the race that splits the honest voters.    *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec and PROPERTY Resolves.  Expected:   *)
(* Resolves VIOLATED — a lasso in which A sees the complete promise set    *)
(* and votes C while B, its own view still incomplete past the deadline,   *)
(* deadline-votes NC; full honest turnout, CommitCount = 1 < 2,            *)
(* VoidCount = 1 < 2; pending forever.  THIS IS NOT A BUG: it is C13's     *)
(* stalemate exclusion verbatim (honest voters split by the deadline       *)
(* race), the documented price of any rule hardened past sum = N + 1.      *)
(* The lasso is the deliverable; see README.md § Findings.  The four       *)
(* safety invariants still hold and are checked.                           *)
(*                                                                         *)
(* LiveResolveRace.tla is the same topology, race and fairness with the    *)
(* rule AT the sweet spot (2, 1): there Resolves HOLDS — the pair is the   *)
(* 13.41 bound 3 as a liveness statement.  The ticket's original version   *)
(* of this config (the 13.41 CorrectedAsymmetric rule 3/2 over the         *)
(* triangle with a vote-equivocating byzantine voter) is >10^7 raw states  *)
(* even before the live clock — past what a liveness run can finish — so   *)
(* per the 13.46 shrink-don't-constrain rule the stalemate is checked on   *)
(* its smallest carrier: the all-honest deadline-race split, which is      *)
(* also C13's own wording (and the one the 13.41 audit noted bound 3 is    *)
(* really about: honest voters only).  The equivocation-driven stalemate   *)
(* STATE stays witnessed by 13.41's ProbeStalemate; no liveness config     *)
(* exercises ByzVoteEquivocate (scope limit, README § Findings).           *)
(*                                                                         *)
(* Same liveness discipline as LiveResolve.tla: model-checking mode only,  *)
(* NO CONSTRAINT, NetGC = TRUE, AllowLoss = FALSE.                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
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
