----------------------- MODULE LocalFallbackTwoDarkWitness ----------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalFallbackSilent's ProbeNoTwoDarkShortFb — a   *)
(* scratch-only module, never a verdict carrier (the                       *)
(* LocalBreakSilentWitness technique; RULE 5 FALLBACK, Step 1 /            *)
(* TimeLimit 4, Crashed = {B, D}).  The islanded-C SHORT needs: every      *)
(* promise relayed to the payee E, the clock run to C's receive-deadline   *)
(* 3 (= Expire + 2 * Step) with nobody voting, C's deadline-arm release    *)
(* on {B,C}, then E's late vote, the proof reaching D, D FINALIZING        *)
(* ({C,D} origs — C's give ratified while its receipt is already signed    *)
(* away), and only then both neighbours going dark — depth ~25.  A         *)
(* uniform random walk rarely hits it (600,000 traces at depth 40 and      *)
(* 200,000 at depth 80 over LocalFallbackSilent, no hit).  Steers:         *)
(* SignRelease to C ONLY, VoteL gated on HasReleaseL({B,C}), CrashL gated  *)
(* on edge[{C,D}] = "commit" (the neighbours go dark only after the value  *)
(* state exists), DeadlineVote/Refinalize dropped.  Search steers, not     *)
(* modelling assumptions.                                                  *)
(*                                                                         *)
(* SOUNDNESS (LocalBreakSilentWitness's argument verbatim): every WNext    *)
(* disjunct is an LNext disjunct, bare or with conjuncts ADDED, so with    *)
(* the same LInit every WSpec behaviour is an LSpec behaviour over         *)
(* LocalFallbackSilent's two-dark constants.  A violation found here is a  *)
(* genuine reachable-state witness; only its absence would mean nothing.   *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalFallbackTwoDarkShortW.cfg -simulate \  *)
(*       num=50000 -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \      *)
(*       LocalFallbackTwoDarkWitness.tla                                   *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}
ByzantineValue == {}
CrashedValue   == {B, D}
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

(* LocalFallbackSilent.ProbeNoTwoDarkShortFb, re-declared verbatim. *)
ProbeNoTwoDarkShortFbW ==
    ~(/\ B \in down
      /\ D \in down
      /\ BalL(C) < 0
      /\ HasReleaseL({B, C}))

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : HasReleaseL({B, C}) /\ VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n)
    \/ SignRelease(C)
    \/ \E n \in Nodes : edge[{C, D}] = "commit" /\ CrashL(n)
    \/ DeliverL
    \/ TickL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
