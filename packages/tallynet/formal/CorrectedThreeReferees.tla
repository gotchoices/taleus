----------------------- MODULE CorrectedThreeReferees ------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with       *)
(* THREE REFEREE voters — V = 3, none on the route.  Part of the 13.22     *)
(* breadth sweep.                                                          *)
(*                                                                         *)
(* Ring A-B-C, Voters = {R1, R2, R3} (non-participant referees, each       *)
(* reachable to and from every node via Peers), C byzantine, plain strict  *)
(* majority (1/2), no crashes, no message loss, no honest refusal,         *)
(* deadline beyond the tick horizon.  RefusalRule = "corrected".           *)
(*                                                                         *)
(* This is the containment-relevant shape (13.3): the byzantine            *)
(* PARTICIPANT C equivocates P/NP but holds NO vote — the referees settle  *)
(* purely on the promise evidence pushed to them.                          *)
(*                                                                         *)
(* SYMMETRY: the three referees are genuinely interchangeable — same       *)
(* reachability (Peers treats every referee uniformly), no positional      *)
(* role, none byzantine or crashed, and no invariant names an individual   *)
(* referee — so Permutations({R1,R2,R3}) is a sound symmetry set.  The     *)
(* route participants are NOT symmetric (the ring is ordered and C is      *)
(* distinguished); never extend the set to them (13.1 README).             *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings),  *)
(* and the SAME verdict with the SYMMETRY line removed — a differing       *)
(* verdict would mean the interchangeability assumption is broken.         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R1, R2, R3

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {R1, R2, R3}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* The symmetry set — referenced by SYMMETRY in the .cfg. *)
symm == Permutations(VotersValue)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that the
   referees' votes really settle participants both ways. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
