------------------------------ MODULE ClosedFinal -----------------------------
(***************************************************************************)
(* Model C finality witness, CLOSURE-WINS ranking (ClosureOutranksDouble =  *)
(* TRUE): the core claim that a FULL closed set makes the void final even   *)
(* against a later commit proof — including a double-signature (fraud)      *)
(* proof.                                                                   *)
(*                                                                         *)
(* Carrier: 2-party tally A-B (both honest participants) + one TIMEKEEPER-  *)
(* style referee voter R that EQUIVOCATES its vote (Byzantine = {R},        *)
(* AllowVoteEquiv = TRUE).  CommitNeed = VoidNeed = 1, deadline live        *)
(* (Expire = TimeLimit = 0, the CommitWinsLinear clock-collapse).  A single *)
(* equivocating voter is the smallest way to carry BOTH a void (R's NC)     *)
(* that the participants close over AND a later commit proof (R's withheld  *)
(* C) that tries to flip it — the node that holds its own C always          *)
(* classifies commit, so the commit vote must come from a voter that is NOT *)
(* a participant (it does not sign closed).                                 *)
(*                                                                         *)
(* THE RACE.  A, B promise; R equivocates (signs C and NC, injected         *)
(* separately).  R's NC reaches A and B -> both classify void, lock void,   *)
(* sign closed; the closed set completes and, with R's NC as the void       *)
(* basis, both reach VoidFinal.  R's withheld C then surfaces: a held set   *)
(* with both promises and R's C classifies commit.  Under closure-wins the  *)
(* flip is BLOCKED at a VoidFinal node (RefinalizeC's FlipAllowed is false) *)
(* — the void is final.                                                     *)
(*                                                                         *)
(* THE COST (reported, not a bug; Atomicity is NOT in the holding set).     *)
(* The flip is blocked only AFTER a node's own view reaches VoidFinal.  A   *)
(* node that receives R's C in the DOUBT WINDOW — after signing closed but  *)
(* before collecting the full closed set — flips (its view was not yet      *)
(* final).  So one party can end commit while a party whose view did reach  *)
(* VoidFinal stays void: a PERMANENT honest split (scratch-ClosedFinalSplit, *)
(* ProbeNoClosedSplit).  That is the price of making void final while a     *)
(* commit proof races — ConvergesCommit no longer holds (argued from the    *)
(* split witness; a VoidFinal node's RefinalizeC is permanently disabled).  *)
(*                                                                         *)
(* Checked: ClosedStable (the void stays final), CommitStable, VoidSafety,  *)
(* HonestClosedGrounded, NoUngroundedFinality, TypeInvariantC.  Commit-wins *)
(* discipline: NO CONSTRAINT.  Bounded + simulation budget (3 nodes, vote   *)
(* equivocation; try exhaustive first).  Run:                               *)
(*   ./bin/tlc ClosedFinal.tla                     (safety, aim exhaustive) *)
(*   ./bin/tlc -simulate -depth 60 ClosedFinal.tla (second leg)             *)
(*                                                                         *)
(* NOTE: the exhaustive finish on this carrier is state-heavy (distinct     *)
(* states grow past 4.75 M; BFS is clean through depth 16 and a depth-60    *)
(* simulation sweep is clean — 13.632 review).  If a future config needs    *)
(* this run COMPLETE, budget a checkpointed out-of-band batch               *)
(* (-checkpoint 4 -metadir /var/tmp/tlc/cf -fpmem 0.5), not an agent run.   *)
(***************************************************************************)

EXTENDS ClosedStep, Integers, TLC

CONSTANTS A, B, R

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {R}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 0
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ClosureOutranksDoubleValue == TRUE

ASSUME Participants = {A, B}
ASSUME TallyEdges = {{A, B}}

===============================================================================
