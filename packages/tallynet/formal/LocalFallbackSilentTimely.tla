----------------------- MODULE LocalFallbackSilentTimely -----------------------
(***************************************************************************)
(* 13.48972 fallback study, ONE DARK RELAY under the TIMELY DUTY WRAPPER:  *)
(* the RULE 5 FALLBACK (seek-then-sign) release on <<A,B,C,D,E>> (payer A, *)
(* payee E the sole voter, 1/1, commit-wins), Crashed = {D} (the relay a   *)
(* seat from the payee MAY crash — CrashL is a TNext disjunct here, the    *)
(* one addition over LocalFallbackTimely's wrapper), SeekFallback TRUE /   *)
(* SeekFirst FALSE, Expire 1 + Grace 0, DELIVERY BOUND armed (DelayBound   *)
(* TRUE; NetGC FALSE, required under the bound).                           *)
(*                                                                         *)
(* THE QUESTION (Q2's timely leg + Q1's geometry finding): with the dark   *)
(* relay's silence contained by the duties and the bound, does the         *)
(* Step >= Delay + 1 threshold still hold?  NO — THE THRESHOLD IS          *)
(* GEOMETRY-DEPENDENT: deadlines count TALLY positions (PositionL — the    *)
(* hops a tally sits from the payee along the route), but the commit       *)
(* proof walks the MESSAGE ring, and with D dark it must DETOUR payee-ward *)
(* over the closing link: E -> A -> B -> C is 3 message hops against C's   *)
(* 2-position deadline, so C needs Expire + 3*Delay < Expire + 2*Step,     *)
(* i.e. Step >= (3*Delay + 1) / 2:                                         *)
(*   - at Delay 1 that coincides with the intact-route Step 2 (the green   *)
(*     cfg: proof at C by tick 4 < deadline 5);                            *)
(*   - at Delay 2 it needs Step 4, and the naive Delay + 1 (= Step 3) has  *)
(*     a witness: C's deadline 1 + 2*3 = 7 equals the detoured proof's     *)
(*     arrival 1 + 3*2 = 7 — same-tick, the sign can win                   *)
(*     (scratch-LocalFallbackSilentTimelyDetour.cfg).                      *)
(*                                                                         *)
(* WRAPPER: LocalFallbackTimely's three duties and seek-arm fix VERBATIM   *)
(* (mirrored BY HAND — TLC configs cannot include), plus CrashL(n) as a    *)
(* TNext disjunct (an LNext disjunct verbatim, so the restriction          *)
(* argument is unchanged: every TSpec behaviour is an LSpec behaviour;     *)
(* greens are claims about DUTY-COMPLIANT TIMELY schedules only, and any   *)
(* violation is a genuine LSpec state).  The duties read CURRENT down:     *)
(* a crashed node owes nothing (DutyOpenT / SyncedT exempt it), exactly    *)
(* as the delivery bound exempts messages to down destinations.  The       *)
(* THREE-DUTY caveat and the no-spurious-deadlock argument are             *)
(* LocalFallbackTimely's header, unchanged by the crash disjunct (a        *)
(* blocked TickT never needs CrashL to discharge).                         *)
(*                                                                         *)
(* Cfgs (values below; every cfg mirrors the CONSTANTS by hand):           *)
(*   - LocalFallbackSilentTimely.cfg (committed GREEN, Step 2 / Delay 1 /  *)
(*     TimeLimit 7 >= the payer-side deadline 1 + 3*2): the                *)
(*     LocalFallbackDelay holding set + StampBackedL + ProbeNoStrandL      *)
(*     POSITIVE + the three one-dark probes (redeclared below from         *)
(*     LocalFallbackSilent) ALL POSITIVE — around one dark relay, on       *)
(*     timely schedules at the detour-corrected threshold, even the dark   *)
(*     party's DIRECT partner ends whole and nobody is stuck past the      *)
(*     outcome's arrival.                                                  *)
(*   - scratch-LocalFallbackSilentTimelyRace.cfg (Step 1 / Delay 1 /       *)
(*     TimeLimit 4): ProbeNoStrandL VIOLATED (threshold - 1, the intact    *)
(*     race — doubles as the green's sharpest non-vacuity).                *)
(*   - scratch-LocalFallbackSilentTimelyDetour.cfg (Step 3 / Delay 2 /     *)
(*     TimeLimit 7): ProbeNoStrandL VIOLATED — the geometry finding.       *)
(*     WITNESS CFG: TimeLimit 7 < the payer-side deadline 10, so the       *)
(*     payer-side window never opens here; that is fine for a violated     *)
(*     probe (the C race sits at 7) and this cfg carries NO green claims.  *)
(*   - scratch-LocalFallbackSilentTimelyRel.cfg / ...Clean.cfg: the        *)
(*     Rel/Clean non-vacuity pair under the green constants               *)
(*     (ProbeNoReleaseL / ProbeNoCleanEndL each VIOLATED) — the tripwire   *)
(*     against a silently-emptied duty space (bin/tlc runs -deadlock, so   *)
(*     a wedged state would be dropped, not reported).                     *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalFallbackSilentTimely.cfg -fpmem 0.5 \          *)
(*       -metadir /var/tmp/tlc/<run> LocalFallbackSilentTimely.tla         *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {}
CrashedValue   == {D}              \* the relay a seat from the payee MAY crash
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

(* Per-cfg values (header): the committed green at the detour-corrected
   threshold; the intact race one Step below; the detour witness where the
   naive Delay + 1 spacing fails past the dark relay. *)
StepGreenValue       == 2
DelayGreenValue      == 1
TimeLimitGreenValue  == 7
StepRaceValue        == 1
DelayRaceValue       == 1
TimeLimitRaceValue   == 4
StepDetourValue      == 3
DelayDetourValue     == 2
TimeLimitDetourValue == 7

(* 13.62 Delay-2 arm — THE detour-penalty green.  At N5 the detour-corrected
   worst seat Step_min = floor((N-2)*Delay/2) + 1 = floor(3*2/2) + 1 = 4 beats
   the naive intact floor Delay + 1 = 3: the Step-3 witness is exactly the
   existing scratch-LocalFallbackSilentTimelyDetour / ...STDetourW (Step 3 /
   Delay 2, ProbeNoStrandL VIOLATED).  The green restores containment at
   Step 4, payer-side deadline 1 + 3*4 = 13 (see the TimeLimit NOTE on the
   cfg — TL 13 is a large space, so simulation is the primary evidence). *)
StepD2Value          == 4
DelayD2Value         == 2
TimeLimitD2Value     == 13

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

--------------------------------------------------------------------------------
(* The timely duty wrapper — LocalFallbackTimely's definitions VERBATIM      *)
(* (mirrored by hand; see that module's header for the full soundness and    *)
(* no-deadlock argument), plus the CrashL disjunct.                          *)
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
           \/ CrashL(n)
    \/ DeliverL
    \/ TickT

TSpec == LInit /\ [][TNext]_varsL

--------------------------------------------------------------------------------
(* The one-dark probes, redeclared from LocalFallbackSilent (same text —     *)
(* TLC configs cannot include across modules).  There they are free-mode     *)
(* WITNESSES (deliberately FALSE); here the committed green checks each one  *)
(* POSITIVE: the duties + the bound + the detour-corrected threshold close   *)
(* all three shapes.                                                         *)
--------------------------------------------------------------------------------

(* C3/C4 — the DIRECT-partner short: C, adjacent to the silence, its
   receive {B,C} released and its balance negative. *)
ProbeNoDirectShortFb ==
    ~(/\ D \in down
      /\ BalL(C) < 0
      /\ HasReleaseL({B, C}))

(* C5 — the REMOTE short: B, two seats from the silence, short with its
   receive {A,B} released. *)
ProbeNoRemoteShortFb ==
    ~(/\ D \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B}))

(* The L0 trap: C answered its giver while its own give sits pending with
   its only releaser dark, past C's receive-deadline, with NO outcome in
   hand (the sharpened genuinely-stuck shape — LocalFallbackSilent header). *)
ProbeNoStuckGiveFb ==
    ~(/\ D \in down
      /\ HasReleaseL({B, C})
      /\ edge[{C, D}] = "pending"
      /\ ~HasReleaseL({C, D})
      /\ Classify(held[C]) = "pending"
      /\ now >= ReleaseTimeL({B, C}))

==============================================================================
