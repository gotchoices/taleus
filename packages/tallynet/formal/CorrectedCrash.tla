--------------------------- MODULE CorrectedCrash ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule with a     *)
(* CRASH fault — no byzantine node at all; the single fault is that B may  *)
(* stop forever, at any point (before promising, after promising, after    *)
(* voting, after finalising).  Part of the 13.22 breadth sweep.            *)
(*                                                                         *)
(* Ring A-B-C, Voters = Participants = {A, B, C}, Crashed = {B}, plain     *)
(* strict majority (1/2), no message loss, no honest refusal.              *)
(* RefusalRule = "corrected".                                              *)
(*                                                                         *)
(* Unlike the byzantine configs, the DEADLINE is inside the horizon        *)
(* (TimeLimit = Expire = 1): a crash is silence, and silence settles only  *)
(* through DeadlineVote (an un-voted voter past the deadline votes NC) —   *)
(* with the deadline quiescent a crash could only ever stall, and the      *)
(* config would say nothing.  So here a node that crashes before promising *)
(* strands no one: the reachable voters deadline-vote NC and a void        *)
(* majority settles the survivors.  A node that crashes after locking      *)
(* leaves its decision and incident edges set — the invariants must hold   *)
(* across both, and a crash must never produce a commit/void split.        *)
(*                                                                         *)
(* Safety only: a crash may leave nodes pending forever, which every       *)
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
CrashedValue   == {B}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Sound exploration frontier, refined for crashes: prune once every honest
   node that is still UP has decided.  A crashed node can never finalise
   (Finalize requires n \notin down, and down only grows), so in a pruned
   suffix decision and edge are frozen exactly as in the
   CorrectedRefusalSplit.tla argument: Finalize has no enabled honest-up-
   pending target, further Crash steps only grow down, held only grows
   (Deliver to up nodes), and SettlesVoid is upward-closed — none of the four
   checked invariants can newly fail.  TLC still invariant-checks every
   generated state including the frontier itself. *)
ExploreFrontier == \E n \in Honest \ down : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs.  ProbeNoVoidAfterCrash's
   violation witnesses the crash-before-promise path: with B down, the
   surviving voters still settle void by deadline vote.
   ProbeNoCrashAfterLock's violation witnesses the other side: a node that
   crashes AFTER locking leaves its decision (and incident edges) set. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"
ProbeNoVoidAfterCrash ==
    ~(down # {} /\ \E n \in Participants \ down : decision[n] = "void")
ProbeNoCrashAfterLock == \A n \in down : decision[n] = "pending"

==============================================================================
