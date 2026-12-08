----------------------------- MODULE LocalTwoBreaks -----------------------------
(***************************************************************************)
(* Local lift L0, TWO BREAKS (13.48961): payment lift <<A,B,C,D,E>>        *)
(* (payer A, payee E, sole voter E, 1/1, commit-wins), Crashed = {B, D} —  *)
(* honest C strictly between the two silences, so once both are down C's   *)
(* only tally partners are gone (the SilenceTwoCuts isolation geometry).   *)
(* Clock live (Expire 1 + Grace 0 < TimeLimit 2), SeekFirst = FALSE,       *)
(* recovery layer disarmed.  Temporary breaks (B/D act before going dark)  *)
(* and permanent ones (down early) are both explored; BFS covers every     *)
(* schedule.                                                               *)
(*                                                                         *)
(* Expected (checked): the generic L0 holding set HOLDS.  The two endings  *)
(* the plan asks after are witnessed by the scratch probes, not forbidden: *)
(*   ProbeNoIsolatedShortTB — C short for good: its receive {B,C}          *)
(*     released (C's own signature, answering B's ask before B went dark   *)
(*     — or while B was already dark: the ask is not modelled), its give   *)
(*     {C,D} ratified (D's finalisation before dark, or C's own if the     *)
(*     set reached it first).  A release never revives in L0, so with      *)
(*     both partners dark NOTHING can repair C — contrast the silence      *)
(*     rule, where the re-assertion heals exactly this shape.              *)
(*   ProbeNoIsolatedStuckTB — the locked ending: both outer tallies        *)
(*     released (B freed A before dark; E freed D), C's two tallies still  *)
(*     pending — C is even, and its GIVE {C,D} is locked for good: only    *)
(*     the dark D's signature could release it (ReleaseByReceiverL).  Its  *)
(*     RECEIVE {B,C} stays C's own to release (C is that tally's           *)
(*     receiver), so the asymmetry is the finding: a party can always      *)
(*     surrender its receipts, never free its own gives.                   *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalTwoBreaks.tla   *)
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

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* The permanent isolated short: C below zero with both partners dark.
   Unrepairable: its released receive never revives (L0 has no reassert),
   and its held set can never grow (Deliver skips down nodes; its only
   peers are down). *)
ProbeNoIsolatedShortTB ==
    ~(/\ B \in down
      /\ D \in down
      /\ BalL(C) < 0)

(* The locked ending: outer tallies released, C's two tallies pending with
   both their would-be releasers dark and the window open — C even, its
   capacity locked on both sides forever. *)
ProbeNoIsolatedStuckTB ==
    ~(/\ B \in down
      /\ D \in down
      /\ HasReleaseL({A, B})
      /\ HasReleaseL({D, E})
      /\ edge[{B, C}] = "pending"
      /\ edge[{C, D}] = "pending"
      /\ ~HasReleaseL({B, C})
      /\ ~HasReleaseL({C, D})
      /\ now >= Expire + Grace)

==============================================================================
