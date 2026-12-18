------------------------- MODULE LocalTwoBreaksWitness -------------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalTwoBreaks's ProbeNoIsolatedShortTB — a       *)
(* scratch-only module, never a verdict carrier (the SilenceTwoCutsWitness *)
(* technique; see LocalBreakSilentWitness for the sibling).  The isolated  *)
(* short needs: every promise relayed to the payee E, a Tick past Expire,  *)
(* C's release on its receive {B,C} before the commit set reaches C, E's   *)
(* vote, the set travelling the closing link <<E,A>> and back up the       *)
(* route to ratify C's give {C,D}, then BOTH B and D dark — a uniform      *)
(* random walk rarely orders all that (150 s / 18 M sim states, no hit).   *)
(* Same restriction as the sibling (Promise, Vote, Push, Deliver, Tick,    *)
(* SignRelease, Finalize, Crash) with the crash GATED on the short state   *)
(* already existing: edge[{C,D}] = "commit" /\ HasReleaseL({B,C}).  A      *)
(* search steer, not a modelling assumption.                               *)
(*                                                                         *)
(* SOUNDNESS: identical to LocalBreakSilentWitness — every WNext disjunct  *)
(* is an LNext disjunct verbatim except the crash, which is only           *)
(* STRENGTHENED; with the same LInit every WSpec behaviour is an LSpec     *)
(* behaviour, so a violation here is a genuine LocalTwoBreaks witness.     *)
(* Only the absence of one would mean nothing.                             *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalIsolatedShortTBW.cfg -simulate \       *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       LocalTwoBreaksWitness.tla                                         *)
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
TimeLimitValue == 2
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

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}

(* LocalTwoBreaks.ProbeNoIsolatedShortTB, re-declared verbatim. *)
ProbeNoIsolatedShortTBW ==
    ~(/\ B \in down
      /\ D \in down
      /\ BalL(C) < 0)

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n) \/ SignRelease(n)
    \/ \E n \in Nodes :
           /\ edge[{C, D}] = "commit"
           /\ HasReleaseL({B, C})
           /\ CrashL(n)
    \/ DeliverL
    \/ TickL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
