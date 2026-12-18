---------------------------- MODULE LocalByzCircular ---------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE BYZANTINE ORIGINATOR ON  *)
(* A RING.  Cycle <<A,B,C,D,E>> (all five adjacencies tallies, wrap        *)
(* {E,A}), originator A = payer = payee = SOLE VOTER, Byzantine = {A} —    *)
(* the circular route collapses terminus-double and payer+payee collusion  *)
(* into ONE node, so this config covers both required circular cases.      *)
(* Armed: AllowVoteEquiv (A may double-sign C and NC),                     *)
(* RecoveryEnabled = TRUE (equiv-any; A's boundary anchors at the payee =  *)
(* position Len + 1, so EVERY tally is reversible once proof is produced), *)
(* ConfirmRace = "L2a" with ByzBlindConfirmOn (A confirms its own payment  *)
(* blind) and ByzReassertOn (A springs the reassert on its wrap receive    *)
(* {E,A} at will).  Lift2 off, L1 on.                                      *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run): EVERYTHING THE ORIGINATOR DOES    *)
(* ON A RING IS SELF-DEALING.  A gives on {A,B} and receives on {E,A}: on  *)
(* a ring Intended(n) = 0 for everyone, and at carried recovery-quiet      *)
(* rests every honest party sits exactly even (RingCarriedEvenA); at the   *)
(* full-recovery rest likewise (RecoveredEvenA).  BalA(A) = 0 at those     *)
(* rests follows from the ring rest laws — the per-edge contributions sum  *)
(* to zero over the ring and every honest term is zero — stated here, not  *)
(* as a bespoke invariant.  The blind confirmation and the byz-timed       *)
(* reassert only move value between A's own two tallies; the double-sign   *)
(* hands every honest partner the C2 licence to unwind everything          *)
(* (recovery outranks even the reassert — the tested ranking).             *)
(*                                                                         *)
(* OFF this set (each deliberate): Atomicity / EdgeAtomicity (vote         *)
(* equivocation — the §13.487 transient splits, healed by Refinalize),     *)
(* ConfirmedChitStandsL (fails on EVERY ring by design — the wrap release  *)
(* carry-licenses the originator's own confirmed give; see                 *)
(* LocalConfirmCircular), ConfirmNeedsGoodChit (the blind confirmation),   *)
(* RecovInertL (recovery live), NoReassertL (reasserts live), ConfInertL   *)
(* (confirmation layer live).  ProbeNoLift2L is POSITIVE (lift2 off: the   *)
(* add-a-variable pin).                                                    *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzCircular.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A}              \* originator = payer = payee = sole voter
ByzantineValue == {A}              \* ... and it is the cheat
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE        \* the double signature (ByzVoteEquivocate)
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE       \* the double-sign licence, armed
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE
ConfirmRaceValue  == "L2a"
AllowLift2Value   == FALSE
SwitchOn == TRUE                   \* cfg override target for the byz switches

(* Topology + containment pins: the ring's five tally edges including the
   wrap {E,A}; the cheat's neighbourhood and the one genuinely remote
   tally, {C,D}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}
ASSUME ByzNbhd = {A, B, E}
ASSUME RemoteEdges = {{C, D}}

==============================================================================
