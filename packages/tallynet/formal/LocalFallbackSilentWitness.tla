----------------------- MODULE LocalFallbackSilentWitness -----------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackSilent's ProbeNoRemoteShortFb — a    *)
(* scratch-only module, never a verdict carrier (the                       *)
(* LocalBreakSilentWitness technique, same shape one layer up: the RULE 5  *)
(* FALLBACK release, Step 1 / TimeLimit 4).  The remote-short ending needs *)
(* a long ordered run: every promise relayed to the payee E, the clock run *)
(* out to B's OWN per-position deadline 4 (= Expire + 3 * Step) with       *)
(* NOBODY voting, B's deadline-arm release on its receive {A,B}, then E's  *)
(* vote, the proof travelling to C, C ratifying {B,C}, and D going dark —  *)
(* depth ~25.  A uniform random walk rarely hits it (600,000 traces at     *)
(* depth 40 and 200,000 at depth 80 over LocalFallbackSilent, no hit).     *)
(* This module re-declares the same constants and init and restricts the   *)
(* next relation: SignRelease to B ONLY (no other release may clutter the  *)
(* route — in particular C's, which would kill the {B,C} orig), VoteL      *)
(* gated on HasReleaseL({A,B}) (the vote arrives AFTER the payer-side      *)
(* window closed — the "late decision" this witness exists to show),       *)
(* CrashL gated the same way (the silence goes dark after the value state  *)
(* exists), DeadlineVote/Refinalize dropped.  These are SEARCH STEERS, not *)
(* modelling assumptions.                                                  *)
(*                                                                         *)
(* SOUNDNESS (LocalBreakSilentWitness's argument verbatim): every WNext    *)
(* disjunct is an LNext disjunct, bare or with conjuncts ADDED — a         *)
(* strengthened disjunct still implies LNext — so with the same LInit,     *)
(* [WNext]_varsL => [LNext]_varsL: every WSpec behaviour is an LSpec       *)
(* behaviour over LocalFallbackSilent's constants.  A violation found      *)
(* here is a genuine reachable-state witness for that module's LSpec;      *)
(* only the ABSENCE of a violation would mean nothing.                     *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackRemoteShortW.cfg -simulate \   *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackSilentWitness.tla                                    *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 4
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
SeekFallbackValue == TRUE
StepValue         == 1

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* LocalFallbackSilent.ProbeNoRemoteShortFb, re-declared verbatim (this
   module extends Local directly; same constants, same meaning). *)
ProbeNoRemoteShortFbW ==
    ~(/\ D \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B}))

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : HasReleaseL({A, B}) /\ VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n)
    \/ SignRelease(B)
    \/ \E n \in Nodes : HasReleaseL({A, B}) /\ CrashL(n)
    \/ DeliverL
    \/ TickL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
