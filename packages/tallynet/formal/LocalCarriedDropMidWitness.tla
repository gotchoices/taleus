---------------------- MODULE LocalCarriedDropMidWitness -----------------------
(***************************************************************************)
(* WITNESS GENERATOR for LocalCarriedDropMid's ProbeNoLossAtDropCD — a     *)
(* scratch-only module, never a verdict carrier (the                       *)
(* LocalBreakSilentWitness / SilenceTwoCutsWitness technique).  The        *)
(* loss-ends-at-the-dropout ending needs a long ordered run: every promise *)
(* relayed to the payee D, D's vote, a Tick past Expire, B's release on    *)
(* its receive {A,B} BEFORE the commit set reaches B, the set then         *)
(* ratifying {B,C} withOUT anyone first releasing it, and B crashing in    *)
(* exactly that state — depth ~17.  A uniform random walk rarely holds the *)
(* conjunction (150 s sim, no hit — after B's release the walk usually has *)
(* B carry {B,C}, killing the un-released conjunct), and plain BFS         *)
(* saturates at depth 14 in 5 minutes on the token-layer breadth.  This    *)
(* module re-declares the same constants and init and restricts the next   *)
(* relation to the actions the witness needs (Promise, Vote, Push,         *)
(* Deliver, Tick, SignRelease, Finalize — deliberately NO CarryRelease:    *)
(* the witness is about the carry NOT happening in time); the Crash        *)
(* disjunct carries a state GUARD — B may not go dark until               *)
(* HasReleaseL({A,B}) /\ edge[{B,C}] = "commit" /\ ~HasReleaseL({B,C})     *)
(* holds.  A search steer, not a modelling assumption.                     *)
(*                                                                         *)
(* SOUNDNESS: every WNext step satisfies Local!LNext (the same disjuncts,  *)
(* some omitted, one strengthened by an extra guard — a guarded crash is   *)
(* still a crash), and the init is LInit, so every behaviour of WSpec is   *)
(* a behaviour of LocalCarriedDropMid's LSpec: restriction only REMOVES    *)
(* behaviours.  A violation found here is a genuine reachable state of     *)
(* the unsteered spec; only the ABSENCE of one here would mean nothing.    *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -config scratch-LocalCarriedLossAtDropCDW.cfg -simulate \   *)
(*       -depth 60 -fpmem 0.5 -metadir /var/tmp/tlc/<run> \                *)
(*       LocalCarriedDropMidWitness.tla                                    *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {B}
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

CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* LocalCarriedDropMid.ProbeNoLossAtDropCD, re-declared verbatim (this
   module extends Local directly; same constants, same meaning). *)
ProbeNoLossAtDropCDW ==
    ~(/\ B \in down
      /\ BalL(B) < 0
      /\ HasReleaseL({A, B})
      /\ edge[{B, C}] = "commit"
      /\ ~HasReleaseL({B, C}))

(* The restricted next relation (search steer — see header). *)
WNext ==
    \/ \E p \in Participants : PromiseL(p)
    \/ \E v \in Voters : VoteL(v)
    \/ \E n \in Nodes : PushL(n) \/ FinalizeL(n) \/ SignRelease(n)
    \/ \E n \in Nodes :
           /\ HasReleaseL({A, B})
           /\ edge[{B, C}] = "commit"
           /\ ~HasReleaseL({B, C})
           /\ CrashL(n)
    \/ DeliverL
    \/ TickL

WSpec == LInit /\ [][WNext]_varsL

==============================================================================
