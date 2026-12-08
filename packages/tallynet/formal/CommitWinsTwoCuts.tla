---------------------------- MODULE CommitWinsTwoCuts -------------------------
(***************************************************************************)
(* Commit-wins with the ring cut TWICE (13.487): the stranded-segment      *)
(* case.  One vanished node never strands anyone on a ring (messages go    *)
(* round the other way — CommitWinsN5Crash); to cut honest parties off     *)
(* from the commit proof, TWO nodes must vanish, and the honest segment    *)
(* between the cuts is who is left short.                                  *)
(*                                                                         *)
(* Ring A-B-C-D-E, ALL HONEST (the provisional void comes from the honest  *)
(* deadline race, not equivocation — the cheat is not needed to study the  *)
(* cut), Voters = Participants, CommitNeed = VoidNeed = 1 (non-exclusive,  *)
(* the kernel race rule), deadline live, Crashed = {B, E},                 *)
(* RefusalRule = "commitwins".  With B and E down the ring splits into     *)
(* segment {A} (which can hold the proof) and segment {C, D}.              *)
(*                                                                         *)
(* The permanence argument (stated here because the graph is past          *)
(* exhaustion — deadline-live N = 5): Peers(C) = {B, D} and                *)
(* Peers(D) = {C, E}, so every message path from A into the segment        *)
(* crosses B or E; a down node neither Pushes nor Delivers (Push guards    *)
(* n \notin down, Deliver guards msg.to \notin down).  Once both cuts are  *)
(* down and no segment-addressed message with new signatures remains in    *)
(* flight, held[C] and held[D] are FROZEN: no commit proof can arrive, no  *)
(* Refinalize can ever fire, and a provisional void in the segment is      *)
(* permanent.  Within the segment the parties stay CONSISTENT with each    *)
(* other: C and D are adjacent and alive, so whatever either holds the     *)
(* other eventually holds (fair Push/DeliverTo) — if the proof slipped in  *)
(* before the second cut, BOTH flip to commit; if it never does, both end  *)
(* void (or pending).  The probes below witness each shape reachable.      *)
(*                                                                         *)
(* Checked (Spec, safety): CommitStable, TypeInvariant, VoidSafety —       *)
(* simulation + bounded BFS chunk.  NO ExploreFrontier.  Run:              *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsTwoCuts.tla                   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {}
CrashedValue   == {B, E}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate):
   ProbeNoStranded — the stranded shape is reachable: both cuts down, the
   far side (A) locked commit, and the whole segment sits void — the
   parties left short, by name: C and D.
   ProbeNoSegmentHeal — the proof can also beat the second cut: both cuts
   down and BOTH segment members locked commit — the segment moves as one
   whenever the proof reaches it at all. *)
ProbeNoStranded ==
    ~(down = {B, E} /\ decision[A] = "commit" /\
      decision[C] = "void" /\ decision[D] = "void")
ProbeNoSegmentHeal ==
    ~(down = {B, E} /\ decision[C] = "commit" /\ decision[D] = "commit")

==============================================================================
