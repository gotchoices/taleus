------------------------- MODULE LocalConfLostWitness --------------------------
(***************************************************************************)
(* WITNESS GENERATOR for ProbeNoConfLostL over LocalConfirmPartial's       *)
(* lost-confirmation leg (Crashed = {A}, the payer may crash) — a          *)
(* scratch-only module, never a verdict carrier (the                       *)
(* LocalCarriedDropMidWitness / LocalBreakSilentWitness technique).  The   *)
(* lost-confirmation state needs a long ordered run: every promise         *)
(* relayed to the payee E, E's vote, the proof gossiped back to the payer  *)
(* A, A's finalize of its own give {A,B}, SignConfirm — and then CrashL(A) *)
(* IMMEDIATELY, before any PushConfL.  A uniform random walk almost never  *)
(* holds the conjunction (130 s sim, ~78 k traces, no hit): CrashL(A) is   *)
(* enabled from the FIRST state, so the walk usually kills A long before   *)
(* the confirmation can sign — and a signed confirmation usually pushes    *)
(* before A drops.  This module restricts the next relation to the         *)
(* actions the witness needs and puts a state GUARD on the crash: A may    *)
(* not go dark until the confirmation is signed (conf; the push layer is   *)
(* omitted entirely, so cnet/cheld stay empty by construction).  A search  *)
(* steer, not a modelling assumption.                                      *)
(*                                                                         *)
(* SOUNDNESS: every WNext step satisfies Local!LNext (the same disjuncts,  *)
(* some omitted — PushConfL/DeliverConfL/ReassertL/the release layer/      *)
(* lift2 — and one strengthened by an extra guard: a guarded crash is      *)
(* still a crash), and the init is LInit, so every behaviour of WSpec is   *)
(* a behaviour of LocalConfirmPartial's LSpec under Crashed = {A}:         *)
(* restriction only REMOVES behaviours.  A violation found here is a       *)
(* genuine reachable state of the unsteered spec; only the ABSENCE of one  *)
(* here would mean nothing.                                                *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalConfLostDarkW.cfg -simulate \          *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       LocalConfLostWitness.tla                                          *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {A}              \* the PAYER may crash (CrashedPayerValue)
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

(* The restricted next relation (search steer — see header): the push/
   delivery of the confirmation is OMITTED (the witness is about the fact
   never escaping), and the crash is guarded on conf — A drops only once
   it has signed. *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n)
    \/ SignConfirm
    \/ \E n \in Nodes : conf /\ CrashL(n)
    \/ DeliverL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
