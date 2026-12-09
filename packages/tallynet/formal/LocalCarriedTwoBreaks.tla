-------------------------- MODULE LocalCarriedTwoBreaks --------------------------
(***************************************************************************)
(* Local lift L1, TWO BREAKS with the carried release (13.48962): the      *)
(* exact LocalTwoBreaks constants — payment lift <<A,B,C,D,E>> (payer A,   *)
(* payee E the sole voter, 1/1, commit-wins), Crashed = {B, D} with honest *)
(* C isolated between the silences, clock live (Expire 1 + Grace 0 <       *)
(* TimeLimit 2), SeekFirst = FALSE, recovery disarmed — carried release    *)
(* armed (ordered licence).  The L0 contrast: L0's finding 5 left the      *)
(* isolated C EITHER short for good (receive released, give ratified,      *)
(* nothing can repair it) OR even-but-locked.  Under L1 even the isolated  *)
(* party can shed its give UNILATERALLY: C's receive {B,C} is its own to   *)
(* release (C is that tally's receiver), and that self-signed chit is      *)
(* already SEEN (SignedRelsL — no delivery needed), so CarryRelease on     *)
(* {C,D} is licensed with both partners dark.                              *)
(*                                                                         *)
(* Expected (checked): the L1 holding set HOLDS (CarriedContainmentL: no   *)
(* LIVE honest non-payee short at rest).  Who still rests short is the     *)
(* DARK parties — witnessed, not forbidden:                                *)
(*   ProbeNoIsolatedRepairedCT — C repaired with BOTH partners dark:       *)
(*     receive {B,C} released (C's own signature), give {C,D} carried,     *)
(*     BalL(C) = 0 — the ending L0 could not reach at all.                 *)
(*   ProbeNoDarkShortCT — the loss on a dark party: D down and short, its  *)
(*     receive {C,D} carried away by C, its give {D,E} ratified.  B can    *)
(*     rest short the same way ({A,B} carried by A after a wave A never    *)
(*     sees in ordered mode — in fact B's shape needs B's OWN pre-crash    *)
(*     release of {A,B}, see the run notes); the token queued to a dark    *)
(*     party waits forever, so the wave stops at each break and the        *)
(*     payee-side segment keeps its value.                                 *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalCarriedTwoBreaks.tla                                         *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {B, D}           \* the two breaks around honest C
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

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* The isolated party repairs ITSELF: both partners dark, receive released
   by C's own hand, give shed by C's own carry, C exactly even. *)
ProbeNoIsolatedRepairedCT ==
    ~(/\ B \in down
      /\ D \in down
      /\ HasReleaseL({B, C})
      /\ CarriedRelL({C, D})
      /\ BalL(C) = 0)

(* The loss rests on a dark party: D down and short, receive carried away,
   give ratified. *)
ProbeNoDarkShortCT ==
    ~(/\ B \in down
      /\ D \in down
      /\ BalL(D) < 0
      /\ CarriedRelL({C, D})
      /\ edge[{D, E}] = "commit")

==============================================================================
