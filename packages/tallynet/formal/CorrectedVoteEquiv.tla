----------------------- MODULE CorrectedVoteEquiv ------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: CorrectedRefusalSplit with    *)
(* byzantine VOTE equivocation enabled (AllowVoteEquiv = TRUE): the        *)
(* byzantine participant C is also a voter and may sign both C and NC.     *)
(*                                                                         *)
(* Expected outcome: Atomicity VIOLATED.  Strict majority over 3 voters    *)
(* has commit and void quorums (2 each) overlapping in ONE voter; when the *)
(* honest voters split on the refusal race (one saw the complete promise   *)
(* set, one saw C NP first), C completes both quorums.  Found in seconds   *)
(* by simulation; BFS is slow to reach the ~30-step trace:                 *)
(*   ./bin/tlc -simulate -depth 60 CorrectedVoteEquiv.tla                  *)
(* See README.md § Findings.                                               *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* State constraint (sound exploration frontier).  Unconstrained, the state
   space is dominated by post-settlement message shuffling: once every honest
   node has locked a decision, the remaining actions only push/deliver
   messages and grow held sets.  TLC still CHECKS the invariants on every
   generated state (including frontier states that violate the constraint);
   the constraint only stops EXPANDING states where all honest nodes have
   decided.  That pruning cannot hide a violation of the four checked
   invariants, because in any suffix beyond the frontier:
     - decision is frozen (Finalize is the only writer and requires a
       pending decision on an honest node — none is left);
     - edge is frozen (written only by Finalize);
     - held only grows, so NCset(held[n]) only grows, and SettlesVoid is
       monotone (upward-closed) in its count — VoidSafety can only get
       easier;
     - Atomicity, EdgeAtomicity and TypeInvariant depend only on
       decision/edge (frozen) and the types (preserved).
   So any violation reachable at all is reachable in the constrained graph. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

==============================================================================
