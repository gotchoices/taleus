-------------------------- MODULE LocalCarriedCircular ---------------------------
(***************************************************************************)
(* Local lift L1 on a CIRCULAR route (13.48962): ring <<A,B,C,D,E>>, the   *)
(* originator A both payer and payee (sole voter A, 1/1, commit-wins),     *)
(* clock live (Expire 1 + Grace 0 < TimeLimit 2), SeekFirst = FALSE,       *)
(* recovery disarmed, carried release armed (ordered licence).             *)
(* Crashed = {} — a DELIBERATE deviation from L0's LocalCircular           *)
(* (Crashed = {C}): the dropout geometry is LocalCarriedDropMid's          *)
(* question; this leg isolates the WRAP-AROUND — what the carried wave     *)
(* does when the route closes on itself and the "payee" (A's receive, the  *)
(* wrap {E,A}) is also the payer (A's give {A,B}).                         *)
(*                                                                         *)
(* THE RING REST LAW (committed, not just probed): downstream closure on   *)
(* a cycle is the whole ring, so at rest (AllDealtL /\ CarryRestL —        *)
(* everyone alive here) the chain cannot stop partway: one released tally  *)
(* forces, receiver by receiver around the ring (CarryRestL's closure),    *)
(* EVERY tally released — so the lift rests FULLY COMMITTED (everyone      *)
(* even by circulation) or FULLY UNWOUND (everyone even by releases;       *)
(* raced committed-with-release tallies included, all value-inert) —       *)
(* RingCarriedEvenL: BalL = 0 for every member, at rest, always.  On a     *)
(* ring Intended(n) = 0 for everyone, so CarriedContainmentL and           *)
(* RingCarriedEvenL coincide except that the ring law also covers the      *)
(* payee A.                                                                *)
(*                                                                         *)
(* Expected (checked): the L1 holding set + RingCarriedEvenL HOLD.         *)
(* Witnessed from scratch cfgs, not forbidden:                             *)
(*   ProbeNoFullUnwindCR — the FULL CARRIED UNWIND is reachable: all five  *)
(*     tallies released (seeded by one two-party release, carried the      *)
(*     rest of the way round).                                             *)
(*   ProbeNoWrapCarryCR — the originator itself carries ACROSS THE WRAP:   *)
(*     its receive (the wrap {E,A}) released, its give {A,B}               *)
(*     carried-released by A's own hand — the chain passes through the     *)
(*     route's seam; "finish, never start" does not special-case the       *)
(*     originator (it finishes like anyone else; CarryOrderedChainL stays  *)
(*     green because the wrap release grounds the chain).                  *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalCarriedCircular.tla                                          *)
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

(* Pin the ring shape: FIVE tally edges including the wrap {E, A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* The full carried unwind: every ring tally released. *)
ProbeNoFullUnwindCR == ~(\A e \in TallyEdges : HasReleaseL(e))

(* The originator carries across the wrap: its receive {E,A} released, its
   give {A,B} shed by its own giver-signed chit. *)
ProbeNoWrapCarryCR ==
    ~(/\ HasReleaseL({E, A})
      /\ CarriedRelL({A, B}))

==============================================================================
