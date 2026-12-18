--------------------------- MODULE LocalCarriedDropMid ---------------------------
(***************************************************************************)
(* Local lift L1, the CARRIER DROPS MID-WAVE (13.48962): payment lift      *)
(* <<A,B,C,D>> (payer A, payee D the sole voter, 1/1, commit-wins),        *)
(* Crashed = {B} — the interior party that both RECEIVES a release (on     *)
(* {A,B}, which it signs itself as receiver, or never does) and CARRIES    *)
(* one (onto {B,C}) may go dark at any point around either act.  Clock     *)
(* live (Expire 1 + Grace 0 < TimeLimit 2), SeekFirst = FALSE, recovery    *)
(* disarmed, carried release armed (ordered licence).  The L1 face of      *)
(* L0's LocalDropAfterRelease: there the question was which stranding a    *)
(* dark B leaves REPAIRABLE; here it is where the LOSS ENDS when the       *)
(* party that should pass the token on stops.                              *)
(*                                                                         *)
(* Expected (checked): the L1 holding set HOLDS.  The two shapes,          *)
(* witnessed from scratch cfgs, not forbidden:                             *)
(*   ProbeNoLossAtDropCD — the loss ENDS AT THE DROPOUT: B down and short  *)
(*     — its receive {A,B} released (B's own pre-crash signature: A, the   *)
(*     payer, has no receive-tally and can never carry in ordered mode),   *)
(*     its give {B,C} committed un-released.  B freed its giver, dropped   *)
(*     before shedding its own give, and the loss parks on it — the dark   *)
(*     sink again, this time mid-route.                                    *)
(*   ProbeNoHandoffCD — the HANDOFF SURVIVES THE CRASH: B carried {B,C}    *)
(*     (queueing the token to C atomically) then dropped; C, holding the   *)
(*     DELIVERED token, carries {C,D} on — the wave crosses the dead       *)
(*     carrier because the chit travels in the shared record + token, not  *)
(*     in the carrier: CarriedRelL({B,C}) /\ B down /\ CarriedRelL({C,D}). *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalCarriedDropMid.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {B}              \* the mid-route carrier may go dark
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

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* The loss ends at the dropout: B down, short, its receive released, its
   give ratified un-released. *)
ProbeNoLossAtDropCD ==
    ~(/\ B \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B})
      /\ edge[{B, C}] = "commit"
      /\ ~HasReleaseL({B, C}))

(* The handoff survives the crash: B carried then dropped, and C passed it
   on via the queued token. *)
ProbeNoHandoffCD ==
    ~(/\ B \in down
      /\ CarriedRelL({B, C})
      /\ CarriedRelL({C, D}))

==============================================================================
