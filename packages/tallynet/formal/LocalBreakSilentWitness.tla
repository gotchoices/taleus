------------------------ MODULE LocalBreakSilentWitness ------------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalBreakSilent's ProbeNoRemoteShortBS — a       *)
(* scratch-only module, never a verdict carrier (the SilenceTwoCutsWitness *)
(* technique).  The remote-short ending needs a long ordered run: every    *)
(* promise relayed to the payee E, E's vote, a Tick past Expire, B's       *)
(* release on its receive {A,B} BEFORE the commit set reaches B, then the  *)
(* set travelling E -> A -> B -> C (the closing link <<E,A>> plus two      *)
(* route hops) and C ratifying {B,C} — depth ~24.  A uniform random walk   *)
(* over the full action set rarely hits that ordering (180 s / 15.5 M sim  *)
(* states, no hit), and plain BFS explodes on the message-bag breadth      *)
(* (depth 15 after 7 min, 17.3 M distinct).  This module re-declares the   *)
(* same constants and init and restricts the next relation to the actions  *)
(* the witness needs (Promise, Vote, Push, Deliver, Tick, SignRelease,     *)
(* Finalize, Crash); the Crash disjunct additionally carries a state       *)
(* GUARD, edge[{B,C}] = "commit" /\ HasReleaseL({A,B}) — a silence may     *)
(* not go dark until the remote-short value state exists.  That is not a   *)
(* modelling assumption about when crashes happen — it is a search steer.  *)
(*                                                                         *)
(* SOUNDNESS: every WNext step satisfies Local!LNext.  Seven of the eight  *)
(* disjuncts are LNext disjuncts verbatim; the eighth conjoins the state   *)
(* guard onto CrashL(n), which only STRENGTHENS that disjunct (a guarded   *)
(* crash is still a crash), so it still implies LNext.  With the same      *)
(* LInit this gives [WNext]_varsL => [LNext]_varsL: every behaviour of     *)
(* WSpec is a behaviour of LSpec — restriction can only REMOVE             *)
(* behaviours, never add.  A violation found here is therefore a genuine   *)
(* reachable-state witness for LocalBreakSilent's LSpec; only the ABSENCE  *)
(* of a violation here would mean nothing.                                 *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalRemoteShortBSW.cfg -simulate \         *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       LocalBreakSilentWitness.tla                                       *)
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

(* LocalBreakSilent.ProbeNoRemoteShortBS, re-declared verbatim (this module
   extends Local directly; same constants, same meaning). *)
ProbeNoRemoteShortBSW ==
    ~(/\ D \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B}))

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n) \/ SignRelease(n)
    \/ \E n \in Nodes :
           /\ edge[{B, C}] = "commit"
           /\ HasReleaseL({A, B})
           /\ CrashL(n)
    \/ DeliverL
    \/ TickL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
