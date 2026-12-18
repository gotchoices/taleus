--------------------------- MODULE LocalColludePayeeW --------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), COLLUSION: THE PAYEE AND ITS         *)
(* WITNESS — the strongest payee-side coalition.  Linear <<A,B,C,D,E>>,    *)
(* Byzantine = {D, E}: the payee E (sole voter, AllowVoteEquiv — it may    *)
(* double-sign) and its direct partner D, with ByzQuietCommitOn (E may     *)
(* instead sign its C quietly and spring it late).  RecoveryEnabled =      *)
(* TRUE, L1 on.  Adjacent colluders are peers, and the polyline closing    *)
(* link makes payer and payee peers too: ordinary Push/PushConfL IS the    *)
(* side channel — no ColludeShare action is needed (contrast               *)
(* RecoveryCollude, where the colluders were not adjacent).                *)
(*                                                                         *)
(* THE COALITION'S CEILING (structural + checked): its net is the sum      *)
(* over its EXTERNAL edges — only {C,D} comes in (D receives; E receives   *)
(* only from D, internal), so BalA(D) + BalA(E) <= 1, ONE direct-partner   *)
(* default (CoalitionCeilingA; its reachability is the scratch peak        *)
(* witness — note the +1 equals the payee's INTENDED payment, so the       *)
(* transient peak is not by itself a cheat).  THE CLAWBACK (the L1         *)
(* machinery doing its job against the strongest coalition): at carried,   *)
(* recovery-quiet rest with any release present, the wave has run to       *)
(* {C,D} and the coalition holds NOTHING (CoalitionClawbackA <= 0).  The   *)
(* honest A, B, C are never short at rest (CarriedContainmentA — the       *)
(* payee exemption is moot: the payee is the cheat).  If E double-signs,   *)
(* recovery adds the C2-licensed full unwind (RecoveredEvenA), and the     *)
(* proof is attributable (both faces, E's signature).  If E only hides     *)
(* (quiet C), the trail is C9 — lateness that no record dates.             *)
(*                                                                         *)
(* OFF this set: Atomicity / EdgeAtomicity (vote equivocation — § 13.487   *)
(* transient splits), RecovInertL (recovery live).                         *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalColludePayeeW.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D, E>> }
VotersValue    == {E}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {D, E}           \* the payee and its witness
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE        \* E may double-sign
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE
GraceValue        == 0
ReleaseEnabledValue == TRUE
SeekFirstValue    == FALSE
CarriedReleaseValue == TRUE
CarryOrderedValue   == TRUE
SwitchOn == TRUE                   \* cfg override target: ByzQuietCommitOn

(* Topology + containment pins. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}}
ASSUME ByzNbhd = {C, D, E}
ASSUME RemoteEdges = {{A, B}}

(* The coalition's structural ceiling, pinned for this instance: internal
   {D,E} cancels, the only incoming external edge is {C,D}. *)
CoalitionCeilingA == BalA(D) + BalA(E) <= 1

(* THE CLAWBACK: at carried, recovery-quiet rest with any release present,
   the carry wave has necessarily run to {C,D} ({D,E} can never be released
   — its receiver E and its carrier D are both byzantine, so every release
   sits payer-side of it and the honest chain B -> C closes the gap) and
   the coalition's transient +1 is gone. *)
CoalitionClawbackA ==
    (/\ AllDealtL
     /\ CarryRestA
     /\ RecovQuietA
     /\ \E e \in TallyEdges : HasReleaseL(e))
        => BalA(D) + BalA(E) <= 0

(* Witness probe (deliberately FALSE, scratch, -simulate): the ceiling is
   REACHED — the coalition really holds the +1 transient (which is also
   just the payee's intended payment on the clean ending). *)
ProbeNoCoalitionPeak == BalA(D) + BalA(E) < 1

==============================================================================
