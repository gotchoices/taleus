---------------------------- MODULE LocalFallbackByz ----------------------------
(***************************************************************************)
(* 13.48972 fallback study, ABUSE (Q6): the RULE 5 FALLBACK                *)
(* (seek-then-sign) release on <<A,B,C,D,E>> (payer A, payee E the sole    *)
(* voter, 1/1, commit-wins) with a BYZANTINE RELAY C, everyone reachable   *)
(* (Crashed = {}), FREE schedules (LSpec — the adversary controls          *)
(* scheduling, so no duty wrapper: withholding IS scheduling), Step 1 /    *)
(* Expire 1 + Grace 0 / TimeLimit 4 (deadlines 1/2/3/4 for                 *)
(* {D,E}/{C,D}/{B,C}/{A,B}), NetGC TRUE, delivery unbounded.               *)
(*                                                                         *)
(* THE ATTACKS.  SignRelease / Vote / Finalize are honesty-gated, so a     *)
(* byzantine C simply LACKS them — the committed cfg runs NO byzantine     *)
(* switches: pure withholding (C never signs a release toward its giver    *)
(* B, never finalizes, forwards nothing).  NOTE: C's only promise path is  *)
(* ByzEquivocateL (honest Promise excludes byzantine — not a switch);      *)
(* under commit-wins its NP face is near-inert (only the voter's           *)
(* RefuseVote branch reads it).  The early-release pair arms               *)
(* ByzEarlyRelease (the false "it timed out": C releases its own receive   *)
(* {B,C} with the clock, Classify and seek guards dropped) — self-harm by  *)
(* shape: the signer forfeits its own receipt.                             *)
(*                                                                         *)
(* THE CEILING: UnitRangeA (BalA in -1..1 for everyone, checked) — no      *)
(* single cheat nets more than +1, which is exactly what defaulting on     *)
(* one direct partner (walking away) yields.  The study's claims:          *)
(*   - the withholding receiver's GAIN lands on its DIRECT partner         *)
(*     (ProbeNoByzGainFbL's violation: C = +1 with B = -1, B's receive     *)
(*     {A,B} released, C's receive {B,C} ratified — the walk-away          *)
(*     equivalent, never remote);                                          *)
(*   - CLAIMING to seek is byte-identical to silence in the model (a       *)
(*     claim is cheap talk, no action exists for it) — argued, plus the    *)
(*     C9 record shape: a live withholder and a dark partner leave the     *)
(*     identical record, NOTHING (ProbeNoStuckLiveRefuserFbL's violation:  *)
(*     the payer stuck past its give-tally's own deadline with a LIVE      *)
(*     receiver; B is honest here, which only sharpens C9 — withholding    *)
(*     is scheduling, so the record cannot even tell byzantine refusal     *)
(*     from honest slowness);                                              *)
(*   - the early release is SELF-harm (UnitRangeA green with the switch    *)
(*     armed; ProbeNoByzChitA's violation pins the byz-signed chit         *)
(*     landing).                                                           *)
(* EVIDENCE: honest releases are by-attributed chits (B's and D's          *)
(* signatures prove their cooperation); C's withholding leaves nothing —   *)
(* C9.                                                                     *)
(*                                                                         *)
(* Cfgs (every cfg mirrors the CONSTANTS by hand):                         *)
(*   - LocalFallbackByz.cfg (committed, NO switches): the LocalFallback    *)
(*     holding set + UnitRangeA.                                           *)
(*   - scratch-LocalFallbackByzGain.cfg: ProbeNoByzGainFbL VIOLATED.       *)
(*   - scratch-LocalFallbackByzRefuser.cfg: ProbeNoStuckLiveRefuserFbL     *)
(*     VIOLATED (C9).                                                      *)
(*   - scratch-LocalFallbackByzEarly.cfg (ByzEarlyReleaseOn): the holding  *)
(*     set incl. ReleaseByReceiverL (the byz chit is still                 *)
(*     receiver-signed — its FORM is honest; the LICENCE was missing) +    *)
(*     UnitRangeA, bounded.                                                *)
(*   - scratch-LocalFallbackByzEarlyChit.cfg (ByzEarlyReleaseOn):          *)
(*     ProbeNoByzChitA VIOLATED.                                           *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -config LocalFallbackByz.cfg -fpmem 0.5 \                   *)
(*       -metadir /var/tmp/tlc/<run> LocalFallbackByz.tla                  *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {C}              \* the withholding relay
CrashedValue   == {}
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

(* The early-release cfgs pick ByzEarlyReleaseOn <- ByzEarlyReleaseOnValue
   (Local.tla's switch defaults FALSE — the committed cfg leaves it). *)
ByzEarlyReleaseOnValue == TRUE

(* Pin the linear-route shape: four tally edges, closing link <<E, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

--------------------------------------------------------------------------------
(* The gain witness (deliberately FALSE): the withholding receiver clears    *)
(* EXACTLY the walk-away equivalent, and the loss lands on its DIRECT        *)
(* payer-side partner — C = +1 (its receive {B,C} ratified on the record,    *)
(* its give {C,D} dead), B = -1 (its give {B,C} ratified, its receive        *)
(* {A,B} released).  Reachability sketch (verified by run): E self-releases  *)
(* {D,E} (seek arm, now 0), D seek-releases {C,D}, the clock runs to 4, B    *)
(* deadline-releases {A,B} proof-less, E votes (not clock-gated), the proof  *)
(* travels E -> A -> B, and B — honest, Finalize honesty-gated — finalizes,  *)
(* ratifying {B,C} on the shared record (either endpoint settles it; a       *)
(* proof-holding B is Classify-blocked from releasing, which is why the      *)
(* release must come first).                                                 *)
--------------------------------------------------------------------------------

ProbeNoByzGainFbL ==
    ~(/\ BalA(C) = 1
      /\ BalA(B) = -1
      /\ HasReleaseL({A, B})
      /\ HasOrigL({B, C}))

==============================================================================
