--------------------------- MODULE SeqSignTimekeeper ---------------------------
(***************************************************************************)
(* Model B + A2 (the bounded-wait variant): the chain decides commit, and  *)
(* A5's TIMEKEEPER REFEREE R — the one voter — may sign NC at/after the    *)
(* deadline while its view is still pending; VoidNeed = 1 NC settles       *)
(* void.  Carrier: payment route <<A, B, C>> with the BYZANTINE PAYEE C    *)
(* at the last slot (the party A10's weakness names: it can finish the     *)
(* commit and withhold it, or never sign).  Expire = 0 with TimeLimit = 0  *)
(* keeps the deadline live from the first state (the CommitWinsLinear      *)
(* clock-collapse trick) — the race between the withheld chain and the     *)
(* referee's deadline NC is always on.                                     *)
(*                                                                         *)
(* ChainWins = TRUE here: a void-locked node that later receives the       *)
(* complete chain re-locks commit (RefinalizeS — the commit-wins shape     *)
(* R25/R26).  Under this reconciliation Atomicity and EdgeAtomicity are    *)
(* TRANSIENTLY violated BY DESIGN (one honest node has locked void, the    *)
(* chain reaches another first) — exactly as in the CommitWins* configs    *)
(* they are NOT in the holding set; the checked pair is CommitStable       *)
(* (commit never reverses) + the flip witness (scratch-SeqSignTKFlip:      *)
(* RefinalizeS really fires — the cheat really can TIME a flip: withhold   *)
(* the complete chain past the deadline, let the void lock, reveal late).  *)
(* Convergence (every honest party ends commit once any holds the chain)   *)
(* is ARGUED from the kernel result: HasCompleteChain is monotone and      *)
(* self-proving like a deciding commit block, so Settlement's exhaustive   *)
(* CommitWinsConverge argument carries (fair Push/Deliver spread the       *)
(* chain, fair RefinalizeS re-locks) — no liveness run here (13.46 wall).  *)
(*                                                                         *)
(* The FIRST-WINS alternative (ChainWins = FALSE) is SeqSignTKFirstWins:   *)
(* there the same race makes the split PERMANENT — Atomicity really fails  *)
(* — which is the measured cost of bounding the wait without a             *)
(* reconciliation rule.                                                    *)
(*                                                                         *)
(* Byzantine-carrier budget: bounded + simulation.  Run:                   *)
(*   ./bin/tlc -fpmem 0.4 -metadir /var/tmp/tlc/sstk -checkpoint 4 \       *)
(*       SeqSignTimekeeper.tla 2>&1 | tee /tmp/sstk.log                    *)
(*   ./bin/tlc -simulate -depth 60 SeqSignTimekeeper.tla   (second leg)    *)
(* Expected: NO violation (bounded + simulation).                          *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, R

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {R}          \* the timekeeper referee — the only voter
ByzantineValue == {C}          \* the payee, at the last slot
CrashedValue   == {}
CommitNeedValue == 1           \* unread: commit is decided by the chain alone
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 0            \* deadline live from the first state
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ChainWinsValue == TRUE

ASSUME TallyEdges = {{A, B}, {B, C}}

================================================================================
