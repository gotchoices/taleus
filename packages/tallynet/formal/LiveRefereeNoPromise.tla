--------------------------- MODULE LiveRefereeNoPromise -----------------------
(***************************************************************************)
(* Liveness configuration (13.485, one-honest-referee family): the         *)
(* SUBSTANTIVE new liveness fact — a single honest referee keeps the lift   *)
(* LIVE even when a participant goes silent (never promises).  The lift     *)
(* does not hang: it resolves to VOID, on the EVIDENCE of the referee's     *)
(* signed deadline vote (C9/R22), never on silence.                         *)
(*                                                                         *)
(* Ring A-B, Voters = {R} (the lone off-route referee, honest),             *)
(* CommitNeed = VoidNeed = 1, corrected rule.  Byzantine = {B}: B is the    *)
(* NON-PROMISER.  Deadline LIVE: TimeLimit = Expire = 1, so under           *)
(* WF_vars(Tick) the clock really reaches the deadline and DeadlineVote     *)
(* becomes enabled.                                                         *)
(*                                                                         *)
(* WHY THE NON-PROMISER MUST BE BYZANTINE (not a crashed honest node).      *)
(* Resolves ranges over HonestParticipants == Participants \ Byzantine, and *)
(* it needs every honest participant to leave "pending".  A node that       *)
(* "never promises" must therefore be OUTSIDE HonestParticipants, or it     *)
(* fails Resolves trivially:                                                *)
(*   - A byzantine node gets NO fairness (see Settlement.Fairness), so it   *)
(*     is free to never promise — and it is excluded from                   *)
(*     HonestParticipants, so Resolves does not demand IT resolve.  Here    *)
(*     HonestParticipants = {A}: only the honest participant A must finish. *)
(*   - A *crashed honest* participant would instead leave its OWN decision  *)
(*     pending forever (no retransmit is modelled, and Finalize requires    *)
(*     n \notin down), failing Resolves for a MODELLING reason, not a       *)
(*     protocol one.  So the silent participant is modelled as byzantine    *)
(*     (free to stay silent, outside the honest set), which is the sound    *)
(*     way to ask "does the HONEST remainder still resolve".                *)
(* A reviewer should confirm HonestParticipants excludes B and that the     *)
(* remaining honest participant A does resolve.                             *)
(*                                                                         *)
(* THE STORY (Resolves HOLDS, to void).  A promises P_A.  B (byzantine,     *)
(* unfair) may stay silent forever, so the promise set {P_A, P_B} need      *)
(* never complete and R can never Vote commit.  But R is honest and fair:   *)
(* past Expire, DeadlineVote(R) is enabled and STAYS enabled (R is the only *)
(* voter, so Classify(held[R]) stays "pending" until R itself votes), so    *)
(* WF forces R to sign a deadline NC_R — a signed vote, NOT mere silence    *)
(* (C9).  SettlesVoid(1) holds at V = 1, so void settles; fair Push +       *)
(* DeliverTo(A) + Finalize(A) carry NC_R to A and A finalises void.         *)
(* If instead B equivocates its promise (ByzEquivocate: P_B and NP_B),      *)
(* R may complete the promise set and Vote commit (A then commits) or       *)
(* RefuseVote on the NP (A then voids) — every branch still ends with R     *)
(* casting exactly one vote face (guarded by ~HasVoteFace) that reaches A,  *)
(* so A resolves in ALL fair behaviours.  Hence a non-promising / absent    *)
(* participant causes a VOID, never a hang.                                 *)
(*                                                                         *)
(* SHRINK (measured, not constrained — 13.46 rule).  The nominal A-B-C ring *)
(* + referee (4 nodes) with a LIVE deadline is past the liveness budget:    *)
(* 13.46 already measured that ANY 3-node config with a live vote/deadline  *)
(* race is ~10^7-10^8 states, and a 4th (referee) node with broadcast Peers *)
(* reach only enlarges it (cf. the quiescent A-B-C + referee measured at    *)
(* >790 K distinct and climbing in LiveReferee's header).  A CONSTRAINT     *)
(* would be unsound under a PROPERTY, so the never-promises case is carried *)
(* on this smallest carrier: the A-B ring + referee (3 nodes), one honest   *)
(* participant A, one byzantine non-promiser B, one honest referee R.       *)
(*                                                                         *)
(* Checked with SPECIFICATION LiveSpec and PROPERTY Resolves.  Expected:    *)
(* Resolves HOLDS (to void), exhaustively.  The four safety invariants are  *)
(* checked too (a lone honest voter cannot split, so they hold).            *)
(*                                                                         *)
(* LIVENESS DISCIPLINE (13.46): model-checking mode only; NO CONSTRAINT;    *)
(* NetGC = TRUE (sound); AllowLoss = FALSE (no retransmit modelled).        *)
(* Expected outcome: NO violation, exhaustive (see README.md § Findings).   *)
(***************************************************************************)

EXTENDS Settlement, Integers, TLC

CONSTANTS A, B, R

CyclesValue    == { <<A, B>> }
PolylinesValue == {}
VotersValue    == {R}
ByzantineValue == {B}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1          \* deadline LIVE: clock reaches Expire under WF(Tick)
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "corrected"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)

(* Startup pins: one off-route honest referee; the non-promiser B is a
   byzantine participant, so HonestParticipants is exactly {A} — the one
   honest participant Resolves demands finish. *)
ASSUME Referees = {R}
ASSUME HonestParticipants = {A}
ASSUME B \in Byzantine /\ B \in Participants

(* Vacuity probe (see CorrectedSoleReferee.tla): a deliberately FALSE
   "invariant" checked from a scratch .cfg under Spec; its violation
   witnesses that the resolution really runs through the referee's DEADLINE
   NC vote with the non-promiser absent — not vacuously.  The conjuncts:
   R holds its own NC (R voted void); R holds NO NP, so that NC came from
   DeadlineVote, not RefuseVote (the only other honest NC path); R never saw
   B's promise (B is the non-promiser); the clock is past Expire; and the
   honest participant A has finalised void.  A violation is a reachable
   state meeting all five. *)
ProbeNoDeadlineVoid ==
    ~( /\ Sig(R, "NC") \in held[R]
       /\ ~(\E s \in held[R] : s.face = "NP")
       /\ ~(Sig(B, "P") \in held[R])
       /\ now >= Expire
       /\ decision[A] = "void" )

==============================================================================
