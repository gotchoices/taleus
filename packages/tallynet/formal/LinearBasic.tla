------------------------------ MODULE LinearBasic ------------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the refusal-split topology on  *)
(* a LINEAR (payment) route — the direct linear counterpart of              *)
(* CorrectedRefusalSplit.  This is the FIRST config to exercise Polylines;  *)
(* every other checked config so far used a circular Cycles route.          *)
(*                                                                         *)
(* Route <<A, B, C>> (payer A -> payee C) under the CORRECTED rule.  The    *)
(* distinguishing fact of a linear route: it has tally edges {A,B} and      *)
(* {B,C} but NO {C,A} tally — the closing link <<C,A>> is a payee->payer    *)
(* MESSAGE path (PolyClosing, in MsgEdges so messages flow over it in the   *)
(* broadcast model), NOT a tally (TallyEdges excludes it: there is no        *)
(* shared record to finalise on the closing link).  So EdgeAtomicity /      *)
(* EdgeContainment range over one fewer edge than the circular ring of the  *)
(* same length (two tally edges, not three).  This is docs/lift-model.md    *)
(* R5 ("a linear lift runs the same protocol as a circular one, minus the   *)
(* final chit back to the originator") and R31's linear half, checked for   *)
(* the first time.                                                          *)
(*                                                                         *)
(* Everything else matches CorrectedRefusalSplit: every participant a       *)
(* voter, C byzantine (equivocates its promise P/NP), plain strict          *)
(* majority (2 of 3), no crashes, no message loss, no honest refusal, no    *)
(* vote equivocation (AllowVoteEquiv = FALSE — route SHAPE is the new        *)
(* variable here, not the fault), deadline beyond the tick horizon.         *)
(*                                                                         *)
(* Expected outcome: NO violation (the corrected rule holds on a linear     *)
(* route exactly as on the ring).  The six checked invariants include       *)
(* Containment/EdgeContainment, which are VACUOUS-SAFE at this size — with  *)
(* Byzantine = {C} the byzantine neighbourhood is ByzNbhd = {B,C} (C's one  *)
(* tally partner is B; {C,A} is not a tally), leaving no tally edge remote  *)
(* from it (RemoteEdges = {}, pinned by ASSUME below) — but they are listed *)
(* so the linear route is checked against the full invariant set.           *)
(* See README.md § Findings "13.48 linear lift (R5/R31)".                   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {A, B, C}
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

(* Topology pins, evaluated by TLC at startup — the whole point of this
   config.  THE SINGLE MOST IMPORTANT CHECK: the linear route has exactly
   the two tally edges {A,B} and {B,C}; the closing link {C,A} is NOT a
   tally.  It IS a message path (PolyClosing / MsgEdges), so promises and
   votes still flow over it in the broadcast model, but there is no shared
   record to finalise there.  RemoteEdges = {} pins the containment vacuity
   at this size (ByzNbhd = {B,C}, so no tally edge is remote from C). *)
ASSUME TallyEdges = { {A, B}, {B, C} }
ASSUME PolyClosing = { <<C, A>> }
ASSUME <<C, A>> \in MsgEdges
ASSUME {C, A} \notin TallyEdges
ASSUME RemoteEdges = {}

(* State constraint (sound exploration frontier) — identical argument to
   CorrectedRefusalSplit.tla: once every honest node has locked a decision,
   decision and edge are frozen (Finalize is their only writer and needs a
   pending honest node), held only grows (so VoidSafety can only get easier,
   SettlesVoid being upward-closed), and the remaining actions only shuffle
   messages.  TLC still CHECKS every generated state, including frontier
   states that violate the constraint; the constraint only stops EXPANDING
   all-decided states.  So any violation reachable at all is reachable in
   the constrained graph. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

==============================================================================
