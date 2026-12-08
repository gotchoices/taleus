--------------------------- MODULE RefereeTwoByzN4 ---------------------------
(***************************************************************************)
(* Checked configuration for Settlement.tla: the NON-VACUOUS honest-split  *)
(* result for the 13.485 trusted-referees safety work.  A single honest    *)
(* referee voter (V = 1, off the route) on the FOUR-party ring, with two   *)
(* byzantine participants AND two HONEST participants — so Atomicity        *)
(* genuinely ranges over two honest participants that could, in principle, *)
(* split.  This is the companion that makes RefereeTwoByz's near-vacuous   *)
(* Atomicity meaningful: "honest participants never split, whatever the    *)
(* (promise-equivocating) participants do."                                *)
(*                                                                         *)
(* Ring A-B-C-D, Voters = {R} (non-participant referee, honest),           *)
(* Byzantine = {B, D} (two equivocate their promise P/NP), so the HONEST   *)
(* participants are A and C — two distinct honest participants, each of     *)
(* which can settle either way (the ProbeNoBoth* witnesses below show      *)
(* both reach commit together and both reach void together).  On the       *)
(* ring A-B-C-D the honest pair A, C is non-adjacent (B and D sit between  *)
(* them), so they share no single tally edge — but Atomicity is a GLOBAL   *)
(* claim over all participant pairs, so it ranges over (A, C) regardless   *)
(* of adjacency, and that is the pair that makes it non-vacuous.           *)
(* EdgeAtomicity's per-edge clause is still only exercised on byz-adjacent *)
(* edges (every tally edge touches a byzantine node on this ring).         *)
(*                                                                         *)
(* CommitNeed = VoidNeed = 1 (forced at V = 1).  Deadline QUIESCENT        *)
(* (TimeLimit = 0, so now never reaches Expire = 1 and DeadlineVote never  *)
(* fires — R reaches NC only via RefuseVote, on an equivocator's NP seen    *)
(* before the complete promise set), NO message loss, AllowHonestRefuse =  *)
(* FALSE, NetGC = TRUE, CONSTRAINT ExploreFrontier.  RefusalRule =          *)
(* "corrected".                                                            *)
(*                                                                         *)
(* Why no split (the lone-honest-voter structure): R signs at most one     *)
(* vote face, broadcasts it to all peers, and both honest participants see *)
(* the SAME face — so A and C both commit (R voted C) or both void (R      *)
(* signed NC), never one each.  Promise equivocation by B and D changes    *)
(* which promises arrive and in what order, but cannot make R supply       *)
(* opposite votes (f = 0 byzantine voters < CommitNeed + VoidNeed - V = 1, *)
(* the 13.41 quorum-intersection bound).                                   *)
(*                                                                         *)
(* Expected outcome: NO violation.  N = 4 + R is state-space heavy, so the  *)
(* committed .cfg runs BOUNDED BFS + -simulate; exhaustive finish deferred  *)
(* out-of-band.  See README.md § Findings "13.485 trusted referees — one   *)
(* honest referee, safety".                                                *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, C, D, R

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {B, D}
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

(* The ring's four tally edges, exactly — evaluated by TLC at startup, so
   EdgeAtomicity provably covers all four.  The referee R is off-route and
   in no tally edge. *)
ASSUME TallyEdges = { {A, B}, {B, C}, {C, D}, {D, A} }

(* Sound exploration frontier — same argument as CorrectedRefusalSplit.tla:
   once every honest node has decided, decision and edge are frozen, held
   only grows, and SettlesVoid is upward-closed, so none of the four checked
   invariants can newly fail in a pruned suffix.  BFS-only; the -simulate
   pass does not rely on it. *)
ExploreFrontier == \E n \in Honest : decision[n] = "pending"

(* Non-vacuity probes.  A and C are the two honest participants Atomicity
   ranges over.  Each probe is a deliberately FALSE "invariant" checked from
   a scratch .cfg under -simulate; its violation WITNESSES that BOTH honest
   participants reach the same outcome together — so Atomicity (which forbids
   one committing while the other voids) is non-vacuous: each honest
   participant is individually capable of each outcome, yet they never
   disagree. *)
ProbeNoBothCommit == ~(decision[A] = "commit" /\ decision[C] = "commit")
ProbeNoBothVoid   == ~(decision[A] = "void"   /\ decision[C] = "void")

==============================================================================
