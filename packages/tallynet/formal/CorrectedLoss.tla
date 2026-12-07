---------------------------- MODULE CorrectedLoss ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with       *)
(* MESSAGE LOSS — no byzantine node, no crash; the single fault is that    *)
(* any in-flight message may be dropped (Drop), on top of the reordering   *)
(* that nondeterministic Deliver already gives every config.  Part of the  *)
(* 13.22 breadth sweep.                                                    *)
(*                                                                         *)
(* Ring A-B-C, Voters = Participants = {A, B, C}, AllowLoss = TRUE, plain  *)
(* strict majority (1/2), no honest refusal.  RefusalRule = "corrected".   *)
(*                                                                         *)
(* As in CorrectedCrash the deadline is inside the horizon                 *)
(* (TimeLimit = Expire = 1), so loss-induced starvation meets live         *)
(* deadline NC votes: dropped promises or votes can starve a node of a     *)
(* majority, deadline votes can void, and a lost vote must never flip a    *)
(* decision locked on the evidence that DID arrive.  The expected effect   *)
(* of loss is only more PENDING end states — never a commit/void split.    *)
(*                                                                         *)
(* Safety only: starvation leaves nodes pending forever, which every       *)
(* checked invariant permits (liveness is 13.3's subject).                 *)
(*                                                                         *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).  *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A, B, C}
ByzantineValue == {}
CrashedValue   == {}
ThreshNumValue == 1
ThreshDenValue == 2
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == TRUE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla;
   Drop only shrinks net and is irrelevant to it: once every honest node has
   decided, decision and edge are frozen, held only grows, and Settles is
   upward-closed, so none of the four checked invariants can newly fail in a
   pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; violations witness that both
   outcomes still settle with the Drop action enabled. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
