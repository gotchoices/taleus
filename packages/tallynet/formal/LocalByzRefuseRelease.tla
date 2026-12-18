-------------------------- MODULE LocalByzRefuseRelease ------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: THE PARTNER THAT REFUSES TO  *)
(* RELEASE.  Linear <<A,B,C,D>>, byzantine B — the PAYER'S receiver, the   *)
(* WORST seat for this refusal: the payer A has no receive-tally, so L1's  *)
(* carried release can never free it; only B's own signature can, and B    *)
(* withholds it.  L1 on, recovery off, NO switches: SignRelease and        *)
(* CarryRelease are honest-gated, so B simply LACKS them — refusal needs   *)
(* no action.                                                              *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run + scratch witness): the payer sits  *)
(* STUCK past the grace window on a pending, unreleased give-tally with a  *)
(* LIVE partner (ProbeNoStuckLiveRefuserA violated — the C9 witness: at    *)
(* the record layer a live refuser and a dark partner look identical).     *)
(* What the refuser GAINS: at most the honest windfall geometry — its      *)
(* ceiling BalA(B) <= 1 (UnitRangeA) is the same +1 any direct partner     *)
(* can take by walking away; refusing to release its giver adds NOTHING    *)
(* on top (the withheld release only keeps {A,B} pending — value 0 — or    *)
(* lets its commit stand — the honest outcome).  CarriedContainmentA       *)
(* green: the honest carve-out keeps the conditioner non-vacuous with a    *)
(* live refusing giver parked mid-chain.                                   *)
(*                                                                         *)
(* PROOF trail: NONE (C9) — no signature is produced by not signing;       *)
(* the stuck payer can DOCUMENT its asks only outside the record.          *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzRefuseRelease.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {B}              \* the payer's receiver is the cheat
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"  \* inert: RecoveryEnabled = FALSE
RecoveryEnabledValue == FALSE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE

(* Topology + containment pins.  RemoteEdges pinned HONESTLY empty: with
   the cheat at B, ByzNbhd = {A,B,C} leaves only the payee D outside, and
   every tally edge touches the neighbourhood ({C,D} has C inside) — edge-
   level remoteness is vacuous at N4 with an interior cheat; NODE-level
   covers D, which here is the payee-exempt sink of CarriedContainmentA. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}
ASSUME ByzNbhd = {A, B, C}
ASSUME RemoteEdges = {}

==============================================================================
