--------------------------- MODULE CommitWinsHonestRefuse ---------------------
(***************************************************************************)
(* Commit-wins kernel + honest refusal (13.487, deliverable "where the     *)
(* proof chain stops"): does a REFUSING participant strand anyone the way  *)
(* a vanished one does?  Answer checked here: NO — it cannot, because an   *)
(* honest refusal PREVENTS the commit proof from ever existing rather than *)
(* blocking its delivery.                                                  *)
(*                                                                         *)
(* The structural fact, as the invariant RefusalBlocksCommit: an honest    *)
(* participant that signs NP never signs P (HonestRefuse and Promise both  *)
(* guard ~HasPromiseFace, and an honest node signs at most one promise     *)
(* face ever), so PromiseComplete — which requires EVERY participant's P — *)
(* is false in every reachable held set, past and future; no held set      *)
(* classifies commit, no node locks commit, Refinalize never fires.  The   *)
(* lift settles void (or stays pending): everyone agrees, nobody is left   *)
(* short.  "The proof chain stops at a refuser" is therefore a vacuous     *)
(* case — the only NP that can coexist with a commit proof is a byzantine  *)
(* equivocator's (ByzEquivocate signs BOTH faces), and ClassifyCommitWins  *)
(* ignores NP entirely, so that NP does not even slow the proof down       *)
(* (witnessed by ProbeNoCommitOverNP in CommitWinsVoteEquiv.tla).          *)
(*                                                                         *)
(* Ring A-B, Voters = Participants = {A, B}, both honest, CommitNeed =     *)
(* VoidNeed = 1, deadline live, AllowHonestRefuse = TRUE, RefusalRule =    *)
(* "commitwins".  Refusal is OPTIONAL (an action, not a fate), so this     *)
(* graph strictly extends CommitWinsConverge's: branches where nobody      *)
(* refuses still commit — RefusalBlocksCommit is conditional on a refusal  *)
(* existing.  Safety run (Spec), exhaustive, NO CONSTRAINT (commit-wins    *)
(* discipline).  Run:                                                      *)
(*   ./bin/tlc CommitWinsHonestRefuse.tla                                  *)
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
AllowHonestRefuseValue == TRUE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* An honest participant's refusal kills the commit side outright: once any
   honest participant holds its own NP, no honest node's held set classifies
   commit and no honest node has locked commit.  (Stated over held[p] \ni
   its own NP — the refuser holds its signature from the signing step on,
   before any delivery.)  Under commit-wins this is what makes the honest-
   refuser case degenerate: there is never a proof whose chain could stop. *)
RefusalBlocksCommit ==
    (\E p \in Participants \ Byzantine : Sig(p, "NP") \in held[p]) =>
        (\A n \in Honest : decision[n] # "commit" /\ Classify(held[n]) # "commit")

(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs under
   Spec): the refusal branch really settles — a refusal exists AND some
   honest node locks void (ProbeNoRefusalVoid), and the no-refusal branch
   still commits (ProbeNoCommit), so RefusalBlocksCommit is not holding for
   want of reachable refusals or commits. *)
ProbeNoRefusalVoid ==
    ~(\E p \in Participants : Sig(p, "NP") \in held[p] /\ (\E n \in Honest : decision[n] = "void"))
ProbeNoCommit == \A n \in Honest : decision[n] # "commit"

==============================================================================
