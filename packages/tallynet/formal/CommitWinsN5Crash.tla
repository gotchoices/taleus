---------------------------- MODULE CommitWinsN5Crash -------------------------
(***************************************************************************)
(* Commit-wins where the proof chain stops at a VANISHED party (13.487):   *)
(* CommitWinsContainN5's exact constants — N = 5 ring A-B-C-D-E,           *)
(* Voters = Participants, Byzantine = {C} equivocating its vote (f = 1),   *)
(* strict majority 3/5, RefusalRule = "commitwins" — plus Crashed = {A}:   *)
(* the REMOTE party (outside ByzNbhd = {B,C,D}) may lock a provisional     *)
(* void and then crash before the commit proof reaches it.                 *)
(*                                                                         *)
(* What this config shows (the "who is left short" statement on the        *)
(* containment topology):                                                  *)
(* - ONE stopped node never strands anyone else: the ring minus A is still *)
(*   connected (B-C-D-E path), so once any surviving honest node holds the *)
(*   proof, every surviving honest node gets it (fair Push/DeliverTo) and  *)
(*   locks commit (fair Finalize/Refinalize).  Stranding a SEGMENT needs   *)
(*   two cuts — CommitWinsTwoCuts.                                         *)
(* - The one party that CAN end permanently void beside a commit proof is  *)
(*   the crashed one (Refinalize guards n \notin down): ProbeNoCrashShort  *)
(*   witnesses A void + down while a surviving honest node holds commit.   *)
(* - Containment at quiescence is therefore an ARGUMENT here, not a        *)
(*   terminal-state enumeration: the graph (byzantine equivocation at      *)
(*   N = 5) is far past exhaustion (the 13.45/13.46 wall), so the claim    *)
(*   "once no Deliver/Push/Finalize/Refinalize is enabled, the only        *)
(*   commit/void disagreements involve the crashed or byzantine node" is   *)
(*   carried by the mechanism checked exhaustively on the kernels          *)
(*   (CommitWinsCrashHeal's LiveAgree) plus the probes here; stated as     *)
(*   argued in README § Findings.                                          *)
(*                                                                         *)
(* Checked (Spec, safety): CommitStable, TypeInvariant, VoidSafety —       *)
(* bounded BFS chunk + simulation, same treatment as CommitWinsContainN5.  *)
(* NO ExploreFrontier (unsound under commit-wins).  Run:                   *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsN5Crash.tla                   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {C}
CrashedValue   == {A}
CommitNeedValue == 3
VoidNeedValue   == 3
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Pin the containment topology (same guard as ContainN5Equiv). *)
ASSUME ByzNbhd = {B, C, D} /\ RemoteEdges = {{E, A}}

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate):
   ProbeNoCrashShort — the left-short terminal shape is reachable: remote A
   locked void (on a quorum completed by C's NC face), crashed, and a
   surviving honest node locked commit (on a quorum completed by C's C
   face).  A's void can now never flip: Refinalize requires n \notin down
   and a crashed node neither pushes nor receives.
   ProbeNoSurvivorFlip — the flip still happens among the survivors here
   (an honest non-crashed node void-locked while its held set classifies
   commit), so commit-wins is doing real work in this config, not holding
   vacuously. *)
ProbeNoCrashShort ==
    ~(decision[A] = "void" /\ A \in down /\
      (\E n \in Honest : n \notin down /\ decision[n] = "commit"))
ProbeNoSurvivorFlip ==
    ~(\E n \in Honest : n \notin down /\ decision[n] = "void" /\ Classify(held[n]) = "commit")

==============================================================================
