------------------------- MODULE LocalColludePayerPayee ------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), COLLUSION: THE PAYER AND THE PAYEE   *)
(* — the sharp L2 coalition.  Polyline <<A,B,C,D>>, Byzantine = {A, D}:    *)
(* the payer A and the payee D (sole voter), ConfirmRace = "L2a",          *)
(* AllowLift2L = TRUE (the capacity probe layer), L1 on, recovery off.     *)
(* Switches: ByzQuietCommitOn (D votes C quietly — the sole byzantine      *)
(* voter's only road to a commit at all, honest Vote being honesty-gated), *)
(* ByzBlindConfirmOn (A signs the rule-6 confirmation with no edge guard)  *)
(* and ByzReassertOn (D springs the re-assertion at a time of its          *)
(* choosing).  No vote equivocation: D signs only its quiet C             *)
(* (Atomicity / EdgeAtomicity stay green).                                 *)
(*                                                                         *)
(* THE ATTACK: withhold the commit and the confirmation until the ordinary *)
(* releases free the reserved capacity and lift2 reuses the room — then    *)
(* spring them: D reveals its C, A's blind confirmation reaches D, and     *)
(* D's byz-timed reassert re-takes the released unit on {C,D}, stacking    *)
(* the re-taken value on honest C's reused slot.  THE FINDING (expected,   *)
(* run-verified): the coalition can only TIME the overlift the honest L2a  *)
(* clash already prices (LocalConfirmRaceA) — not deepen it.               *)
(* OverliftShapeL stays green: the only road past BoundL is still a        *)
(* reassert stacked on a reused slot, so the excess stays BoundL + 1;      *)
(* what collusion adds is choosing WHEN, and against WHOM (honest C).      *)
(* The reassert's FORM cannot be counterfeited (ReassertNeedsConfirmL /    *)
(* ReassertByReceiverL / ReassertOnCommitL green): ByzReassert's guards    *)
(* are record-verifiable, and its chit CARRIES the confirmation that       *)
(* licensed it to the tally's giver (the carriage discipline — see the     *)
(* NOTE at honest ReassertL): handed the confirmation, honest C reasserts  *)
(* its own receive, so the selective-reveal VALUE gain collapses to 0 —    *)
(* timing is the coalition's only lever.                                   *)
(*                                                                         *)
(* THE COALITION'S CEILING: no internal edge ({A,D} is the message-only    *)
(* closing link, not a tally); external edges are {A,B} (A gives) and      *)
(* {C,D} (D receives), so BalA(A) + BalA(D) <= 1 (CoalitionCeilingA) —     *)
(* ONE direct-partner default, the walk-away bound again.                  *)
(*                                                                         *)
(* OFF this set (each deliberate): ConfirmNeedsGoodChit (the blind         *)
(* confirmation IS the violation), ConfirmedChitStandsL (a blind conf can  *)
(* precede B's honest release of {A,B}), ProbeNoOverliftL (the overlift    *)
(* exists — byz-TIMED witness scratch-LocalByzTimedOverlift over           *)
(* ProbeNoByzTimedOverliftA), ProbeNoLift2L (lift2 live), NoReassertL,     *)
(* ConfInertL (confirmation layer live).  The L2b leg is ARGUED in the     *)
(* README, not run: under L2b the confirmation is value-inert, so there    *)
(* is nothing to spring — suppressing it is just the walk-away unwind.     *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalColludePayerPayee.tla                                        *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {A, D}           \* payer + payee, the closing-link pair
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire + Grace <= TimeLimit: window open
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE       \* D only quiet-votes C: no equivocation
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE
ConfirmRaceValue  == "L2a"
AllowLift2Value   == TRUE          \* the capacity probe layer, armed
SwitchOn == TRUE                   \* cfg override target for the byz switches

(* Topology + containment pins.  ByzNbhd is ALL FOUR nodes (the coalition
   brackets the route), so RemoteEdges is honestly empty: there is no
   remote party for this coalition to harm — the containment claims are
   the per-node ones (CarriedContainmentNoConfL, ConfirmedEvenA) over the
   honest interior B, C. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}
ASSUME ByzNbhd = {A, B, C, D}
ASSUME RemoteEdges = {}

(* The coalition's structural ceiling, pinned for this instance: no
   internal tally (the closing link is message-only); A only gives
   ({A,B}), D only receives ({C,D}). *)
CoalitionCeilingA == BalA(A) + BalA(D) <= 1

==============================================================================
