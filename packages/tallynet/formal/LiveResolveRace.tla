------------------------------- MODULE LiveResolveRace -------------------------
(***************************************************************************)
(* Liveness configuration (13.46): the POSITIVE half of lift-model C13     *)
(* WITH THE DEADLINE RACE LIVE — honest voters may split C against NC      *)
(* (one votes commit on the complete promise set, the other deadline-votes *)
(* NC first), and a rule at the 13.41 sweet-spot sum                       *)
(* CommitNeed + VoidNeed = N + 1 still decides on EVERY full turnout, so   *)
(* under fairness the lift always finishes.                                *)
(*                                                                         *)
(* Smallest topology that carries the race: ring A-B (one tally edge),     *)
(* Voters = Participants = {A, B}, NO byzantine node, asymmetric           *)
(* sweet-spot rule CommitNeed = 2 (both must commit) / VoidNeed = 1 (one   *)
(* void vote voids) — sum 3 = N + 1: exclusive (bound 1) and, by bound 3,  *)
(* NO honest stalemate: a 1-1 split settles void, 2-0 settles commit,      *)
(* 0-2 settles void.  Deadline LIVE: Expire = 1, TimeLimit = 1 >= Expire,  *)
(* so DeadlineVote really becomes enabled under WF_vars(Tick).  This rule  *)
(* is the N = 2 analogue of the 13.41 "asymmetric sweet-spot" row (and     *)
(* the two-party tally's natural rule: both partners to commit, either to  *)
(* void).                                                                  *)
(*                                                                         *)
(* The same topology, race and fairness with the rule hardened one step    *)
(* to sum N + 2 (CommitNeed = VoidNeed = 2) is LiveStalemate.tla, where    *)
(* Resolves FAILS — together the pair is the 13.41 bound 3 as a liveness   *)
(* statement: sum <= N + 1 resolves under the deadline race, sum >= N + 2  *)
(* stalls.  The ticket's original triangle-with-live-deadline version of   *)
(* the positive config is ~10^8 raw states (see LiveResolve.tla), hence    *)
(* this shrink.                                                            *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec and PROPERTY Resolves.  Expected:   *)
(* Resolves HOLDS, exhaustively; the four safety invariants too.           *)
(*                                                                         *)
(* Same liveness discipline as LiveResolve.tla: model-checking mode only,  *)
(* NO CONSTRAINT, NetGC = TRUE, AllowLoss = FALSE.                         *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {A, B}
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Vacuity probes (see CorrectedSoleReferee.tla): deliberately FALSE
   "invariants" checked from scratch .cfgs under Spec; each violation
   witnesses reachability, so the green Resolves verdict is not vacuous. *)

(* The deadline race really splits the honest voters: one voter has cast C,
   the other NC.  With sum = N + 1 the split still DECIDES (void, since
   VoidNeed = 1) — Resolves holding over this graph is the claim that every
   such split resolves. *)
ProbeNoVoteSplit ==
    ~(\E v1, v2 \in Voters : v1 # v2 /\ Sig(v1, "C") \in held[v1]
                                      /\ Sig(v2, "NC") \in held[v2])

(* Both outcomes really settle participants. *)
ProbeNoCommit == \A p \in Participants : decision[p] # "commit"
ProbeNoVoid   == \A p \in Participants : decision[p] # "void"

==============================================================================
