-------------------------- MODULE LocalCarriedConverge --------------------------
(***************************************************************************)
(* Local lift L1, ONE BREAK with the carried release (13.48962): the exact *)
(* LocalBreakSilent constants — payment lift <<A,B,C,D,E>> (payer A, payee *)
(* E the sole voter, 1/1, commit-wins), Crashed = {D}, clock live (Expire  *)
(* 1 + Grace 0 < TimeLimit 2), SeekFirst = FALSE, recovery disarmed — with *)
(* the carried release armed (ordered licence).  The DIRECT L0 contrast:   *)
(* L0's finding 4 (same constants) left honest C short with the loss       *)
(* landing REMOTE from the silence (C5 broken); here C, having seen a      *)
(* release on its receive {B,C}, may shed its give {C,D} UNILATERALLY —    *)
(* no signature from the dark D needed — and the loss moves onto D         *)
(* itself: the silent party, or past it to the payee.                      *)
(*                                                                         *)
(* Expected (checked): the L1 holding set HOLDS — in particular            *)
(* CarriedContainmentL: at rest no LIVE honest party except the payee is   *)
(* short; the loss parks only on the payee or on a DARK party.  The two    *)
(* shapes the ticket names, witnessed from scratch cfgs, not forbidden:    *)
(*   ProbeNoRepairedCC — C REPAIRED: its receive {B,C} released, its give  *)
(*     {C,D} carried, BalL(C) = 0, D down — the exact state that was       *)
(*     L0's permanent remote/direct short, now even.                       *)
(*   ProbeNoDarkSinkCC — the DARK SINK: D down and short (BalL(D) < 0),    *)
(*     its receive {C,D} carried away by C, its give {D,E} committed —     *)
(*     the loss moved ONTO the silent party (and stops there: dark D       *)
(*     never carries, and the {C,D} token queued to D waits forever, so    *)
(*     the wave cannot cross the break — the payee keeps its +1).          *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalCarriedConverge.tla                                          *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {D}              \* the one break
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

(* C repaired: L0's short party made even by its own unilateral carry —
   receive {B,C} released, give {C,D} carried, D dark, C at exactly 0. *)
ProbeNoRepairedCC ==
    ~(/\ D \in down
      /\ HasReleaseL({B, C})
      /\ CarriedRelL({C, D})
      /\ BalL(C) = 0)

(* The dark sink: the loss rests on the SILENT party — D down and short,
   its receive {C,D} carried away, its give {D,E} ratified. *)
ProbeNoDarkSinkCC ==
    ~(/\ D \in down
      /\ BalL(D) < 0
      /\ CarriedRelL({C, D})
      /\ edge[{D, E}] = "commit")

==============================================================================
