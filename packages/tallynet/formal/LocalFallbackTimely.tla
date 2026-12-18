-------------------------- MODULE LocalFallbackTimely --------------------------
(***************************************************************************)
(* 13.48972 fallback study: the TIMELY DUTY WRAPPER over the RULE 5        *)
(* FALLBACK (seek-then-sign) release — payment lift <<A,B,C,D>> (payer A,  *)
(* payee D the sole voter, 1/1, commit-wins), everyone honest and          *)
(* reachable, SeekFallback TRUE / SeekFirst FALSE, Expire 1 + Grace 0,     *)
(* DELIVERY BOUND armed (DelayBound TRUE, Delay 1; NetGC FALSE, required   *)
(* under the bound).                                                       *)
(*                                                                         *)
(* WHY A WRAPPER.  Over free schedules the fallback shorts an honest       *)
(* relay at EVERY Step and EVERY Delay, bound on or off (the               *)
(* scratch-LocalFallback{,Delay,Wide}Strand / ...SeekShort witnesses):     *)
(* Vote is not clock-gated, Push/Finalize are optional, and the delivery   *)
(* bound stamps a message only once it is SENT — the payee's decision      *)
(* time and every holder's forwarding time stay unbounded, so no deadline  *)
(* spacing outruns a decision that has not happened.  The rule's safety    *)
(* is therefore a claim about DUTY-COMPLIANT TIMELY schedules; TNext       *)
(* restricts LNext to exactly those (THREE duties, as TickT conjuncts):    *)
(*                                                                         *)
(*   1. DECIDE BY EXPIRE: the clock does not leave Expire until the payee  *)
(*      has voted (its C, or its deadline NC).                             *)
(*   2. ANSWER OR SETTLE BY THE DEADLINE: the clock does not pass a        *)
(*      tally's ReleaseTimeL while its receiver's duty is open (DutyOpenT  *)
(*      below).                                                            *)
(*   3. FORWARD PROMPTLY (SyncedT): the clock does not advance while some  *)
(*      live node holds signatures a live peer lacks with no covering      *)
(*      message in flight.                                                 *)
(*                                                                         *)
(* plus the SEEK-ARM FIX: SignReleaseT conjoins                            *)
(* ~\E f : Giver(f) = n /\ HasOrigL(f) — a receiver whose own give is      *)
(* RATIFIED ON ITS OWN SHARED RECORD produces/awaits the commit instead    *)
(* of signing away its receipt.  The committed-give seek short            *)
(* (ProbeNoSeekCommitShortL, timing-free, reachable at now = 0 in free     *)
(* mode) is the finding this guard answers; the guard reads HasOrigL, NOT  *)
(* edge = "commit" — a released-then-committed give is value-dead and      *)
(* must leave the receive releasable.  A FOURTH duty (apply what you       *)
(* hold — Finalize is optional here) is examined only in                   *)
(* LocalFallbackLate: the greens here are THREE-DUTY claims, and the       *)
(* Step-1 race witness below relies on vote-without-finalize.              *)
(*                                                                         *)
(* SOUNDNESS (LocalBreakSilentWitness's restriction argument, inverted     *)
(* use): every TNext disjunct implies an LNext disjunct — SignReleaseT     *)
(* and TickT only ADD conjuncts, the rest are LNext disjuncts verbatim,    *)
(* and the dropped disjuncts (byz, carry, confirm, lift2, Drop,            *)
(* AttachRecovery, RefuseVote, HonestRefuse, Crash) are structurally dead  *)
(* under these constants anyway.  With the same LInit,                     *)
(* [TNext]_varsL => [LNext]_varsL: every TSpec behaviour is an LSpec       *)
(* behaviour.  A GREEN invariant is therefore a claim about the            *)
(* duty-compliant timely schedules ONLY (say so in every verdict); any     *)
(* violation found is a genuine LSpec state.  NO SPURIOUS DEADLOCK: when   *)
(* a TickT conjunct blocks, a discharging action is enabled — duty 1: the  *)
(* payee's VoteL (promise set complete) or DeadlineVoteL (now >= Expire);  *)
(* duty 2: that tally's SignReleaseT (deadline arm open, Classify          *)
(* pending, own-give-orig conjunct = DutyOpenT's own last conjunct), or    *)
(* its receiver's FinalizeL once the outcome lands; duty 3: PushL of the   *)
(* lacking set (its message is exactly held[n], which covers); and the     *)
(* stamp guard inherited from TickL: DeliverL (StampBackedL).              *)
(*                                                                         *)
(* THE THRESHOLD (hand-derived, verified by run): deadlines fall at        *)
(* Expire + Grace + PositionL(e) * Step, the proof walks one tally hop     *)
(* per Delay, and same-tick action order is free, so the intact route      *)
(* needs a STRICT beat — Step >= Delay + 1:                                *)
(*   - LocalFallbackTimely.cfg (Step 2 = Delay + 1, TimeLimit 5 covers     *)
(*     the payer-side deadline 1 + 2*2): the LocalFallbackDelay holding    *)
(*     set plus ProbeNoStrandL AS A POSITIVE INVARIANT — no honest strand  *)
(*     on timely schedules at the threshold.                               *)
(*   - scratch-LocalFallbackTimelyRace.cfg (Step 1 = Delay, TimeLimit 3):  *)
(*     ProbeNoStrandL VIOLATED — the payee votes at Expire WITHOUT         *)
(*     finalizing, the sync duty puts the proof in flight, and delivery    *)
(*     shares the tick with C's deadline (2) — the sign wins               *)
(*     (threshold − 1; doubles as the green's sharpest non-vacuity; the    *)
(*     same race also lands at B, deadline 3).                             *)
(*   - scratch-LocalFallbackTimelyRel.cfg / ...Clean.cfg: ProbeNoReleaseL  *)
(*     / ProbeNoCleanEndL each VIOLATED under the green constants          *)
(*     (vacuity guards: releases and the clean ending both reachable).     *)
(* A DARK RELAY BENDS THE THRESHOLD GEOMETRICALLY — that leg is            *)
(* LocalFallbackSilentTimely (N5 detour witness).                          *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalFallbackTimely.cfg -fpmem 0.5 \                *)
(*       -metadir /var/tmp/tlc/<run> LocalFallbackTimely.tla               *)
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
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == FALSE                \* REQUIRED off under DelayBound
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)
SeekFallbackValue == TRUE
DelayBoundValue == TRUE
DelayValue      == 1

(* Per-cfg values: the committed green at the threshold Step = Delay + 1
   (TimeLimit covers the payer-side deadline 1 + 0 + 2*2 = 5 — the clock
   horizon rule, Local.tla ReleaseTimeL NOTE); the race witness one Step
   below (deadlines 1/2/3, TimeLimit 3). *)
StepGreenValue      == 2
TimeLimitGreenValue == 5
StepShortValue      == 1
TimeLimitShortValue == 3

(* 13.62 Delay-2 arm.  At N4 the detour penalty vanishes — the detour and the
   short path are both 2 hops (closing link <<D,A>> is one hop, so E->A... has
   no analogue here; a one-dark N4 reduces to the intact bound, argued in the
   finding, not a separate cfg), so the worst-seat Step_min is still the intact
   floor Delay + 1 = 3.  Green at Step 3 (payer-side deadline 1 + 2*3 = 7); the
   race witness one Step below at Step 2 = Delay (same-tick: {B,C} deadline
   1 + 1*2 = 3 ties the 1-hop proof arrival 1 + 1*2 = 3, TimeLimit 4 reaches
   both deadlines 3/5). *)
StepD2Value          == 3
DelayD2Value         == 2
TimeLimitD2Value     == 7
StepRaceD2Value      == 2
TimeLimitRaceD2Value == 4

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The timely duty wrapper (restriction-only — header SOUNDNESS).           *)
--------------------------------------------------------------------------------

(* The seek-arm fix (header): no release while the signer's own give is
   ratified on the record. *)
SignReleaseT(n) ==
    /\ SignRelease(n)
    /\ ~\E f \in TallyEdges : Giver(f) = n /\ HasOrigL(f)

(* Receiver(e)'s duty on e is OPEN: live, tally pending and unreleased, no
   outcome in hand, own give not ratified on the record.  Each conjunct
   turning false is a discharge the duty rider (TickT) waits for; the
   own-give-orig conjunct both closes the duty and (SignReleaseT) bars the
   release — from there the duty rides on the proof's arrival, which the
   sync duty and the delivery bound force. *)
DutyOpenT(e) ==
    /\ Receiver(e) \notin down
    /\ edge[e] = "pending"
    /\ ~HasReleaseL(e)
    /\ Classify(held[Receiver(e)]) = "pending"
    /\ ~\E f \in TallyEdges : Giver(f) = Receiver(e) /\ HasOrigL(f)

(* Forward promptly: before the clock moves, everything a live node holds
   is at each live peer or covered by a message in flight to it (PushL's
   message is exactly held[n], so one push per lacking peer discharges). *)
SyncedT ==
    \A n \in Nodes \ down : \A m \in Peers(n) \ down :
        \/ held[n] \subseteq held[m]
        \/ \E msg \in BagToSet(net) : msg.to = m /\ held[n] \subseteq msg.sigs

(* The clock moves only duty-clean (the three duties, header). *)
TickT ==
    /\ TickL
    /\ (now >= Expire => HasVoteFace(Payee))
    /\ \A e \in TallyEdges : DutyOpenT(e) => now < ReleaseTimeL(e)
    /\ SyncedT

TNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ SignReleaseT(n)
    \/ DeliverL
    \/ TickT

TSpec == LInit /\ [][TNext]_varsL

==============================================================================
