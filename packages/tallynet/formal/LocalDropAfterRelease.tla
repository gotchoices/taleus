------------------------ MODULE LocalDropAfterRelease -------------------------
(***************************************************************************)
(* Local lift L0, PARTIAL FAILURE around a release (13.48961): payment     *)
(* lift <<A,B,C,D>> (payer A, payee D, sole voter D, 1/1, commit-wins),    *)
(* Crashed = {B} — the party that both SIGNS a release (as receiver of     *)
(* {A,B}) and GETS one (as giver of {B,C}) may go dark at any point        *)
(* around either event.  Clock live (Expire 1 + Grace 0 < TimeLimit 2),    *)
(* SeekFirst = FALSE, recovery layer disarmed.                             *)
(*                                                                         *)
(* The two orderings under test (witnessed, not forbidden):                *)
(*   ProbeNoFreedThenDarkDR — B is FREED on its give first (C signs the    *)
(*     {B,C} release), then goes dark: A's tally {A,B} is now              *)
(*     unreleasable FOREVER — only B's signature could release it          *)
(*     (ReleaseByReceiverL) and down is permanent.  B walked away whole;   *)
(*     the lock lands one seat payer-side, on A.                           *)
(*   ProbeNoSignedThenDarkDR — the mirror: B SIGNS {A,B}'s release first   *)
(*     (freeing A), then goes dark before its own give {B,C} is dealt      *)
(*     with.  In L0 nothing "passes on": the release B signed helps only   *)
(*     A, and B's own give stays with C — but C is ALIVE and is {B,C}'s    *)
(*     receiver, so C can still release it on its own.  The A-side         *)
(*     stranding above is the unrepairable one; this mirror is             *)
(*     repairable — the asymmetry that foreshadows L1's carried release.   *)
(*                                                                         *)
(* MODELLING BOUNDARY (state honestly in README): rel is a shared          *)
(* per-tally record — "receiver signs the release then crashes BEFORE the  *)
(* giver sees it" is not representable; the signature and its visibility   *)
(* to both endpoints are one atomic step.  What IS explored: every         *)
(* ordering of sign/crash/finalise across DIFFERENT tallies.               *)
(*                                                                         *)
(* Expected (checked): the generic L0 holding set HOLDS; both probes       *)
(* VIOLATED from their scratch cfgs.                                       *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                    *)
(*       LocalDropAfterRelease.tla                                         *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {B}              \* the releaser/released party may go dark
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

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Vacuity/witness probes (deliberately FALSE, scratch .cfgs, -simulate). *)

(* Freed-then-dark: C released B's give {B,C}; B went dark; A's tally {A,B}
   sits pending, unreleased, window open — and only the dark B could ever
   sign it.  A is locked for good through no act of its own. *)
ProbeNoFreedThenDarkDR ==
    ~(/\ HasReleaseL({B, C})
      /\ B \in down
      /\ edge[{A, B}] = "pending"
      /\ ~HasReleaseL({A, B})
      /\ now >= Expire + Grace)

(* Signed-then-dark, the repairable mirror: B signed {A,B}'s release (A is
   freed), went dark, its own give {B,C} still pending and unreleased — but
   {B,C}'s receiver C is alive, so the lock is not permanent (C's own
   SignRelease stays enabled; the committed run's holding set covers the
   state either way). *)
ProbeNoSignedThenDarkDR ==
    ~(/\ HasReleaseL({A, B})
      /\ B \in down
      /\ edge[{B, C}] = "pending"
      /\ ~HasReleaseL({B, C}))

==============================================================================
