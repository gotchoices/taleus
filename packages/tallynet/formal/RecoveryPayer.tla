----------------------------- MODULE RecoveryPayer -----------------------------
(***************************************************************************)
(* Recovery with the equivocator as the PAYER (13.4881): linear lift       *)
(* <<A, B, C, D>> (payer A, payee D), Voters = {A, B, C}, strict majority  *)
(* 2/3, Byzantine = {A} with vote equivocation on — X = A at route         *)
(* position 1.                                                             *)
(*                                                                         *)
(* GEOMETRY.  There is no tally on the payer's side of the payer:          *)
(* XStarPos = 1 once A's double vote exists (0 before), and every edge     *)
(* has RIdx >= 2, so ReversibleEdges = {} ALWAYS — pinned both ways by     *)
(* GeometryInvPayer below.  The wave never starts, and that is the         *)
(* CORRECT outcome, not a missed wave: "nothing to repair" is              *)
(* ReversibleEdges = {} (there was never anything to reverse — the payer   *)
(* owes the amount whether or not it also cheated on its vote), whereas a  *)
(* MISSED wave would be a nonempty ReversibleEdges that never gets         *)
(* reversed.  GeometryInvPayer rules the latter out by construction, and   *)
(* ProbeNoRecovery — an EXPECTED-TO-HOLD invariant here, unlike in every   *)
(* repair config, where it is a deliberately-false vacuity probe — pins    *)
(* that AttachRecovery is never enabled (recov stays all-FALSE).           *)
(*                                                                         *)
(* Expected steady state after a committed lift: Bal(A) = -1 =             *)
(* Intended(payer) — X-as-payer simply pays what it owes, with no          *)
(* reversal — Bal(B) = Bal(C) = 0, Bal(D) = +1.  XBearsAmount holds in     *)
(* its trivial arithmetic sense (the payer's -1 IS the amount), and        *)
(* SettledNoHonestShort reduces to "a cleanly committed lift leaves every  *)
(* honest party at its intention".                                         *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec): INVARIANTS TypeInvariantR,               *)
(* SettledNoHonestShort, XBearsAmount, GeometryInvPayer,                   *)
(* ReversedStaysReversible, ProbeNoRecovery (expected to HOLD — see        *)
(* above), VoidSafety; PROPERTIES RecoveryStable, CommitStable,            *)
(* BoundaryMonotone.  Expected: ALL HOLD.  No wave probe exists for this   *)
(* config BY DESIGN (there is no wave to witness); the non-vacuity burden  *)
(* is GeometryInvPayer's "empty even once the double vote exists" arm,     *)
(* which TLC evaluates on every state where ProducedEquivs # {}.           *)
(*                                                                         *)
(* NO ExploreFrontier (AttachRecovery is never enabled here, but the base  *)
(* commit-wins Refinalize hazard still forbids it).  Run from              *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> RecoveryPayer.tla    *)
(* (+ -simulate -depth 80 for a simulation sweep).                         *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {A, B, C}
ByzantineValue == {A}
CrashedValue   == {}
CommitNeedValue == 2
VoidNeedValue   == 2
TimeLimitValue == 0
ExpireValue    == 1            \* deadline quiescent: no DeadlineVote
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE    \* X's double vote is the proof under test
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* ReversibleEdges is empty BOTH before and after X's double vote exists:
   the payer's side of the payer holds no tally.  Checked both ways — a
   wiring bug that put any edge on the payer's side of position 1 (e.g.
   an off-by-one in RIdx) trips this immediately. *)
GeometryInvPayer == ReversibleEdges = {}

==============================================================================
