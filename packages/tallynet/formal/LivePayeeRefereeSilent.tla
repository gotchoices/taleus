--------------------------- MODULE LivePayeeRefereeSilent ----------------------
(***************************************************************************)
(* Liveness kernel for "payee + referee timekeeper", silent-referee case   *)
(* (13.4892, finding 4), DECISION LAYER ONLY: the 3-node shrink of         *)
(* LivePayeeResolve with a SILENT BYZANTINE referee added to Voters.       *)
(*                                                                         *)
(* Linear lift <<A, B, C>> (payer A, intermediary B, payee C),             *)
(* Voters = {C, R}, Byzantine = {R}, CommitNeed = VoidNeed = 1, no clock   *)
(* void (Expire 1 > TimeLimit 0).  R is a referee (voter, non-participant) *)
(* with NO enabled action anywhere: Vote/DeadlineVote/RefuseVote quantify  *)
(* over Voters \ Byzantine, ByzEquivocate needs a participant,             *)
(* ByzVoteEquivocate is gated off (AllowVoteEquiv = FALSE), and byzantine  *)
(* nodes get no fairness — total silence, which is exactly finding 4's     *)
(* shape.  The claim under test: the payee's single C settles the lift     *)
(* WITHOUT the referee — a silent timekeeper stalls nothing at the         *)
(* decision layer (its receipt/expired powers are value-layer events       *)
(* AFTER the decision; the chit-layer silent case is                       *)
(* PayeeRefereeSilent.cfg on the 4-node PayeeReferee module, where the     *)
(* two timekeeper booleans exist and provably never move).  This module    *)
(* therefore deliberately omits the receipt/rexpired layer: at the         *)
(* decision layer a silent referee is just an extra non-voting gossip      *)
(* sink, and modelling the booleans here would only burden the liveness    *)
(* search (the 13.46 budget rule).                                         *)
(*                                                                         *)
(* Checked (SPECIFICATION LiveSpec): PROPERTY Resolves — every honest      *)
(* participant eventually finalises (commit).  Expected: HOLDS             *)
(* (exhaustive) — candidate 1's LivePayeeResolve outcome, unchanged by the *)
(* silent referee.  RefSilentSignsNothing pins that R contributes no       *)
(* signature anywhere.  Safety invariants ride along.                      *)
(*                                                                         *)
(* Liveness discipline (13.46): model-checking mode only (-simulate        *)
(* cannot check temporal properties), NO CONSTRAINT, NetGC = TRUE,         *)
(* AllowLoss = FALSE.  Run from packages/tallynet/formal/:                 *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run>                      *)
(*       LivePayeeRefereeSilent.tla                                        *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {C, R}           \* the payee, plus the silent referee
ByzantineValue == {R}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1                \* Expire > TimeLimit: no clock void, ever
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape: two tally edges, closing link <<C, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

(* The referee is a voter but never a participant. *)
ASSUME R \in Voters /\ R \notin Participants

(* The silent referee signs NOTHING, anywhere — the structural absence,
   checked (PayeeReferee.tla's RefSignsNothing, restated at this module's
   Settlement level). *)
RefSilentSignsNothing == \A n \in Nodes : \A s \in held[n] : s.signer # R

(* "No clock voids the lift", as in LivePayeeResolve. *)
ClockNeverExpires == now < Expire

==============================================================================
