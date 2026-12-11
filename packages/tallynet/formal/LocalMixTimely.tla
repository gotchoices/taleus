---------------------------- MODULE LocalMixTimely -----------------------------
(***************************************************************************)
(* 13.603: THE LEADING MIX UNDER THE KEPT ASSUMPTIONS — LocalFallbackTimely *)
(* (the three-duty timely wrapper, seek-arm fix, delivery bound, Step =    *)
(* Delay + 1) with the RECOVERY LAYER ARMED, everyone honest.  Payment     *)
(* route <<A, B, C, D>> (payer A, payee D the sole voter), SeekFallback    *)
(* TRUE / SeekFirst FALSE, DelayBound TRUE / Delay 1 / NetGC FALSE         *)
(* (required under the bound), Step 2, TimeLimit 5 (payer-side deadline    *)
(* 1 + 0 + 2*2).                                                           *)
(*                                                                         *)
(* THE QUESTION (study Q1): with the assumptions kept — the payee decides  *)
(* by the expiry (duty 1), partners answer within their limits (duty 2),   *)
(* facts are forwarded (duty 3), messages arrive within Delay (the bound)  *)
(* — does ARMING recovery beside the release disturb anything, and does    *)
(* any honest party end short?  Expected: NO —                             *)
(*   - RecovInertL: with an honest sole voter no vote ever has two faces   *)
(*     (Settlement's Sign guard), so Equivs = {} forever, HasProof never   *)
(*     holds, and AttachRecoveryL is STRUCTURALLY DEAD — armed changes     *)
(*     nothing.  (The raw-spec complete proof of this inertness at 3       *)
(*     parties is LocalMix3Honest.cfg; here it is checked over the timely  *)
(*     slice at 4.)                                                        *)
(*   - FallbackContainmentA and NeverStuckShortRestA (Local.tla 13.603):   *)
(*     the fallback-rest containment and the audit-shaped stuck-short      *)
(*     test in its REST form, both as POSITIVE invariants — on             *)
(*     duty-compliant timely schedules nobody is short at any rest         *)
(*     (ProbeNoStrandL positive, the 13.48972 threshold green, re-checked  *)
(*     with recovery armed).  The ONE-STEP NeverStuckShortMixA is NOT      *)
(*     positive even here: the instant the payee ratifies its receive,     *)
(*     the relay one step toward the payer is "short" with its commit      *)
(*     proof still one DeliverL away — the in-flight transient, measured   *)
(*     13.603 (13-state trace, findings/leading-mix.md).  The duties bound *)
(*     the transient; they cannot abolish it.                              *)
(*                                                                         *)
(* SOUNDNESS (restriction-only, the LocalFallbackTimely argument           *)
(* unchanged): every TNext disjunct implies an LNext disjunct — TNext is   *)
(* copied verbatim from LocalFallbackTimely, and the one LNext disjunct    *)
(* newly armed by RecoveryEnabled = TRUE (AttachRecoveryL) is structurally *)
(* dead under these constants (no equivocation can exist), so dropping it  *)
(* from TNext loses no enabled action.  Every TSpec behaviour is an LSpec  *)
(* behaviour; greens are claims about duty-compliant timely schedules      *)
(* ONLY.  NO SPURIOUS DEADLOCK: LocalFallbackTimely's discharge argument   *)
(* applies verbatim.  Non-vacuity: scratch-LocalMixTimelyRel.cfg /         *)
(* ...Clean.cfg (ProbeNoReleaseL / ProbeNoCleanEndL each VIOLATED).        *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalMixTimely.cfg -fpmem 0.5 \                     *)
(*       -metadir /var/tmp/tlc/<run> LocalMixTimely.tla                    *)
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
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE       \* ARMED — and structurally dead (header)
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE         \* the modes are exclusive (Local ASSUME)
SeekFallbackValue == TRUE
DelayBoundValue == TRUE
DelayValue      == 1

(* The threshold green: Step = Delay + 1, TimeLimit covers the payer-side
   deadline 1 + 0 + 2*2 = 5 (the clock horizon rule, ReleaseTimeL NOTE). *)
StepValue      == 2
TimeLimitValue == 5

(* ----- 13.6335 leading-mix RE-CHECK switch overrides (Local.tla defaults
   all FALSE; each armed only by its own scratch-*Carry cfg — definitions
   only, the 13.603 byte-identity argument verbatim).  On the timely leg
   GiveCommittedBlocksRelease is already implied by SignReleaseT's own
   give-guard, so arming it here is a consistency belt-and-braces; the
   proof-carry (ChitCarriesProof) and the payee-self-release block
   (PayeeNeverReleases) are the pieces this leg actually re-measures. ----- *)
GiveCommittedBlocksReleaseValue == TRUE
ChitCarriesProofValue           == TRUE
PayeeNeverReleasesValue         == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The timely duty wrapper — LocalFallbackTimely's, verbatim (restriction-  *)
(* only; header SOUNDNESS).                                                 *)
--------------------------------------------------------------------------------

(* The seek-arm fix: no release while the signer's own give is ratified on
   the record. *)
SignReleaseT(n) ==
    /\ SignRelease(n)
    /\ ~\E f \in TallyEdges : Giver(f) = n /\ HasOrigL(f)

(* Receiver(e)'s duty on e is OPEN: live, tally pending and unreleased, no
   outcome in hand, own give not ratified on the record. *)
DutyOpenT(e) ==
    /\ Receiver(e) \notin down
    /\ edge[e] = "pending"
    /\ ~HasReleaseL(e)
    /\ Classify(held[Receiver(e)]) = "pending"
    /\ ~\E f \in TallyEdges : Giver(f) = Receiver(e) /\ HasOrigL(f)

(* Forward promptly: before the clock moves, everything a live node holds
   is at each live peer or covered by a message in flight to it. *)
SyncedT ==
    \A n \in Nodes \ down : \A m \in Peers(n) \ down :
        \/ held[n] \subseteq held[m]
        \/ \E msg \in BagToSet(net) : msg.to = m /\ held[n] \subseteq msg.sigs

(* The clock moves only duty-clean (the three duties). *)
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

--------------------------------------------------------------------------------
(* 13.606: the R-repair duty wrapper.  TNext with ReassertCommitL added —   *)
(* re-asserting is not a duty violation, and leaving the action OUT would   *)
(* close the reassert window BY CONSTRUCTION, making the repair-timely      *)
(* question vacuous.  Restriction-only soundness is preserved: every TNextR *)
(* disjunct implies an LNext disjunct (ReassertCommitL is one, armed by     *)
(* LateRanking = "repair").  The QUESTION the repair cfg asks: do the kept  *)
(* duties ever OPEN the window at all?  ReassertCommitL needs a release and *)
(* a commit on ONE tally; duty-kept delivery (Delay 1 < Step 2) lands the   *)
(* deciding commit at every receiver before its per-position deadline, so   *)
(* the expected answer is NO — NoReassertL POSITIVE in                      *)
(* LocalMixTimelyRepair.cfg, meaning the final-vs-repair choice is          *)
(* invisible while the assumptions hold.  A violation would be the finding  *)
(* that the window opens even under the duties.  Used only by that cfg; no  *)
(* pre-existing cfg names TNextR/TSpecR (definitions only).                 *)
--------------------------------------------------------------------------------

LateRankingRepairValue == "repair"

TNextR == TNext \/ \E n \in Nodes : ReassertCommitL(n)

TSpecR == LInit /\ [][TNextR]_varsL

--------------------------------------------------------------------------------
(* 13.64: the partition-unwind duty wrapper.  TNext with the L2b             *)
(* confirmation layer (SignConfirm / PushConfL / DeliverConfL, armed by      *)
(* ConfirmRace = "L2b") and the release-triggered reversal                   *)
(* (ReverseOnRelease, armed by ReleaseTriggeredReversal) added.             *)
(* Restriction-only soundness is preserved (the TNextR precedent above):     *)
(* every TNextU disjunct implies an LNext disjunct, so every TSpecU          *)
(* behaviour is an LSpec behaviour; greens are claims about duty-compliant   *)
(* timely schedules ONLY.  The wave is NOT structurally dead on this leg —   *)
(* a receiver may release a VOID tally past its deadline inside the duty     *)
(* space (no duty holds the clock for a voided edge;                         *)
(* scratch-LocalMixTimelyRel witnesses duty-space releases), so leaving      *)
(* ReverseOnRelease out would deaden the wave BY CONSTRUCTION and make the   *)
(* timely question vacuous.  The EXPECTED verdict is still all green: under  *)
(* the duties commits beat every release deadline, so no VALUE-LIVE release  *)
(* exists — the wave runs only over void/released tallies and moves no       *)
(* value (ContributionA is already none there), and the payee ships on the   *)
(* confirmation.  Used only by scratch-LocalMixTimelyUnwind*.cfg; no         *)
(* pre-existing cfg names any of these (definitions only).                   *)
--------------------------------------------------------------------------------

ReleaseTriggeredReversalValue == TRUE

ConfirmRaceL2bValue == "L2b"

TNextU == TNext
          \/ SignConfirm
          \/ DeliverConfL
          \/ \E n \in Nodes : PushConfL(n) \/ ReverseOnRelease(n)

TSpecU == LInit /\ [][TNextU]_varsL

==============================================================================
