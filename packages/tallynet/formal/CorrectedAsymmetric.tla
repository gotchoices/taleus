----------------------- MODULE CorrectedAsymmetric --------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with an    *)
(* ASYMMETRIC voting rule — CommitNeed = 3 (unanimity to commit),          *)
(* VoidNeed = 2 (bare majority to void) over V = 3 voters.  Part of the    *)
(* 13.41 voting-rules sweep.                                               *)
(*                                                                         *)
(* Ring A-B-C, Voters = {A, B, C}, C byzantine, deadline beyond the tick   *)
(* horizon, AllowVoteEquiv = TRUE (the equivocating voter C — f = 1).      *)
(* RefusalRule = "corrected".                                              *)
(*                                                                         *)
(* This is the enumerated cell for "asymmetry CAN buy f-tolerance, at a    *)
(* stalemate cost" (README § Findings → 13.41):                            *)
(*                                                                         *)
(*  - NO SPLIT at f = 1.  The equivocation-tolerance bound is              *)
(*    CommitNeed + VoidNeed - V = 3 + 2 - 3 = 2, strictly greater than     *)
(*    f = 1, so no single equivocating voter can complete both a commit    *)
(*    quorum and a void quorum.  Concretely a commit lock needs all three  *)
(*    voters' clean C (CommitCount >= 3); B refuse-votes NC under the      *)
(*    refusal race, so clean C tops out at {A, C} = 2 < 3 and commit can   *)
(*    never lock while void can — only one side ever locks.  The four      *)
(*    invariants are expected to HOLD (checked here, bounded).             *)
(*                                                                         *)
(*  - STALEMATE reachable (ProbeStalemate).  A node holding the complete   *)
(*    promise set and a vote from every honest voter (A's C, B's NC) still *)
(*    has CommitCount = 1 < 3 and VoidCount = 1 < 2 — the C13 stalemate    *)
(*    "the votes cast cannot reach a deciding majority on either side".    *)
(*    This is the documented price of hardening past                       *)
(*    CommitNeed + VoidNeed = V + 1 (= 4 here) to tolerate f >= 1.         *)
(*                                                                         *)
(* The witness uses the REFUSAL race (TimeLimit = 0, deadline quiescent),  *)
(* matching CorrectedVoteEquiv: B holds C's NP before the complete promise *)
(* set and RefuseVotes NC.                                                 *)
(*                                                                         *)
(* Expected outcome: NO violation (bounded; see README.md § Findings).     *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that the
   outcome is really reachable. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

(* Does node n hold a vote face from every honest voter? *)
NodeSeesAllHonestVotes(n) ==
    \A v \in (Voters \ Byzantine) :
        \E s \in held[n] : s.signer = v /\ s.face \in {"C", "NC"}

(* The C13 stalemate probe (deliberately FALSE — its violation WITNESSES a
   reachable stalemate).  A node holds the complete promise set and a vote
   from every honest voter, yet neither its commit tally nor its void tally
   reaches its need: "the votes cast cannot reach a deciding majority on
   either side" with the honest voters split by the refusal race.  Checked
   from a scratch .cfg in -simulate; it gates nothing in the checked run. *)
ProbeStalemate ==
    \A n \in Nodes :
        ~( PromiseComplete(held[n])
           /\ NodeSeesAllHonestVotes(n)
           /\ CommitCount(held[n]) < CommitNeed
           /\ VoidCount(held[n])   < VoidNeed )

==============================================================================
