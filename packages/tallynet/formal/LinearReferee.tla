---------------------------- MODULE LinearReferee ----------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: a LINEAR (payment) lift        *)
(* decided by a SINGLE HONEST REFEREE (V = 1, off the route) — the          *)
(* ordinary-payment case of the 13.485 trusted-referees safety work, and    *)
(* the likeliest real use (a payment decided by one trusted third party).   *)
(* It is CorrectedSoleReferee's topology moved onto a line: the linear       *)
(* parallel of that ring config, and the Voters = {R} parallel of           *)
(* LinearBasic.                                                              *)
(*                                                                         *)
(* Linear route <<A, B, C>> (payer A -> interior B -> payee C) under the    *)
(* corrected rule, Voters = {R} (the trusted third party, a non-participant *)
(* referee, honest, reachable to/from every node via Peers — broadcast, so  *)
(* it is fed promises without needing a contact point; the contact-point    *)
(* distinction only matters under the directional SettlementDelivery model, *)
(* the sibling ticket).  Byzantine = {C} (the payee equivocates its         *)
(* promise P/NP — one byzantine participant, the parallel of                *)
(* CorrectedSoleReferee on a line).  CommitNeed = VoidNeed = 1 (forced at    *)
(* V = 1), deadline beyond the horizon (TimeLimit = 0, Expire = 1),         *)
(* AllowLoss = FALSE, AllowHonestRefuse = FALSE, NetGC = TRUE,              *)
(* CONSTRAINT ExploreFrontier.  RefusalRule = "corrected".                  *)
(*                                                                         *)
(* THE LINEAR CLOSING LINK IS NOT A TALLY (as in LinearBasic).  The route   *)
(* has exactly the two tally edges {A,B} and {B,C}; the closing link        *)
(* <<C,A>> is a payee->payer MESSAGE path (PolyClosing, in MsgEdges so      *)
(* promises and the referee's vote still flow over it in the broadcast      *)
(* model), NOT a tally — there is no shared record to finalise there.  The  *)
(* ASSUMEs below pin this; a false ASSUME aborts TLC, so the run is the      *)
(* confirmation.                                                            *)
(*                                                                         *)
(* All SIX invariants are checked.  Containment / EdgeContainment are       *)
(* VACUOUS-SAFE at this size and listed for COMPLETENESS (so the linear     *)
(* route is checked against the full invariant set): with Byzantine = {C},  *)
(* on a line C's only tally partner is B (the ring's {C,A} edge is gone),   *)
(* so ByzNbhd = {B,C} and RemoteEdges = {} (pinned by ASSUME) — no tally    *)
(* edge is remote from the byzantine node.                                  *)
(*                                                                         *)
(* No split is possible: the lone honest referee R signs at most one vote   *)
(* face and broadcasts it to both honest participants A and B, so they      *)
(* agree (R's single C commits them, R's single NC voids them;              *)
(* SettlesVoid(0) is false, so a void lock needs R's signed NC).  The        *)
(* expected effect of the payee's promise equivocation is at most a stall.  *)
(*                                                                         *)
(* Expected outcome: NO violation.  Bounded BFS + -simulate (near           *)
(* LinearBasic in size); exhaustive finish deferred out-of-band.  See       *)
(* README.md § Findings "13.485 trusted referees — one honest referee,      *)
(* safety".                                                                 *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {R}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Topology pins, evaluated by TLC at startup (the point of this config):
   the linear route has exactly the two tally edges {A,B} and {B,C}; the
   closing link {C,A} is NOT a tally but IS a message path, and
   RemoteEdges = {} pins the containment vacuity at this size (ByzNbhd =
   {B,C}, so no tally edge is remote from C).  The referee R is off-route
   and in no tally edge. *)
ASSUME TallyEdges = { {A, B}, {B, C} }
ASSUME PolyClosing = { <<C, A>> }
ASSUME <<C, A>> \in MsgEdges
ASSUME {C, A} \notin TallyEdges
ASSUME RemoteEdges = {}

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla
   (and LinearBasic): once every honest node has decided, decision and edge
   are frozen, held only grows, and SettlesVoid is upward-closed, so none of
   the six checked invariants can newly fail in a pruned suffix.  BFS-only;
   the -simulate pass does not rely on it. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from a scratch .cfg under -simulate; a violation
   witnesses that the outcome really settles the honest participants A and B,
   so the six checked invariants are not green merely because nothing
   settles.  At V = 1: R's single C commits them, R's single NC voids them. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
