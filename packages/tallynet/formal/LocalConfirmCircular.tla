------------------------- MODULE LocalConfirmCircular -------------------------
(***************************************************************************)
(* Local lift L2a on a CIRCULAR route (13.48963): LocalCarriedCircular's   *)
(* exact constants — ring <<A,B,C,D,E>>, originator A both payer and payee *)
(* (sole voter A, 1/1, commit-wins), Crashed = {}, clock live (Expire 1 +  *)
(* Grace 0 < TimeLimit 2), carried release armed (ordered licence),        *)
(* recovery disarmed — with the confirmation armed under L2a               *)
(* (ConfirmRace <- "L2a") and lift2 off.  The ring is where the POLYLINE   *)
(* SHIELD fails BY DESIGN: the originator RECEIVES on the wrap {E,A}, so   *)
(* once that tally is released it is carry-licensed onto its OWN give      *)
(* {A,B} — the very tally its confirmation attests.  A confirmed payer     *)
(* chit on a polyline is unassailable (ConfirmedChitStandsL, committed in  *)
(* every polyline config); on the ring the same invariant is the           *)
(* DELIBERATE scratch violation (scratch-LocalConfirmWrapRelease): the     *)
(* confirmation's own ground can be pulled out from under it across the    *)
(* route's seam.                                                           *)
(*                                                                         *)
(* The committed holding set is LocalConfirmPaid's MINUS                   *)
(* ConfirmedChitStandsL (violated here by design) and with the ring rest   *)
(* law RingCarriedNoConfEvenL in place of CarriedContainmentNoConfL        *)
(* (payee-ward closure on a cycle is the whole ring, and on a ring         *)
(* Intended(n) = 0 for everyone — the ~conf restriction of L1's            *)
(* RingCarriedEvenL, which breaks under L2a only on mid-reassert states;   *)
(* the confirmed rests are ConfirmedEvenA's, payee included).              *)
(*                                                                         *)
(* Expected (checked): that holding set HOLDS.  The deliberate scratch     *)
(* violation over this module: scratch-LocalConfirmWrapRelease —           *)
(* ConfirmedChitStandsL VIOLATED (conf signed, then the wrap release       *)
(* carried onto the payer's own confirmed give).                           *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalConfirmCircular.tla                                          *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A}              \* originator = terminus: A holds the pen
ByzantineValue == {}
CrashedValue   == {}               \* no dropout: the wrap-around isolated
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

(* Pin the ring shape: FIVE tally edges including the wrap {E, A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

==============================================================================
