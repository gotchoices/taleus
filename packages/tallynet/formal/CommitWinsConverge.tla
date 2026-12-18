---------------------------- MODULE CommitWinsConverge ------------------------
(***************************************************************************)
(* Commit-wins kernel (13.486): the smallest topology that carries a       *)
(* void->commit flip, with NO equivocation, so the FULL reachable graph    *)
(* (live deadline included) is exhaustible and the healing claim           *)
(* (ConvergesCommit) can be checked as a genuine liveness property.        *)
(*                                                                         *)
(* Ring A-B (one tally edge), Voters = Participants = {A, B}, both HONEST, *)
(* CommitNeed = VoidNeed = 1, deadline LIVE (Expire = 1, TimeLimit = 1),   *)
(* RefusalRule = "commitwins", no loss.  The (1,1) rule has sum 2 = N —    *)
(* NON-exclusive by 13.41 bound 1 — so under the corrected rule the honest *)
(* deadline race alone splits the two parties (one deadline-votes NC and   *)
(* locks void, the other votes C and locks commit; cf. TwoRefWeakDeadline, *)
(* the same race on referees).  Under commit-wins the void lock is         *)
(* PROVISIONAL: the moment the other party's C (with the complete promise  *)
(* set) reaches the void-locked node, its held set classifies commit and   *)
(* Refinalize re-locks it — the split heals.                               *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec, PROPERTY ConvergesCommit (the      *)
(* leads-to) + CommitStable (commit never reverses) + EdgeNoClobber (a     *)
(* committed shared record is never re-written), INVARIANTS TypeInvariant, *)
(* VoidSafety.  Expected: ALL HOLD, exhaustively.  Atomicity is NOT        *)
(* checked: the transient two-party disagreement is exactly the state      *)
(* commit-wins admits and then heals — ConvergesCommit is the claim that   *)
(* replaces it.                                                            *)
(*                                                                         *)
(* Liveness discipline (13.46): model-checking mode only (-simulate cannot *)
(* check a leads-to), NO CONSTRAINT — and under commit-wins ExploreFrontier *)
(* would be unsound even for safety (a void-decided node still has a live  *)
(* Refinalize, so "all decided" is not a frontier).  Run:                  *)
(*   ./bin/tlc -lncheck final CommitWinsConverge.tla                       *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Edge counterpart of CommitStable: once the shared tally record reads
   commit, nothing re-writes it — Finalize writes pending edges only, and
   Refinalize's edge update guards edge[e] # "commit".  Checked here (the
   kernel reaches the racing-commit interleavings in both orders, see the
   probes below); defined in the companion module because only the
   commit-wins configs exercise an edge that settles twice. *)
EdgeNoClobber == [][\A e \in TallyEdges : edge[e] = "commit" => edge'[e] = "commit"]_vars

(* Vacuity probes (deliberately FALSE "invariants", checked from scratch
   .cfgs under Spec in -simulate; each VIOLATION is a reachability witness).
   ProbeNoFlip itself is generic and lives in Settlement.tla.

   The two orders in which the one edge {A,B}'s endpoints can touch it:
   - void first: the NC-voter finalises void (edge := void), then the other
     endpoint finalises commit (Finalize leaves the non-pending edge), so an
     endpoint's decision reads commit over a void edge — Refinalize is what
     later flips the record;
   - commit first: the C-voter finalises commit (edge := commit), then the
     other endpoint finalises void (edge stays commit) — Refinalize's
     edge[e] # "commit" guard must then leave the record alone (no
     double-write), which EdgeNoClobber checks over every transition. *)
ProbeNoCommitDecisionOverVoidEdge ==
    ~(\E e \in TallyEdges : edge[e] = "void" /\ (\E n \in e : decision[n] = "commit"))
ProbeNoVoidDecisionOverCommitEdge ==
    ~(\E e \in TallyEdges : edge[e] = "commit" /\ (\E n \in e : decision[n] = "void"))

==============================================================================
