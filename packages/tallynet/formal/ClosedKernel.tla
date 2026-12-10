----------------------------- MODULE ClosedKernel -----------------------------
(***************************************************************************)
(* Model C kernel: the exhaustible 2-party carrier for the finality /       *)
(* convergence claims.  CommitWinsConverge's exact constants (ring A-B,     *)
(* Voters = Participants = {A, B}, both HONEST, CommitNeed = VoidNeed = 1,  *)
(* deadline live, RefusalRule = "commitwins") PLUS Model C's closed layer.  *)
(* ClosureOutranksDouble is irrelevant here (no voter equivocates, so       *)
(* HasDoubleSig is never true) — run once.                                  *)
(*                                                                         *)
(* The point: Model C is ADDITIVE over commit-wins on the honest kernel.    *)
(* Closure and a commit proof are MUTUALLY EXCLUSIVE here — a participant   *)
(* can sign closed only while its held set classifies void, and the party   *)
(* that casts C classifies commit (so it can never close), so AllSignedClosed *)
(* can complete only on the all-void race (both deadline-vote NC), where no *)
(* commit proof ever forms.  Hence:                                         *)
(*   - ConvergesCommit still HOLDS (the honest-race void heals to commit    *)
(*     wherever a proof travels — closure never completes to block it);     *)
(*   - CommitStable HOLDS (commit never reverses);                          *)
(*   - ClosedStable HOLDS (where closure DOES complete, no proof exists to  *)
(*     flip the void).                                                      *)
(* All exhaustive.  The finality-vs-proof interaction needs an equivocating *)
(* voter and lives in ClosedFinal / ClosedFinalProofWins.                   *)
(*                                                                         *)
(* SPECIFICATION CLiveSpec, model-checking mode only, NO CONSTRAINT         *)
(* (ExploreFrontier unsound under commit-wins; -simulate cannot check the   *)
(* leads-to).  Run:                                                         *)
(*   ./bin/tlc -lncheck final ClosedKernel.tla                              *)
(***************************************************************************)

EXTENDS ClosedStep, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ClosureOutranksDoubleValue == TRUE

ASSUME TallyEdges = {{A, B}}

===============================================================================
