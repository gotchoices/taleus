---------------------------- MODULE BallotTwoLiars ----------------------------
(***************************************************************************)
(* Over budget: 2 honest + 2 liars, Q = 3 over N = 4, MaxBallot = 1,       *)
(* leaderless, flood, full vote-and-confirm menus.  Quorums of 3 over 4    *)
(* overlap in 2 voters — exactly the two liars — so Agreement FAILS (see   *)
(* scratch-BallotTwoLiarsSplit.cfg).  What this config checks is what      *)
(* SURVIVES over budget: every split stays attributable from signatures    *)
(* alone (SplitAttributable), and the regression set.                      *)
(*                                                                         *)
(* 13.99 adds the UNAMENDED (raw) leaderless-attribution invariants         *)
(* HonestNeverRawLockBreak, SplitAttributableRaw, SplitAttributableToLiarRaw*)
(* to this config.  The full flooded menu always leaves same-slot doubles,  *)
(* so the raw-split invariants hold a fortiori through fault (a); state      *)
(* counts are unchanged (pure invariant addition).                         *)
(*                                                                         *)
(* MaxBallot = 1, not 2: the over-budget controls demonstrate failure      *)
(* shapes; one later ballot is enough to carry every shape under test and  *)
(* keeps the search complete.                                              *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc BallotTwoLiars.tla       *)
(* Expected: NO violation (Agreement is deliberately NOT in this config's  *)
(* invariant list; its expected violation is the scratch run).             *)
(* ConfirmsImplyQuorum is checked from scratch-BallotTwoLiarsConfirms.cfg  *)
(* so that its verdict — either way — cannot mask this holding set.        *)
(* Symmetry: honest {A, B} and liars {C, D} are separately                 *)
(* interchangeable (identical menus), leaderless.                          *)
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
ByzMenuValue  == VoteConfirmMenu(ByzValue)
ByzFloodValue == TRUE
CountUnjustifiedValue == FALSE

SymValue == Permutations({A, B}) \cup Permutations({C, D})

================================================================================
