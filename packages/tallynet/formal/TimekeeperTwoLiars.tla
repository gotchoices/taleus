--------------------------- MODULE TimekeeperTwoLiars -------------------------
(***************************************************************************)
(* The timekeeper group's OVER-BUDGET control (13.93, Half 1): 2 honest    *)
(* timekeepers + 2 liars, Q = 3 of 4, leaderless, MaxBallot = 1, flooded   *)
(* vote-and-confirm menus.  Quorums of 3 over 4 overlap in 2 voters —      *)
(* exactly the two liars — so Agreement is expected to FAIL: a receipt     *)
(* certificate AND an expired certificate both form.  That both-facts      *)
(* state is the PRECONDITION of the single-referee frozen-unwind theft     *)
(* (payee-decides § 13.4892), so the counting table's first row reads: it  *)
(* takes 2 lying timekeepers of 4 to reproduce what ONE corrupt referee    *)
(* could do alone — and then the single-referee results (PayeeRefereeBoth, *)
(* the 13.48954 frozen-wave fix, the 13.61 order-free licence) apply       *)
(* unchanged.                                                              *)
(*                                                                         *)
(* Same carrier as the 13.91 over-budget control BallotTwoLiars, kept as   *)
(* its own config so the timekeeper reading has a recorded run of its own; *)
(* what SURVIVES over budget (every split attributable from signatures)    *)
(* is BallotTwoLiars' complete verdict and carries over unchanged.         *)
(*                                                                         *)
(* Run:  ./bin/tlc TimekeeperTwoLiars.tla                                  *)
(* Expected: Agreement VIOLATED (the witness is the result).               *)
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

================================================================================
