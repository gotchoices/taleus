------------------------------- MODULE SeqSign3 -------------------------------
(***************************************************************************)
(* Model B, smallest ring: <<A, B, C>>, everyone honest, pure Model B (no  *)
(* void decider: Voters = {A} is Settlement's required-nonempty dummy and  *)
(* Expire = 1 > TimeLimit = 0 keeps DeadlineVoteS dead — no NC can ever    *)
(* exist, so void is unreachable and Atomicity/EdgeAtomicity/VoidSafety    *)
(* are TRIVIALLY green here; the chain is the only decider).               *)
(*                                                                         *)
(* Checks the core safety claim with ZERO equivocators: NoTwoChains — at   *)
(* most one complete chain ever exists (honest members sign at most one    *)
(* link each).  Aim: COMPLETE search (the fact universe is 3 promises +    *)
(* 3 links, no clock).  N = 3 vacuity note: every node is adjacent to      *)
(* every other, so the containment invariants would be vacuous and are     *)
(* not checked (the ContainN5 rule); no remote edge exists at this size.   *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc SeqSign3.tla             *)
(* Expected: NO violation (complete).  Non-vacuity: scratch-SeqSign3Chain  *)
(* (ProbeNoChain VIOLATED — a chain really completes and commits).         *)
(***************************************************************************)

EXTENDS SeqSign, Integers, TLC

CONSTANTS A, B, C

CyclesValue    == { <<A, B, C>> }
PolylinesValue == {}
VotersValue    == {A}          \* dummy (Settlement ASSUMEs Voters # {}); no vote can occur
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0
ExpireValue    == 1            \* > TimeLimit: DeadlineVoteS never enables (pure Model B)
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"  \* inert: no inherited classifier-driven action is in SNext
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
ChainWinsValue == FALSE        \* no void exists, so reconciliation is moot

ASSUME TallyEdges = {{A, B}, {B, C}, {C, A}}

================================================================================
