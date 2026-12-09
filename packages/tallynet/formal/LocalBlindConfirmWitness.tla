----------------------- MODULE LocalBlindConfirmWitness ------------------------
(***************************************************************************)
(* WITNESS GENERATOR for ProbeNoBlindConfirmL over LocalConfirmPartial —   *)
(* a scratch-only module, never a verdict carrier (the                     *)
(* LocalCarriedDropMidWitness / LocalBreakSilentWitness technique).  The   *)
(* blind-confirm state — a party holds the CONFIRMATION while NOT holding  *)
(* the commit evidence it attests — needs the confirmation to OUTRUN the   *)
(* commit gossip to some interior node: promises relayed to the payee E,   *)
(* E's vote, the proof gossiped back to the payer A over the closing link  *)
(* WITHOUT also reaching B, A's finalize of {A,B}, SignConfirm, and the    *)
(* confirmation pushed and delivered to B while B still holds only         *)
(* promises.  A uniform random walk almost never holds the last conjunct   *)
(* (130 s sim, ~80 k traces, no hit): by the time the confirmation exists  *)
(* the commit signature has usually gossiped everywhere.  This module      *)
(* restricts the next relation: ordinary gossip (PushL/DeliverL) is        *)
(* guarded with ~conf — once the confirmation signs, the commit evidence   *)
(* FREEZES where it is and only the confirmation layer still moves.  A     *)
(* search steer, not a modelling assumption (gossip remaining undelivered  *)
(* while the confirmation travels is an ordinary asynchrony of the         *)
(* unsteered spec).                                                        *)
(*                                                                         *)
(* SOUNDNESS: every WNext step satisfies Local!LNext (the same disjuncts,  *)
(* some omitted — crash/release layer/ReassertL/lift2 — and two            *)
(* strengthened by an extra guard: a guarded push/deliver is still a       *)
(* push/deliver), and the init is LInit, so every behaviour of WSpec is a  *)
(* behaviour of LocalConfirmPartial's LSpec with the crash never taken:    *)
(* restriction only REMOVES behaviours.  A violation found here is a       *)
(* genuine reachable state of the unsteered spec; only the ABSENCE of one  *)
(* here would mean nothing.                                                *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalBlindConfirmW.cfg -simulate \          *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       LocalBlindConfirmWitness.tla                                      *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

ConfirmRaceValue  == "L2a"
AllowLift2Value   == FALSE

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* The restricted next relation (search steer — see header): ordinary
   gossip runs only until the confirmation signs; after that only the
   confirmation layer moves, so the commit evidence stays wherever it had
   reached. *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : (~conf /\ PushL(n)) \/ FinalizeL(n) \/ PushConfL(n)
    \/ SignConfirm
    \/ (~conf /\ DeliverL)
    \/ DeliverConfL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
