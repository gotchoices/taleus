----------------------------- MODULE CommitWinsLinear -------------------------
(***************************************************************************)
(* Commit-wins on a linear (payment) route (13.487, deliverable "no        *)
(* intermediary left short" — lift-model C5 at the party that matters):    *)
(* polyline <<A, B, C>>, so B is the INTERMEDIARY with two tally edges     *)
(* ({A,B} and {B,C}) — the party charged on one tally that must collect on *)
(* the other.  The closing link <<C, A>> is a message path, not a tally    *)
(* (13.48), pinned by the ASSUME below.                                    *)
(*                                                                         *)
(* Voters = {A, C} (the two endpoints; B votes nothing), CommitNeed =      *)
(* VoidNeed = 1, all honest, RefusalRule = "commitwins".  The (1,1) rule   *)
(* is non-exclusive (sum 2 = N), so the endpoints' deadline race alone     *)
(* makes a provisional void coexist with a commit proof — the kernel race  *)
(* carried onto the route shape where an intermediary exists.  The         *)
(* deadline is live FROM THE FIRST STATE (Expire = 0 with TimeLimit = 0):  *)
(* a 3-node graph with a tick dimension is past the 13.46 liveness wall    *)
(* (>2M distinct at depth 16 before being stopped), and collapsing the     *)
(* clock keeps the race — DeadlineVote is enabled the whole run instead of *)
(* after a tick — while halving the state dimensions.  WF_vars(Tick) is    *)
(* satisfiable (Tick is never enabled, so never required).                 *)
(*                                                                         *)
(* The TRANSITIVE claim, IntermediaryAgrees — B's two shared tally records *)
(* eventually agree FOREVER (both commit or both void).  The mechanism is  *)
(* structural and worth naming: ONE held proof settles BOTH of B's edges   *)
(* in ONE atomic step — Finalize(B) writes both still-pending incident     *)
(* edges, Refinalize(B) flips both non-commit incident edges — so B never  *)
(* needs a second evidence source to make its charged tally and its        *)
(* collecting tally match; and when a partner (A) voided the shared record *)
(* first, A's OWN fair Refinalize flips that record once B's fair Push     *)
(* brings A the same proof.                                                *)
(*                                                                         *)
(* IntermediaryAgrees and ConvergesCommit are liveness (<>[] and a         *)
(* leads-to); a LiveSpec / -lncheck run of them is PAST THE 13.46 WALL     *)
(* (deadline-live 3-node graph: >760 k distinct at depth 14, ~0.9 M        *)
(* states/min, queue still growing when stopped).  Per shrink-don't-       *)
(* constrain they are therefore ARGUED, not model-checked on this module:  *)
(* the atomic two-edge write above is the structural argument, the kernel  *)
(* CommitWinsConverge proves ConvergesCommit EXHAUSTIVELY on the same      *)
(* (1,1) deadline race (with ONE edge; here the only new fact is that one  *)
(* proof settles B's TWO edges together, which Finalize/Refinalize do      *)
(* atomically), and ProbeNoEdgeSplit / ProbeNoIntermediaryFlip below       *)
(* ground the reachability — mirroring CommitWinsVoteEquiv's convergence   *)
(* treatment.  The COMMITTED run checks only CommitStable as SAFETY.       *)
(*                                                                         *)
(* Safety discipline: NO CONSTRAINT (unsound under commit-wins — a void-   *)
(* decided node still has a live Refinalize).  Run:                        *)
(*   ./bin/tlc -simulate -depth 80 CommitWinsLinear.tla    (+ a BFS chunk) *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {A, C}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 0            \* deadline live from the first state (see above)
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Pin the linear-route shape (13.48): two tally edges, closing link is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

(* The intermediary is never left straddling its two tallies: eventually,
   always, B's two shared records read the same outcome.  Transiently they
   DO differ (ProbeNoEdgeSplit below witnesses it) — the claim is that the
   disagreement never survives: either the commit proof exists and fair
   Push/DeliverTo + Refinalize flip every non-commit record, or it never
   does and both records end void. *)
IntermediaryAgrees == <>[](edge[{A, B}] = edge[{B, C}])

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec, -simulate): the healed states are reachable non-vacuously.
   ProbeNoEdgeSplit — B's two records really do transiently disagree (one
   settled commit, the other void), the state IntermediaryAgrees promises
   to heal; ProbeNoIntermediaryFlip — B itself really locks void and later
   holds a commit-classifying set (Refinalize(B) enabled: the one-proof-
   flips-both-records step really fires). *)
ProbeNoEdgeSplit ==
    ~(edge[{A, B}] # "pending" /\ edge[{B, C}] # "pending" /\ edge[{A, B}] # edge[{B, C}])
ProbeNoIntermediaryFlip ==
    ~(decision[B] = "void" /\ Classify(held[B]) = "commit")

==============================================================================
