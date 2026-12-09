----------------------------- MODULE LocalFallback -----------------------------
(***************************************************************************)
(* Local lift L0 with the RULE 5 FALLBACK release (13.4897): the           *)
(* seek-then-sign behaviour over the LocalConverge constants — payment     *)
(* lift <<A,B,C,D>> (payer A, payee D the sole voter, 1/1, commit-wins),   *)
(* everyone honest and reachable (Crashed = {}), recovery (equivocation)   *)
(* layer disarmed.  SeekFallback = TRUE with SeekFirst = FALSE (the modes  *)
(* are exclusive — the seek is intrinsic to the fallback gate; Local.tla's *)
(* ASSUME rejects both at once), Step = 1, Grace = 0.                      *)
(*                                                                         *)
(* CLOCK HORIZON: TimeLimit is raised from LocalConverge's 2 to 3 so the   *)
(* clock covers the payer-side deadline — positions 0/1/2 for              *)
(* {C,D}/{B,C}/{A,B}, deadlines Expire + Grace + position * Step =         *)
(* 1/2/3 <= TimeLimit.  A lower limit would leave the late windows closed  *)
(* and the config silently testing nothing (Local.tla ReleaseTimeL NOTE).  *)
(*                                                                         *)
(* Expected (checked): the FULL LocalConverge L0 holding set HOLDS         *)
(* unchanged — per-edge value a function of (edge status, release          *)
(* presence) alone, ledger append-only and consistent, release and         *)
(* ratification exclusive, every release the receiver's, clean ending      *)
(* leaves nobody short.  SeekOrderedL is deliberately NOT checked: the     *)
(* deadline arm signs with the receiver's own give still pending — that    *)
(* path is the behaviour under test, witnessed by                          *)
(* ProbeNoPrematureReleaseL's violation.  Probes (each deliberately FALSE, *)
(* -simulate over this module): scratch-LocalFallbackReleaseProbe          *)
(* (ProbeNoFallbackReleaseL — a release fires at all),                     *)
(* scratch-LocalFallbackPrematureProbe (ProbeNoPrematureReleaseL — the     *)
(* deadline arm), scratch-LocalFallbackLateSeekProbe                       *)
(* (ProbeNoLateSeekReleaseL — the seek arm before the deadline).  The      *)
(* off-mode pin FallbackOffInertL runs over LocalConverge.tla              *)
(* (scratch-LocalFallbackOff.cfg).                                         *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalFallback.tla    *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 3                \* covers the payer-side deadline (header)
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

(* The 13.4897 switches (overridable definitions in Local.tla). *)
StepValue         == 1
SeekFallbackValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
