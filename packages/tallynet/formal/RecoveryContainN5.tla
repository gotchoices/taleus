--------------------------- MODULE RecoveryContainN5 ---------------------------
(***************************************************************************)
(* Recovery on the CONTAINMENT topology (13.4881): the exact               *)
(* ContainN5Equiv constants — ring A-B-C-D-E, Voters = Participants,       *)
(* Byzantine = {C}, strict majority 3/5, AllowVoteEquiv = TRUE (f = 1) —   *)
(* with the commit-wins base + the recovery layer.  N = 5 is the smallest  *)
(* ring with a tally edge REMOTE from the byzantine node: ByzNbhd =        *)
(* {B, C, D} and RemoteEdges = {{E, A}}, NON-EMPTY (pinned by the ASSUME   *)
(* below — on N <= 4 containment claims pass vacuously, Settlement.tla's   *)
(* ByzNbhd trap).                                                          *)
(*                                                                         *)
(* WHAT IS CLAIMED HERE.  Under the corrected rule this topology SPLITS a  *)
(* remote honest party (README § 13.45 ContainN5Equiv: Containment         *)
(* VIOLATED).  Under the commit-wins base the DECISION-layer split still   *)
(* arises transiently and heals (README § 13.486 CommitWinsContainN5 —     *)
(* which therefore does NOT check Atomicity/Containment/EdgeContainment    *)
(* as state invariants, and neither does this config: a provisional void   *)
(* beside a commit, remote parties included, is the state commit-wins      *)
(* admits; the heal is CommitStable + the ProbeNoFlip witness recorded     *)
(* there).  Recovery's claim sits at the VALUE layer: once the chits       *)
(* stand and the wave has run, NO honest party — in particular neither     *)
(* endpoint of the remote edge {E, A} — is left short.                     *)
(* SettledNoHonestShort carries that claim; RemoteBalances pins the two    *)
(* remote endpoints exactly.                                               *)
(*                                                                         *)
(* GEOMETRY (wrap discipline, same as RecoveryCircular): flow A -> B -> C  *)
(* -> D -> E -> A; RIdx 2..6, wrap {E,A} at 6.  X = C at position 3, so   *)
(*   reversible: {{A,B}, {B,C}}          (RIdx 2,3 <= 3)                   *)
(*   standing:   {{C,D}, {D,E}, {E,A}}   (RIdx 4,5,6 > 3)                  *)
(* Steady state: Bal(A) = +1 (originator ahead, as on every ring arc       *)
(* repair), Bal(B) = 0, Bal(C) = -1 (X bears the amount), Bal(D) = 0,      *)
(* Bal(E) = 0.                                                             *)
(*                                                                         *)
(* Checked (SPECIFICATION RSpec): INVARIANTS TypeInvariantR,               *)
(* SettledNoHonestShort, XBearsAmount, GeometryInvN5, WaveOrderedN5,       *)
(* PayeeSideNeverReversedN5, RemoteBalances, ReversedStaysReversible,      *)
(* VoidSafety; PROPERTIES RecoveryStable, CommitStable, BoundaryMonotone.  *)
(* Expected: ALL HOLD.  Non-vacuity: ProbeNoFullRecovery VIOLATED from     *)
(* scratch-RecoveryContainN5Probe.cfg — the wave really runs on this       *)
(* topology (both reversible tallies reversed, every chit good), so the    *)
(* green verdicts are not a missed-wave artefact.                          *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base).  BFS is slow at N = 5 (the       *)
(* 13.45 note); the checked run SIMULATES:                                 *)
(*   ./bin/tlc -simulate -depth 80 -fpmem 0.5 \                            *)
(*       -metadir /var/tmp/tlc/<run> RecoveryContainN5.tla                 *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A, B, C, D, E}
ByzantineValue == {C}
CrashedValue   == {}
CommitNeedValue == 3
VoidNeedValue   == 3
TimeLimitValue == 0
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == TRUE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == TRUE

(* Pin the containment topology exactly as ContainN5Equiv does — and that
   the remote edge set is NON-EMPTY, so the no-remote-harm claim is not
   vacuous (the N <= 4 ByzNbhd trap). *)
ASSUME ByzNbhd = {B, C, D} /\ RemoteEdges = {{E, A}}

(* Pin the ring's five tally edges including the wrap {E, A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* The arc from the originator to X = C, and nothing past it — the wrap
   {E,A} (RIdx 6) in particular stands. *)
GeometryInvN5 ==
    ReversibleEdges = IF ProducedEquivs = {} THEN {} ELSE {{A, B}, {B, C}}

WaveOrderedN5 == recov[{B, C}] => recov[{A, B}]

PayeeSideNeverReversedN5 ==
    ~recov[{C, D}] /\ ~recov[{D, E}] /\ ~recov[{E, A}]

(* The remote edge's endpoints in the recovered steady state: E even, the
   originator A one unit ahead — neither short (remote harm repaired). *)
RemoteBalances ==
    (ProducedEquivs # {} /\ WaveDone) => (Bal(E) = 0 /\ Bal(A) = 1)

==============================================================================
