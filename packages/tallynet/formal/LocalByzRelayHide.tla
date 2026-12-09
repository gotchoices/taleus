--------------------------- MODULE LocalByzRelayHide ---------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE RELAY THAT HIDES.        *)
(* Linear <<A,B,C,D,E>>, the BYZANTINE INTERIOR RELAY C, L1, and NO        *)
(* switches: withholding is pure SCHEDULING (Push/Deliver are optional     *)
(* actions, so "C never relays" is just a class of schedules TLC           *)
(* explores), and C's honesty-gated duties — SignRelease, CarryRelease —   *)
(* are simply ABSENT for it.                                               *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run):                                   *)
(*   - A single relay CANNOT hide the commit on a polyline with the        *)
(*     closing link on: the commit set gossips payee -> payer over         *)
(*     PolyClosing (<<E,A>>), straight around C (R26: the block is         *)
(*     self-proving and routable).  Total hiding requires cutting EVERY    *)
(*     path — exactly the LocalDirectOff geometry, already studied         *)
(*     exhaustively (its stranding findings carry over).                   *)
(*   - B can be TRANSIENTLY short (released its receive pre-proof, give    *)
(*     ratified when the proof came round) — scratch witness — but at      *)
(*     carried rest B frees itself by carrying onto {B,C}:                 *)
(*     CarriedContainmentA green; the dead tally parks AT the refuser.     *)
(*   - C's refusal to release/carry leaves {B,C} un-releasable by anyone   *)
(*     else (C is its receiver): the harm stays on C's own tallies —       *)
(*     containment, with the loss landing on the cheat's side.             *)
(* PROOF trail: NONE — a node that does not push/sign produces no          *)
(* signature; at the record layer refusal IS an outage (C9).               *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzRelayHide.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {C}              \* the interior relay is the cheat
CrashedValue   == {}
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

(* Topology + containment pins.  RemoteEdges pinned HONESTLY: with a
   mid-route cheat at N5 every tally edge touches ByzNbhd = {B,C,D}, so
   edge-level remoteness is vacuous here; NODE-level is not (A and E sit
   outside the neighbourhood, and CarriedContainmentA covers them). *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}
ASSUME ByzNbhd = {B, C, D}
ASSUME RemoteEdges = {}

(* Witness probe (deliberately FALSE, scratch cfg, -simulate): honest B
   transiently short — its receive {A,B} released by its own pre-proof
   hand, its give {B,C} ratified when the commit came round the closing
   link; it heals by carrying (the committed rest law). *)
ProbeNoRelayShort == BalA(B) >= 0

==============================================================================
