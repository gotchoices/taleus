------------------------ MODULE BallotTwoLiarsNoDouble ------------------------
(***************************************************************************)
(* Over budget, no double signatures: 2 honest + 2 liars, Q = 3,           *)
(* MaxBallot = 1, leaderless, flood — but the ByzMenu holds NO same-slot   *)
(* double: each liar's menu is one vote and one confirm per ballot          *)
(*   { vote(0, yes, -1), confirm(0, yes), vote(1, no, -1), confirm(1, no) } *)
(* — the LOCK-BREAK strategy: confirm yes in ballot 0, then vote no in     *)
(* ballot 1 citing -1 (< 0).  Agreement must still FAIL (a split with no   *)
(* double signature anywhere — unlike the one-vote designs, where every    *)
(* split left one).  The 13.91 thesis that SplitAttributable holds here    *)
(* THROUGH FAULT (b) ONLY is REFUTED since 13.96: fault (b) now carries    *)
(* the exculpation clause (required — the raw pair accuses honest voters,  *)
(* the 13.92 correction), and the liars LAUNDER under it: each also signs  *)
(* confirm(1, no), backed by the real ballot-1 no quorum, byte-identical   *)
(* to the honest re-lock witness.  The split then shows no unexculpated    *)
(* fault anywhere (scratch-BallotNoDoubleLaunder.cfg).                     *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotTwoLiarsNoDouble.tla*)
(* Expected: NO violation (HonestNeverFaulted + regressions; Agreement's   *)
(* expected violation is scratch-BallotTwoLiarsNoDoubleSplit.cfg; the      *)
(* split-without-double witness is scratch-BallotNoDoubleLockBreak.cfg;    *)
(* SplitAttributable's expected violation is                               *)
(* scratch-BallotNoDoubleLaunder.cfg).                                     *)
(*                                                                         *)
(* 13.99 adds the UNAMENDED (raw) attribution invariants to this config:    *)
(* HonestNeverRawLockBreak (honest-safe — structural in the leaderless      *)
(* variant, UseProposerValue = FALSE below), SplitAttributableRaw and       *)
(* SplitAttributableToLiarRaw.  Reading the RAW pair (no exculpation), the  *)
(* split-attribution the launder defeated under the AMENDED predicate       *)
(* SURVIVES here: the liar's raw lock-break pair is still present at the    *)
(* split (witness scratch-BallotNoDoubleRawFault.cfg).  The leaderless      *)
(* variant keeps over-budget attribution; the price is unbounded delay      *)
(* (findings/ballot-voting.md § 13.99).                                    *)
(***************************************************************************)

EXTENDS Ballot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {C, D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 1
UseProposerValue == FALSE
VoterSeqValue == <<A>>        \* dummy; never read when UseProposer = FALSE
ByzMenuValue  ==
    UNION { { VoteFact(w, 0, "yes", -1),
              ConfirmFact(w, 0, "yes"),
              VoteFact(w, 1, "no", -1),
              ConfirmFact(w, 1, "no") } : w \in ByzValue }
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B}) \cup Permutations({C, D})

================================================================================
