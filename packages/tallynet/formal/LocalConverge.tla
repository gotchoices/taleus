----------------------------- MODULE LocalConverge -----------------------------
(***************************************************************************)
(* Local lift L0, the all-honest base (13.48961): payment lift <<A,B,C,D>> *)
(* (payer A, payee D), the payee the ONLY voter (Voters = {D},             *)
(* CommitNeed = VoidNeed = 1, commit-wins — the PayeeEquiv/SilenceConverge *)
(* base), everyone honest and reachable (Crashed = {}; silence is purely a *)
(* schedule, BFS covers every one).  Clock LIVE: Expire (1) < TimeLimit    *)
(* (2), Grace = 0, so the release window opens and the un-clock-guarded    *)
(* Vote can still land after it — the commit-before-release path, the      *)
(* release-before-commit path AND the in-flight race (release signed, the  *)
(* commit then ratifying the edge with no value moving) are all reachable. *)
(* SeekFirst = FALSE (the free ordering; the SeekFirst = TRUE leg is       *)
(* scratch-LocalSeek.cfg over this same module, adding SeekOrderedL).      *)
(*                                                                         *)
(* Expected (checked): the holding set HOLDS — every tally's value is a    *)
(* function of (edge status, release presence) alone (ConvergesL), the     *)
(* ledger is append-only and consistent, release and ratification never    *)
(* share a tally, every release is the receiver's, and the clean           *)
(* all-committed-no-release ending leaves nobody short.  The L0 weakness   *)
(* — an honest intermediary short after the race — IS reachable here (no   *)
(* break needed, just skew): scratch-LocalRaceProbe / scratch-LocalStrand- *)
(* Probe witness it; the committed run deliberately does NOT forbid it     *)
(* (mixed resting states are the finding, not a violation — see            *)
(* SettledNoHonestShortL's comment).                                       *)
(*                                                                         *)
(* NOTE (carried from PayeeEquiv): under the sole-voter rule one NC alone  *)
(* void-locks a holder; with an HONEST payee (one vote face ever) the      *)
(* NC-before-C transient cannot arise.  Do not port these constants to a   *)
(* byzantine-payee config without re-reading PayeeEquiv.tla's NOTE.        *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins discipline + live SignRelease).  Run    *)
(* from packages/tallynet/formal/:                                         *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalConverge.tla    *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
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
TimeLimitValue == 2
ExpireValue    == 1                \* Expire + Grace <= TimeLimit: window open
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE        \* the equivocation layer stays dead in L0
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only (the payee->payer direct channel is ON here — broadcast
   Push over MsgEdges includes PolyClosing; the channel-off leg is
   LocalDirectOff). *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

==============================================================================
