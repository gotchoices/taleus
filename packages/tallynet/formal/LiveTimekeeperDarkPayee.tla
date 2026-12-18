------------------------- MODULE LiveTimekeeperDarkPayee ----------------------
(***************************************************************************)
(* 13.93, Half 1, the liveness payoff: A SILENT PAYEE'S LIFT ENDS EXPIRED  *)
(* WITH NO PERSON INVOLVED.  Under the single-referee design a silent      *)
(* payee stalls everyone (LivePayeeSilent), and a silent referee leaves    *)
(* the design no better (PayeeRefereeSilent) — the weaknesses this group   *)
(* exists to remove.  Here the payee never commits (EvidenceMay = FALSE:   *)
(* "the payee's commit exists" is the evidence under the timekeeper        *)
(* reading, and it never appears), so no timekeeper can ever vote the      *)
(* receipt side, and fairness must actually deliver the EXPIRED            *)
(* certificate: EventuallyVoid == <>Decided("no").                         *)
(*                                                                         *)
(* Carrier: LiveBallotNoEvidence's exactly (3 honest timekeepers + 1 liar, *)
(* Q = 3, proposer variant, the liar proposing ballot 1, SyncFrom = 1,     *)
(* MaxBallot = 2), re-read as timekeeping and kept as its own config so    *)
(* the group-of-timekeepers study has a recorded run of its own.  The      *)
(* liar's staged menu: a lying "I saw the commit" vote at ballot 0 (a      *)
(* receipt-side vote for a commit that never exists — it can never reach   *)
(* Q) and both ballot-1 proposals (the receipt-side one cites a quorum     *)
(* that can never exist, so it is never justified and never followed).     *)
(* No flood (unsound under the live guards), no symmetry, no constraint.   *)
(*                                                                         *)
(* Run:  ./bin/tlc LiveTimekeeperDarkPayee.tla   (model-checking mode      *)
(* only).  Expected: EventuallyVoid and Terminates HOLD.                   *)
(***************************************************************************)

EXTENDS LiveBallot, TLC

CONSTANTS A, B, C, D

VotersValue == {A, B, C, D}
ByzValue    == {D}
DarkValue   == {}
QValue      == 3
MaxBallotValue == 2
UseProposerValue == TRUE
VoterSeqValue == <<D, A, B, C>>
ByzMenuValue  == { VoteFact(D, 0, "yes", -1),
                   ProposeFact(D, 1, "yes", 0),
                   ProposeFact(D, 1, "no", -1) }
ByzFloodValue == FALSE
CountUnjustifiedValue == FALSE
SyncFromValue == 1
EvidenceMayValue == FALSE     \* the payee never commits (the silent payee)

================================================================================
