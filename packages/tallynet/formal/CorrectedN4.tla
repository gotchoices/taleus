---------------------------- MODULE CorrectedN4 ------------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the corrected rule on a       *)
(* FOUR-party ring — N = 4, V = 4, all participant-voters.  Part of the    *)
(* 13.22 breadth sweep (the largest state space in it).                    *)
(*                                                                         *)
(* Ring A-B-C-D, Voters = {A, B, C, D}, C byzantine, plain strict          *)
(* majority (1/2), and faults kept minimal — no crashes, no message loss,  *)
(* no honest refusal, deadline beyond the tick horizon — so the run stays  *)
(* exhaustible.  RefusalRule = "corrected".                                *)
(*                                                                         *)
(* With V = 4 a strict majority is 3: the three honest voters must be      *)
(* unanimous to settle either way (the byzantine C never honestly votes),  *)
(* so commit and void majorities cannot coexist.  Four tally edges:        *)
(* {A,B}, {B,C}, {C,D}, {D,A} — the ring closes D->A; the ASSUME below     *)
(* pins the enumeration so EdgeAtomicity provably covers all four.         *)
(*                                                                         *)
(* NO participant symmetry: the ring is ordered and C is distinguished     *)
(* (13.1 README records a participant symmetry set as unsound).            *)
(*                                                                         *)
(* Expected outcome: NO violation (see README.md § Findings for whether    *)
(* the run completed exhaustively or bounded, and the bound used).         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 3
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* The ring's four tally edges, exactly — evaluated by TLC at startup. *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, D}, {D, A} }

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs; a violation witnesses that both
   outcomes really settle on the four-party ring. *)
ProbeNoCommit == \A n \in Participants : decision[n] # "commit"
ProbeNoVoid   == \A n \in Participants : decision[n] # "void"

==============================================================================
