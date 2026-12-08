---------------------------- MODULE LocalBreakSilent ----------------------------
(***************************************************************************)
(* Local lift L0, ONE BREAK (13.48961 — the headline config): payment      *)
(* lift <<A,B,C,D,E>> (payer A, payee E, sole voter E, 1/1, commit-wins),  *)
(* Crashed = {D} — the silence sits one seat from the payee, so the route  *)
(* carries parties both ADJACENT to it (C) and REMOTE from it (B), the     *)
(* C3/C4-vs-C5 contrast the plan asks for.  N = 5 so a remote-harm         *)
(* witness is non-vacuous (the 13.45 trap).  Clock live (Expire 1 +        *)
(* Grace 0 < TimeLimit 2), SeekFirst = FALSE, recovery layer disarmed.     *)
(*                                                                         *)
(* A Crashed-based config explores BOTH the temporary break (schedules     *)
(* where D acts — promises, relays, finalises — before going dark, or      *)
(* never crashes at all) and the permanent one (D down early); the         *)
(* invariants quantify over all of them.  The message ring stays intact    *)
(* around a dark D: the payee->payer closing link <<E,A>> routes the       *)
(* commit set E -> A -> B -> C, so C can ratify its {C,D} tally with no    *)
(* signature from D (the R25/R26 either-endpoint write).                   *)
(*                                                                         *)
(* Expected (checked): the generic L0 holding set HOLDS.  The who-is-short *)
(* endings are deliberately NOT forbidden — they are the finding,          *)
(* witnessed by the scratch probes:                                        *)
(*   ProbeNoDirectShortBS — C short, silence a DIRECT partner (C3/C4): C   *)
(*     released its receive {B,C}, its give {C,D} ratified.                *)
(*   ProbeNoRemoteShortBS — B short, silence REMOTE (C5 BROKEN at the      *)
(*     value layer): the delay D caused lands on B, two seats away.        *)
(*   ProbeNoStuckGiveBS — the L0 trap held open: C freed its upstream,     *)
(*     its downstream receiver D is dark, {C,D} unreleasable forever       *)
(*     (only D's signature could release it — ReleaseByReceiverL — and     *)
(*     down is permanent).                                                 *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalBreakSilent.tla *)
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

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* C3/C4 — the DIRECT-partner short: C, adjacent to the silence, released
   its receive {B,C} and its give {C,D} then ratified (D returning with the
   commit, or C itself presenting the set).  D in down pins the break as
   real in the witness state. *)
ProbeNoDirectShortBS ==
    ~(/\ D \in down
      /\ BalL(C) < 0
      /\ HasReleaseL({B, C}))

(* C5 BROKEN — the REMOTE short: B, two seats from the silence, ends short
   (its receive {A,B} released, its give {B,C} ratified) while D is dark —
   harm from a remote cause landing on a party remote from it. *)
ProbeNoRemoteShortBS ==
    ~(/\ D \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B}))

(* The L0 trap held open: C answered its giver's ask (released {B,C}) while
   its own give {C,D} sits pending with its releaser D dark and the window
   open — stuck, unreleasable, for good. *)
ProbeNoStuckGiveBS ==
    ~(/\ D \in down
      /\ HasReleaseL({B, C})
      /\ edge[{C, D}] = "pending"
      /\ ~HasReleaseL({C, D})
      /\ now >= Expire + Grace)

==============================================================================
