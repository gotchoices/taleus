-------------------------- MODULE ClosedFinalProofWins ------------------------
(***************************************************************************)
(* Model C finality, PROOF-WINS ranking (ClosureOutranksDouble = FALSE):    *)
(* the OTHER setting of A10's open question — does an agreed closure        *)
(* outrank a later double-signature proof, or stay below it?  Here closure  *)
(* stays BELOW the double-signature proof.                                  *)
(*                                                                         *)
(* ClosedFinal's exact carrier (2-party A-B + equivocating referee R),      *)
(* changing ONLY ClosureOutranksDouble to FALSE.  The commit proof on this  *)
(* carrier is R's withheld C, and R also signed NC for the void the parties *)
(* closed over, so the proof IS a double-signature proof (Equiv = {R}).     *)
(* Under proof-wins RefinalizeC's FlipAllowed is therefore true even at a   *)
(* VoidFinal node: the fraud proof re-opens the closed void and flips it to *)
(* commit.                                                                  *)
(*                                                                         *)
(* So ClosedStable must FAIL — the point of the switch, a WITNESS run, not  *)
(* a bug: TLC reports "Action property ClosedStable is violated" on the     *)
(* step where a void-locked, VoidFinal node re-locks commit.  (An ORDINARY, *)
(* no-equivocation commit proof would still be blocked — FlipAllowed        *)
(* reduces to ~VoidFinal when HasDoubleSig is false — so the ranking bites  *)
(* only on the fraud proof; that reduction is structural, argued from the   *)
(* FlipAllowed formula, not re-witnessed on a larger two-referee carrier.)  *)
(*                                                                         *)
(* SPECIFICATION CSpec, PROPERTY ClosedStable (expected VIOLATED), INVARIANT *)
(* TypeInvariantC.  Run:                                                    *)
(*   ./bin/tlc ClosedFinalProofWins.tla                                     *)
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
ClosureOutranksDoubleValue == FALSE

ASSUME Participants = {A, B}
ASSUME TallyEdges = {{A, B}}

===============================================================================
