-------------------------- MODULE LocalConfirmPartial --------------------------
(***************************************************************************)
(* Local lift L2a, THE PARTIAL RESOLUTION (13.48963): one break on the     *)
(* five-node route — LocalCarriedConverge's constants (<<A,B,C,D,E>>,      *)
(* payee E the sole voter, Crashed = {D}) with the confirmation armed      *)
(* under L2a, lift2 off.  The confirmation-race RESTING states: some       *)
(* parties hold the confirmation while others have already released, the   *)
(* dark D can neither re-assert its receive nor pass the confirmation on,  *)
(* and the healing wave stops where the gossip stops.                      *)
(*                                                                         *)
(* What the scratch legs over this module witness:                         *)
(*   - ConfirmIsNotGlobalProof VIOLATED (the ticket's headline): the       *)
(*     payer's confirmation stands while a released, un-reasserted chit    *)
(*     sits elsewhere on the route — the originator's good chit is NOT a   *)
(*     whole-route proof.  "The payee waits for the confirmation" is       *)
(*     therefore necessary, not sufficient (see the README finding for     *)
(*     what else it must wait for under each variant).                     *)
(*   - ProbeNoBlindConfirmL VIOLATED: a party relies on the confirmation   *)
(*     while not holding the commit evidence it attests — the two facts    *)
(*     travel independently.                                               *)
(*   - ProbeNoConfLostL VIOLATED (over Crashed <- CrashedPayerValue, the   *)
(*     {A} leg): the payer signs, crashes before any push — the            *)
(*     confirmation is held by nobody live and in flight to nobody, so no  *)
(*     party can ever learn it.  The payee never ships: STUCK, not short   *)
(*     (the value layer is untouched — no release is forced by a lost      *)
(*     confirmation; the lift simply rests unconfirmed).                   *)
(*                                                                         *)
(* The committed holding set is LocalConfirmPaid's: in particular          *)
(* ConfirmedEvenA still holds — with D dark a released tally whose         *)
(* receiver is D can never re-assert, so ReassertRestA excludes those      *)
(* rests (the invariant speaks only where the wave could finish); who is   *)
(* short at the EXCLUDED rests is read from the witness traces (the dark   *)
(* sink, L1 finding 4's geometry, now with the confirmation watching).     *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConfirmPartial.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {D}              \* the one break
CrashedPayerValue == {A}           \* the lost-confirmation leg
                                   \* (scratch-LocalConfLostDark)
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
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
AllowLift2Value   == FALSE

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

==============================================================================
