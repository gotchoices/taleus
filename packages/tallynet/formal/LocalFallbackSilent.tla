-------------------------- MODULE LocalFallbackSilent --------------------------
(***************************************************************************)
(* 13.48972 fallback study, DARK PARTIES over FREE schedules: the RULE 5   *)
(* FALLBACK (seek-then-sign) release on the one-break shape — payment      *)
(* lift <<A,B,C,D,E>> (payer A, payee E the sole voter, 1/1, commit-wins), *)
(* SeekFallback TRUE / SeekFirst FALSE / Step 1 / Expire 1 + Grace 0,      *)
(* TimeLimit 4 (deadlines 1/2/3/4 for {D,E}/{C,D}/{B,C}/{A,B} — the        *)
(* payer-side window is inside the clock), NetGC TRUE, delivery            *)
(* UNBOUNDED.  Crashed is per-cfg: CrashedOneValue = {D} (the silence one  *)
(* seat from the payee — LocalBreakSilent's shape) or CrashedTwoValue =    *)
(* {B, D} (honest C islanded between two silences — LocalTwoBreaks's       *)
(* shape).                                                                 *)
(*                                                                         *)
(* The study's Q2/Q3 free-schedule legs: does the per-position deadline    *)
(* change WHO ends short or stuck around a dark party?  Expected: no — the *)
(* L0 endings survive, and the SEEK ARM makes two of them SHALLOWER than   *)
(* in L0 (no deep ordering needed): once a give-tally shows "commit" on    *)
(* the shared record, its giver's receive is releasable at once, and once  *)
(* it shows a release, likewise.  Witness probes (deliberately FALSE,      *)
(* scratch cfgs, -simulate):                                               *)
(*   ProbeNoDirectShortFb — C short, the silence a DIRECT partner (C3/C4). *)
(*   ProbeNoRemoteShortFb — B short, the silence REMOTE (C5 broken under   *)
(*     the fallback too).                                                  *)
(*   ProbeNoStuckGiveFb — the L0 trap held open: {B,C} released, C's give  *)
(*     {C,D} pending-unreleasable (its only releaser D dark), C past its   *)
(*     receive-tally's deadline with NO OUTCOME IN HAND                    *)
(*     (Classify(held[C]) = "pending" — the sharpening: without it a       *)
(*     value-inert release in an already-voided world matches the raw      *)
(*     shape although C could settle its give void by its own hand).       *)
(*   ProbeNoTwoDarkShortFb / ProbeNoTwoDarkStuckFb — the islanded C short  *)
(*     (receive released, give ratified, both neighbours dark: permanent   *)
(*     on two grounds) / even-but-locked (receive released, give pending   *)
(*     forever).                                                           *)
(* The committed cfg (CrashedOneValue) checks the LocalFallback holding    *)
(* set unchanged (minus SeekOrderedL, deadline-arm-violated by design);    *)
(* scratch-LocalFallbackSilentTwo.cfg re-checks it over CrashedTwoValue.   *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalFallbackSilent.cfg -fpmem 0.5 \                *)
(*       -metadir /var/tmp/tlc/<run> LocalFallbackSilent.tla               *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedOneValue == {D}             \* one break, a seat from the payee
CrashedTwoValue == {B, D}          \* two breaks, honest C islanded
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 4                \* covers the payer-side deadline 1+0+3*1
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
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)
SeekFallbackValue == TRUE
StepValue         == 1

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* Witness probes (deliberately FALSE, scratch cfgs, -simulate; header). *)

(* C3/C4 — the DIRECT-partner short survives the fallback: C, adjacent to
   the silence, its receive {B,C} released and its give {C,D} ratified. *)
ProbeNoDirectShortFb ==
    ~(/\ D \in down
      /\ BalL(C) < 0
      /\ HasReleaseL({B, C}))

(* C5 — the REMOTE short survives the fallback: B, two seats from the
   silence, short with its receive {A,B} released. *)
ProbeNoRemoteShortFb ==
    ~(/\ D \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B}))

(* The L0 trap held open under the fallback: C answered its giver (its
   receive {B,C} released) while its own give {C,D} sits pending with its
   only releaser dark, C's receive-deadline passed, and C holds NO outcome
   (the sharpened genuinely-stuck shape — header). *)
ProbeNoStuckGiveFb ==
    ~(/\ D \in down
      /\ HasReleaseL({B, C})
      /\ edge[{C, D}] = "pending"
      /\ ~HasReleaseL({C, D})
      /\ Classify(held[C]) = "pending"
      /\ now >= ReleaseTimeL({B, C}))

(* Two dark — the islanded C SHORT: receive released, balance negative,
   both neighbours down (permanent: no reassert exists, and C's held set
   can never grow — its only route peers are down). *)
ProbeNoTwoDarkShortFb ==
    ~(/\ B \in down
      /\ D \in down
      /\ BalL(C) < 0
      /\ HasReleaseL({B, C}))

(* Two dark — the islanded C EVEN-BUT-LOCKED: receive released, give
   pending and unreleasable forever. *)
ProbeNoTwoDarkStuckFb ==
    ~(/\ B \in down
      /\ D \in down
      /\ HasReleaseL({B, C})
      /\ edge[{C, D}] = "pending"
      /\ ~HasReleaseL({C, D}))

==============================================================================
