--------------------------- MODULE LocalFallbackLate ---------------------------
(***************************************************************************)
(* 13.48972 fallback study, THE LATE COMMIT (Q4): the RULE 5 FALLBACK      *)
(* (seek-then-sign) release on <<A,B,C,D>> (payer A, payee D the sole      *)
(* voter, 1/1, commit-wins) under the timely duty wrapper WITH THE PAYEE'S *)
(* DUTIES DROPPED — the payee is the breaching party here: it may withhold *)
(* its vote past Expire (duty 1 gone) and it owes nothing on its own       *)
(* receive-tally (its seat is EXEMPT from duty 2).  Everyone else keeps    *)
(* every duty, the delivery bound is armed (Delay 1; NetGC FALSE), and     *)
(* Step 2 = Delay + 1 holds the intact-route threshold — so whatever harm  *)
(* appears is the LATE COMMIT's, not a spacing or scheduling artefact.     *)
(*                                                                         *)
(* WHY THE EXEMPTION (both arms).  DutyOpenT's own-give-orig conjunct is   *)
(* vacuously TRUE for the payee (it gives on nothing), and the payee's     *)
(* receive sits at position 0 (deadline = Expire): with duty 2 over ALL    *)
(* edges the clock could not pass Expire until the payee voted or          *)
(* self-released its receive — and a self-released receive never origs,    *)
(* so a commit could never land late and the whole question would be       *)
(* modelled away.  Dropping the payee's vote duty AND its receive-tally    *)
(* duty is exactly "the payee breaches its timeliness duties"; the         *)
(* wrapper stays restriction-only (TNext still only strengthens LNext), so *)
(* greens are claims about schedules where EVERYONE BUT THE PAYEE is       *)
(* duty-compliant, and any violation is a genuine LSpec state.             *)
(*                                                                         *)
(* THE FOURTH DUTY (ApplyDuty — "apply what you hold").  Under the three   *)
(* duties alone the strand lands one seat BEYOND the payee's adjacent      *)
(* partner: D withholds to tick 3, votes AND finalizes there — the {C,D}   *)
(* orig closes C's duty via the own-give-orig conjunct WITHOUT C           *)
(* releasing; the proof reaches C at 4 (sync + Delay 1) and C — Finalize   *)
(* being optional — sits on it unapplied, so {B,C} never origs on the      *)
(* record; the tick 4 -> 5 sync puts C's set in flight to B, but at B's    *)
(* deadline 5 B is still proof-less with no orig on {B,C}, and duty 2      *)
(* forces B's release of {A,B}; the proof then lands, C finalizes, {B,C}   *)
(* origs -> B = -1 with its receive released                               *)
(* (scratch-LocalFallbackLateSlack.cfg, ApplyDuty off).  FinalizedT below  *)
(* closes that hole: the clock does not move while a live node holds an    *)
(* outcome its decision has not applied (Finalize discharges              *)
(* pending -> settled, Refinalize discharges void -> commit under          *)
(* commit-wins; restriction-only, so still sound).  With it, {B,C} origs   *)
(* at 4 and B's SignReleaseT own-give-orig guard blocks B's release at 5.  *)
(* NOTE: the fourth duty is examined ONLY here — LocalFallbackTimely /     *)
(* LocalFallbackSilentTimely remain deliberately THREE-duty claims (their  *)
(* race witnesses rely on vote-without-finalize; under all four duties     *)
(* the intact threshold would shift, roughly to Step >= Delay).            *)
(*                                                                         *)
(* Cfgs (every cfg mirrors the CONSTANTS by hand):                         *)
(*   - LocalFallbackLate.cfg (committed GREEN, ApplyDuty TRUE — the        *)
(*     default): the LocalFallbackDelay holding set + StampBackedL +       *)
(*     LateStrandContainedL — the duty-forced release wave contains the    *)
(*     late commit's harm to C, the withholding payee's payer-side DIRECT  *)
(*     partner; everyone else ends whole.  (Why not BalL(B) >= 0 as the    *)
(*     green: that fails on the ordinary commit-order healing transient —  *)
(*     {B,C} origs before {A,B} does and B sits at -1 mid-heal with        *)
(*     nothing released anywhere.  The committed green is the strand       *)
(*     SHAPE, excluded everywhere but C.)                                  *)
(*   - scratch-LocalFallbackLateShort.cfg (ApplyDuty TRUE):                *)
(*     ProbeNoStrandL VIOLATED at C — Q4's witness: D withholds past C's   *)
(*     deadline 3, duty 2 forces C's release of {B,C}, D then votes +      *)
(*     finalizes, {C,D} origs (never released — D's seat is exempt and C   *)
(*     is its GIVER) -> C = -1 with its receive released.  Adjacency is    *)
(*     read off the trace: C is the payee's direct payer-side partner.     *)
(*   - scratch-LocalFallbackLateSlack.cfg (ApplyDuty <- ApplyDutyOffValue  *)
(*     = FALSE): LateStrandContainedL VIOLATED at B — without the apply    *)
(*     duty the harm lands one seat further (the trace above).  The        *)
(*     C-short is ALSO still reachable there, so the cfg checks            *)
(*     LateStrandContainedL (which excludes C), isolating the B-strand.    *)
(*   - scratch-LocalFallbackLateRel.cfg / ...Clean.cfg: the Rel/Clean      *)
(*     non-vacuity pair under the green constants (ProbeNoReleaseL /       *)
(*     ProbeNoCleanEndL each VIOLATED) — the tripwire against a            *)
(*     silently-emptied duty space (bin/tlc runs -deadlock).               *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalFallbackLate.cfg -fpmem 0.5 \                  *)
(*       -metadir /var/tmp/tlc/<run> LocalFallbackLate.tla                 *)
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
TimeLimitValue == 5                \* covers the payer-side deadline 1 + 2*2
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
StepValue         == 2             \* the intact-route threshold (Delay + 1)
DelayBoundValue == TRUE
DelayValue      == 1

(* The fourth duty's switch: TRUE by default (the committed green and the
   C-short witness run with all four duties); the slack cfg overrides it
   off to show the strand landing one seat further. *)
ApplyDuty         == TRUE
ApplyDutyOffValue == FALSE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

--------------------------------------------------------------------------------
(* The late-payee duty wrapper — LocalFallbackTimely's definitions mirrored  *)
(* by hand, with the payee's two duties dropped and the fourth duty added    *)
(* (header).                                                                 *)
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

(* The FOURTH duty (header): every live node's decision has applied the
   outcome it holds — Finalize discharges pending -> settled, Refinalize
   discharges void -> commit (commit-wins). *)
FinalizedT ==
    \A n \in Nodes \ down :
        Classify(held[n]) = "pending" \/ decision[n] = Classify(held[n])

(* The clock moves only duty-clean — with the payee's seats EXEMPT: no
   vote-by-Expire conjunct, and duty 2 skips the tally the payee receives
   on (header WHY THE EXEMPTION). *)
TickT ==
    /\ TickL
    /\ \A e \in TallyEdges :
           (Receiver(e) # Payee /\ DutyOpenT(e)) => now < ReleaseTimeL(e)
    /\ SyncedT
    /\ (ApplyDuty => FinalizedT)

TNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v) \/ DeadlineVoteL(v)
    \/ \E n \in Nodes :
           PushL(n) \/ FinalizeL(n) \/ RefinalizeL(n) \/ SignReleaseT(n)
    \/ DeliverL
    \/ TickT

TSpec == LInit /\ [][TNext]_varsL

--------------------------------------------------------------------------------
(* The committed green: the strand shape (ProbeNoStrandL's body) excluded    *)
(* everywhere but C — the late commit's harm is contained to the             *)
(* withholding payee's payer-side direct partner.                            *)
--------------------------------------------------------------------------------

LateStrandContainedL ==
    \A n \in Honest \ {C} :
        ~(/\ Intended(n) >= 0
          /\ BalL(n) < 0
          /\ \E e \in TallyEdges : n = Receiver(e) /\ HasReleaseL(e))

==============================================================================
