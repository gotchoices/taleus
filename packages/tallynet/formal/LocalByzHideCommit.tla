--------------------------- MODULE LocalByzHideCommit --------------------------
(***************************************************************************)
(* Local lift adversarial (13.48964), ATTACK: HIDE THE COMMIT.  Linear     *)
(* <<A,B,C,D>> (the LocalCarriedPayee constants), the BYZANTINE PAYEE D    *)
(* (sole voter) armed with ByzQuietVote (switch ByzQuietCommitOn): it may  *)
(* sign its C into its own held set and broadcast NOTHING — reveal later   *)
(* via ordinary Push, or never.  L1 carried release on, recovery off.      *)
(*                                                                         *)
(* THE SHAPE EXPECTED (verified by run + the scratch witness): hiding the  *)
(* commit is SELF-HARM under L1.  While the commit is hidden, every        *)
(* honest receiver's Classify stays # "commit", so the ordinary releases   *)
(* fire past the window and the carried wave runs payer -> payee; D's own  *)
(* receive-tally {C,D} is carried-released by honest C, and a LATE         *)
(* reveal ratifies edges but revives nothing (release outranks commit —    *)
(* no orig lands on a released tally): the hider forfeits its own payment  *)
(* (BalA(D) = 0), nobody honest is short at rest (CarriedContainmentA).    *)
(* Note Finalize is honest-gated, so the hidden C ratifies no edge until   *)
(* an honest holder sees it.  PROOF trail: NONE — a withheld commit is     *)
(* indistinguishable from a voter that never voted plus an outage (C9);    *)
(* the late-revealed C is well-formed and attributable but proves only     *)
(* lateness, which no record dates.                                        *)
(*                                                                         *)
(* The L2a leg is ARGUED, not run (README): a surfaced commit +            *)
(* confirmation heals honest parties via ReassertL; the byzantine payee's  *)
(* own receive stays dead — honest ReassertL excludes byzantine signers.   *)
(*                                                                         *)
(* NO ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> LocalByzHideCommit.tla *)
(***************************************************************************)

EXTENDS Local, Integers, TLC

CONSTANTS A, B, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter (rule 1)
ByzantineValue == {D}              \* ... and it is the cheat
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire + Grace <= TimeLimit: window open
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE       \* no double-sign here: hiding only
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
SwitchOn == TRUE                   \* cfg override target for the byz switch

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only.  Containment pins: the cheat's neighbourhood and what is
   remote to it. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}
ASSUME ByzNbhd = {C, D}
ASSUME RemoteEdges = {{A, B}}

(* Witness probe (deliberately FALSE, scratch cfg, -simulate): the hider's
   forfeit ending is reachable — every tally released, the payee's own
   receive LATE-RATIFIED by the revealed commit (edge commit, value dead),
   and the hider at exactly 0: it forfeited its own payment. *)
ProbeNoHiderForfeit ==
    ~(/\ \A e \in TallyEdges : HasReleaseL(e)
      /\ edge[PayeeEdgeL] = "commit"
      /\ BalA(D) = 0)

==============================================================================
