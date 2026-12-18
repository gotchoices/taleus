---------------------------- MODULE CommitWinsCrashHeal -----------------------
(***************************************************************************)
(* Commit-wins kernel + crash (13.487, deliverable "who can be left        *)
(* short"): CommitWinsConverge's exact constants plus Crashed = {A} — the  *)
(* party that may lock a PROVISIONAL void and then vanish before the       *)
(* commit proof reaches it.                                                *)
(*                                                                         *)
(* Ring A-B, Voters = Participants = {A, B}, both honest, CommitNeed =     *)
(* VoidNeed = 1, deadline live, RefusalRule = "commitwins"; A may crash    *)
(* at any point (Crash has no fairness, so behaviours where A never        *)
(* crashes are included — this config strictly extends the                 *)
(* CommitWinsConverge graph).                                              *)
(*                                                                         *)
(* The claim checked exhaustively (the ticket's quiescent-containment      *)
(* formalisation (a), strengthened to an eventually-always):               *)
(* LiveAgree — among honest nodes that have NOT vanished, a commit/void    *)
(* disagreement is always TEMPORARY.  Its complement is the exact "who is  *)
(* left short" statement: the only party that can end permanently on the   *)
(* void side of a commit proof is one that crashed (Refinalize guards      *)
(* n \notin down), and ConvergesCommit — whose consequent includes the     *)
(* crashed party — must accordingly FAIL here (scratch .cfg; the           *)
(* counterexample IS the left-short witness, not a bug).                   *)
(*                                                                         *)
(* The shared record's residue, noted for the README: when A finalises     *)
(* void first (edge {A,B} := void), crashes, and B then finalises commit,  *)
(* the edge stays void forever — Finalize writes pending edges only and    *)
(* only a VOID-decided node's Refinalize rewrites an edge.  In protocol    *)
(* terms B still holds the self-proving commit block (R25/R26) and its     *)
(* partner has vanished; what B can do with it is the recovery ticket's    *)
(* subject (tallynet-formal-recovery), reported, not modelled.             *)
(*                                                                         *)
(* Liveness discipline: model-checking mode only, NO CONSTRAINT.  Run:     *)
(*   ./bin/tlc -lncheck final CommitWinsCrashHeal.tla                      *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {A}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Containment at quiescence, as an eventually-always over the LIVE honest
   nodes: any commit/void disagreement among non-crashed honest parties
   eventually clears and stays clear (the void side re-locks commit via
   fair Refinalize once fair Push/DeliverTo bring it the proof).  down only
   grows, so a party that crashes leaves the quantification permanently —
   the crashed party itself is exactly who MAY stay void. *)
LiveAgree == <>[](\A m, n \in Honest :
                     (m \notin down /\ n \notin down) =>
                         ~(decision[m] = "commit" /\ decision[n] = "void"))

(* Vacuity probe (deliberately FALSE "invariant", scratch .cfg under Spec,
   -simulate): the left-short state is really reachable — A locked void,
   vanished, and the surviving party holds a locked commit. *)
ProbeNoCrashShort == ~(decision[A] = "void" /\ A \in down /\ decision[B] = "commit")

==============================================================================
