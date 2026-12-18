--------------------------- MODULE LocalCircular -------------------------------
(***************************************************************************)
(* Local lift L0 on a CIRCULAR route (13.48961): ring <<A,B,C,D,E>>, the   *)
(* originator A both payer and payee — terminus = originator, so rule 1's  *)
(* "the payee alone signs the outcome" puts the one pen in A's hand        *)
(* (Voters = {A}, 1/1, commit-wins).  Crashed = {C}: one ordinary ring     *)
(* member may go dark.  Clock live (Expire 1 + Grace 0 < TimeLimit 2),     *)
(* SeekFirst = FALSE, recovery layer disarmed.                             *)
(*                                                                         *)
(* GEOMETRY.  A cycle has no message-only closing link — every adjacency   *)
(* is a tally, including the WRAP edge {E,A} (its receiver A sits at       *)
(* sequence position 1 but the edge delivers at the END of the flow —      *)
(* RIdx = Pos(Giver)+1 is uniform, the RecoveryCircular wrap note).  On a  *)
(* ring Intended(n) = 0 for EVERYONE (each member both gives and           *)
(* receives one unit), so any BalL(n) < 0 is a real loss, and the generic  *)
(* ProbeNoStrandL (whose guard is Intended(n) >= 0) is the strand          *)
(* witness with no per-config probe needed: a ring member whose receive    *)
(* was released while its give ratified ends short exactly as a polyline   *)
(* intermediary does — the L0 harm is route-shape-independent.             *)
(*                                                                         *)
(* Release-wise every ring tally is an ordinary two-party tally: A may     *)
(* sign the wrap {E,A}'s release like any receiver (and being the sole     *)
(* voter does not change that — the duty's "produce the commit" arm,       *)
(* Classify(held[A]) # "commit", blocks it only once A HOLDS the proof,    *)
(* and A holding the proof is A having its own vote plus the full promise  *)
(* set).                                                                   *)
(*                                                                         *)
(* Expected (checked): the generic L0 holding set HOLDS (SettledNoHonest-  *)
(* ShortL's clean ending and VoidEndEvenL's all-void ending are both ring  *)
(* states: full circulation or clean abort, everyone at 0); the mixed      *)
(* endings are the finding, witnessed by scratch-LocalCircularStrand       *)
(* (ProbeNoStrandL VIOLATED).                                              *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalCircular.tla    *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {A}              \* originator = terminus: A holds the pen
ByzantineValue == {}
CrashedValue   == {C}              \* one ordinary ring member may go dark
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

(* Pin the ring shape: FIVE tally edges including the wrap {E, A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

==============================================================================
