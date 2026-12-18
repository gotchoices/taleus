----------------------------- MODULE SeqSignLinear -----------------------------
(***************************************************************************)
(* Model B on a LINEAR (payment) route: polyline <<A, B, C>> — payer A     *)
(* (slot 1, the base), relay B (slot 2), payee C (slot 3, the last         *)
(* signer).  A10's "closes the loop" has NO linear analogue: there is no   *)
(* closing tally (TallyEdges = {{A,B},{B,C}}, pinned below); the loop      *)
(* closes only as the payee -> payer closing MESSAGE path (PolyClosing,    *)
(* part of Peers) delivering the complete chain back to the payer —        *)
(* ProbeNoPayerChain witnesses that the payer really ends up holding it    *)
(* (the R5/R31 delivery shape, over broadcast Push as the                  *)
(* over-approximation; the directional refinement is SettlementDelivery    *)
(* and is out of scope here).                                              *)
(*                                                                         *)
(* On a linear route the natural slot order puts the PAYEE last: the       *)
(* completion-and-withhold power sits with the party being paid, which     *)
(* can only hurt itself by stalling its own payment — the ordering         *)
(* observation the findings file carries.                                  *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc SeqSignLinear.tla        *)
(* Expected: NO violation (aim complete — the fact universe is tiny).      *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == {}
PolylinesValue == { <<A, B, C>> }
VotersValue    == {A}          \* dummy; no vote can occur (Expire > TimeLimit)
ByzantineValue == {}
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

(* Pin the linear shape: two tally edges, the closing link is message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}}

(* The payer learns the outcome: the complete chain reaches A over the
   closing message path.  Deliberately FALSE; its violation is the witness. *)
ProbeNoPayerChain == ~HasCompleteChain(held[A])

================================================================================
