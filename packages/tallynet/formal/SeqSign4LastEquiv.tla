--------------------------- MODULE SeqSign4LastEquiv ---------------------------
(***************************************************************************)
(* Model B, the LAST slot equivocates: ring <<A, B, C, D>>, Byzantine =    *)
(* {D} (slot 4 — the signer that completes the chain).  D may sign two     *)
(* content-distinct slot-4 links; BOTH extend the unique slot-3 link       *)
(* (same pred — the pair A10 calls a "re-sign"), and both are grounded     *)
(* heads: TWO distinct complete chains coexist with a single equivocator.  *)
(* NoTwoChains is therefore EXPECTED TO FAIL here and is checked from      *)
(* scratch-SeqSign4Split.cfg as the witness; this main config holds the    *)
(* rest of the set — in particular TwoChainsImplyDouble (the split is      *)
(* always attributable) and ChainCommitSafety.                             *)
(*                                                                         *)
(* The same module carries the WITHHOLD witnesses: D may sign nothing      *)
(* (ByzSignLink is never forced), leaving slots 1..3 signed and no         *)
(* complete chain — scratch-SeqSign4Stall.cfg (ProbeNoStall).  And the     *)
(* gossip-assembled proof: scratch-SeqSign4DoubleHonest.cfg witnesses an   *)
(* honest node holding both of D's links (ProbeNoDoubleInHonest).          *)
(*                                                                         *)
(* Byzantine-carrier budget: bounded + simulation (stream + checkpoint).   *)
(* Run from packages/tallynet/formal/:                                     *)
(*   ./bin/tlc -fpmem 0.4 -metadir /var/tmp/tlc/ss4le -checkpoint 4 \      *)
(*       SeqSign4LastEquiv.tla 2>&1 | tee /tmp/ss4le.log                   *)
(*   ./bin/tlc -simulate -depth 60 SeqSign4LastEquiv.tla   (second leg)    *)
(* Expected: NO violation (bounded + simulation).                          *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == { <<A, B, C, D>> }
PolylinesValue == {}
VotersValue    == {A}          \* dummy; no vote can occur (Expire > TimeLimit)
ByzantineValue == {D}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ChainWinsValue == FALSE

ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, A}}

================================================================================
