------------------------------ MODULE LiveBallot ------------------------------
(***************************************************************************)
(* Liveness layer over Ballot.tla (13.92): once messages arrive on time,   *)
(* does voting in numbered ballots always reach a decision — and who can   *)
(* still hold it up?                                                       *)
(*                                                                         *)
(* ADDITIVE.  Ballot.tla is untouched (byte-identical to 13.91); this      *)
(* module EXTENDS it.  Every live action below is its base action          *)
(* CONJOINED with an extra guard (LiveX == X /\ G), and LiveNext's other   *)
(* disjuncts are base actions (EvidenceAppears gated by a constant), so    *)
(* LiveNext => Next and LiveSpec => Spec: every behaviour of LiveSpec is a *)
(* behaviour of Spec, and every 13.91 safety verdict carries over to every *)
(* live config unchanged.  CHECK WHEN EDITING: a live action that ENABLES  *)
(* anything its base action forbids breaks this refinement and voids the   *)
(* carry-over.                                                             *)
(*                                                                         *)
(* TIMELINESS.  One constant, SyncFrom: ballots numbered SyncFrom and      *)
(* above are TIMELY ("messages arrive on time from some point on");        *)
(* SyncFrom = MaxBallot + 1 means never.  In a timely ballot an honest,    *)
(* non-dark voter waits for what a timely network would have delivered:    *)
(*                                                                         *)
(*  - LEAVING a timely ballot b requires that every live voter has reached *)
(*    b and voted in it, that this voter has seen the highest vote quorum  *)
(*    existing at ballots <= b, and that if a vote quorum exists in b this *)
(*    voter has confirmed in b.                                            *)
(*  - PROPOSING in a timely ballot requires the proposer to have seen the  *)
(*    highest vote quorum existing at earlier ballots.                     *)
(*  - VOTING in a timely ballot: leaderless, a voter first sees the        *)
(*    highest vote quorum existing at that moment (at ballots strictly     *)
(*    below its own — a quorum AT its own ballot is handled by Confirm,    *)
(*    which fairness drives, so no vote can cite it anyway); proposer      *)
(*    variant, while the ballot's proposer is live the timeout vote is     *)
(*    disabled UNTIL the proposer's proposal is visible and this voter     *)
(*    cannot follow it (unjustified, or forbidden by the voter's lock) —   *)
(*    the voter waits for the proposal, not on it.  The base model's       *)
(*    TimeoutVote is documented as exactly that fallback ("a timeout, or   *)
(*    an unjustified / lock-forbidden proposal"); a first version of this  *)
(*    guard dropped the fallback whenever the proposer was live, and TLC   *)
(*    found the liar exploiting it into a genuine deadlock (reveal a       *)
(*    conflicting quorum right after an honest proposal: followers lock    *)
(*    above the proposal and could neither follow nor time out — see       *)
(*    findings/ballot-voting.md § liveness, hypothesis 3).  A liar or     *)
(*    dark proposer is not live, so voters can always time out of its      *)
(*    ballot.                                                              *)
(*                                                                         *)
(* FLOOD UNSOUND HERE.  These guards test the ABSENCE of unseen quorums    *)
(* (a voter may not act until it has caught up), so ByzFlood — sound for   *)
(* the safety invariants precisely because no guard tested absence — would *)
(* here DISABLE honest actions a staged reveal leaves enabled, cutting     *)
(* behaviours a real liar has.  Every live config must set                 *)
(* ByzFlood = FALSE; a liar signs through ByzSign only, with NO fairness:  *)
(* it may stay silent forever or reveal any menu fact at any moment.       *)
(*                                                                         *)
(* FAIRNESS.  Weak fairness on every live voter's Learn, GiveUp, Vote0,    *)
(* vote (live variants), propose, FollowProposal, Observe, Confirm and     *)
(* advance.  None on ByzSign (the adversary owes nothing).  None on        *)
(* EvidenceAppears: the constant EvidenceMay removes the action entirely   *)
(* when FALSE (the promise set never completes), and when TRUE the         *)
(* evidence may still appear arbitrarily late or never.                    *)
(*                                                                         *)
(* WHY THE GUARDS CANNOT DEADLOCK A TIMELY BALLOT (within the liar         *)
(* budget).  Leaving b waits on (a) everyone voting in b — driven by vote  *)
(* fairness: leaderless, the vote guard waits only on Observe, which       *)
(* fairness also drives and which terminates (seen climbs, bounded by      *)
(* MaxBallot); proposer variant, either the ballot's proposer is not live  *)
(* (fallback free), or fairness delivers its proposal (LivePropose waits   *)
(* only on Observe) and each voter then follows it or, if it cannot — the  *)
(* proposal unjustified or lock-forbidden — takes the fallback, which the  *)
(* guard enables exactly then; (b) confirming a quorum in b — Confirm is   *)
(* then enabled and stays so (quorums never dissolve), so fairness drives  *)
(* it, and within the budget a ballot holds at most one quorum, so one     *)
(* confirm per ballot suffices.                                            *)
(* The one corner where a voter can no longer vote in b (its seen reached  *)
(* b itself) implies a quorum exists in b while every live voter is still  *)
(* at or below b — then fairness drives Q confirms in b and the lift is    *)
(* DECIDED, which is where Terminates stops caring.  Over budget (too      *)
(* many dark or lying voters) the stall that remains is the genuine        *)
(* protocol stall under test, not a modelling artifact: every guard waits  *)
(* only on live voters.                                                    *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc <LiveConfig>.tla         *)
(* Model-checking mode ONLY (-simulate cannot check temporal properties);  *)
(* no CONSTRAINT, no SYMMETRY, no flood (README § liveness discipline).    *)
(***************************************************************************)

EXTENDS Ballot

CONSTANTS
    SyncFrom,     \* ballots >= SyncFrom are timely; MaxBallot + 1 = never
    EvidenceMay   \* FALSE removes EvidenceAppears: the promise set never completes

ASSUME SyncFrom \in 0..(MaxBallot + 1)
ASSUME EvidenceMay \in BOOLEAN

Timely(bb) == bb >= SyncFrom

(* w has seen a vote quorum at the highest ballot <= cap at which any      *)
(* exists (ties at one ballot need only the ballot, not every value: seen  *)
(* tracks the highest BALLOT, which is all later votes cite).              *)
SeenHighestUpTo(w, cap) ==
    \A bb \in 0..cap :
        (\E xx \in Vals : VoteQuorum(bb, xx)) => seenB[w] >= bb

--------------------------------------------------------------------------------
(* Live variants: base action /\ timely guard.  Untimely ballots keep the  *)
(* base behaviour (free-running).                                          *)

LiveAdvance(w) ==
    /\ Advance(w)
    /\ Timely(ballot[w]) =>
         /\ \A u \in ActiveVoters : /\ ballot[u] >= ballot[w]
                                    /\ OwnVoteAt(u, ballot[w])
         /\ SeenHighestUpTo(w, ballot[w])
         /\ (\E xx \in Vals : VoteQuorum(ballot[w], xx)) =>
                OwnConfirmAt(w, ballot[w])

LiveVoteLater(w) ==
    /\ VoteLater(w)
    /\ Timely(ballot[w]) => SeenHighestUpTo(w, ballot[w] - 1)

LivePropose(w) ==
    /\ Propose(w)
    /\ Timely(ballot[w]) => SeenHighestUpTo(w, ballot[w] - 1)

(* The fallback vote: free in an untimely ballot or under a non-live       *)
(* proposer; under a live proposer in a timely ballot, only once the       *)
(* proposer's proposal exists and THIS voter cannot follow it.  (A live    *)
(* proposer signs at most one proposal per ballot — HonestOneFace — so     *)
(* the existential is that proposal.)                                      *)
LiveTimeoutVote(w) ==
    /\ TimeoutVote(w)
    /\ Timely(ballot[w]) =>
         \/ ProposerOf(ballot[w]) \notin ActiveVoters
         \/ \E p \in facts :
                /\ p.kind = "propose"
                /\ p.b = ballot[w]
                /\ p.v = ProposerOf(ballot[w])
                /\ ~(/\ JustifiedAt(p.b, p.x, p.pol)
                     /\ \/ lockB[w] = -1
                        \/ lockB[w] <= p.pol
                        \/ lockV[w] = p.x)

LiveNext ==
    \/ EvidenceMay /\ EvidenceAppears
    \/ \E w \in ActiveVoters :
           \/ Learn(w) \/ GiveUp(w) \/ LiveAdvance(w)
           \/ LiveVoteLater(w) \/ LivePropose(w)
           \/ FollowProposal(w) \/ LiveTimeoutVote(w)
           \/ \E xx \in Vals : Vote0(w, xx) \/ Confirm(w, xx)
           \/ \E bb \in Ballots, xx \in Vals : Observe(w, bb, xx)
    \/ ByzSign

Fairness ==
    \A w \in ActiveVoters :
        /\ WF_vars(Learn(w))
        /\ WF_vars(GiveUp(w))
        /\ WF_vars(\E xx \in Vals : Vote0(w, xx))
        /\ WF_vars(LiveVoteLater(w))
        /\ WF_vars(LivePropose(w))
        /\ WF_vars(FollowProposal(w))
        /\ WF_vars(LiveTimeoutVote(w))
        /\ WF_vars(\E xx \in Vals : Confirm(w, xx))
        /\ WF_vars(\E bb \in Ballots, xx \in Vals : Observe(w, bb, xx))
        /\ WF_vars(LiveAdvance(w))

LiveSpec == Init /\ [][LiveNext]_vars /\ Fairness

(* Fairness never changes which STATES are reachable, so probes (safety    *)
(* invariants whose violation is a reachability witness) run against this  *)
(* fairness-free form of the live spec — same states, no TLC liveness      *)
(* machinery.                                                              *)
LiveReachSpec == Init /\ [][LiveNext]_vars

--------------------------------------------------------------------------------
(* Properties. *)

Decided(xx) == Cert(xx)

Terminates == <>(Decided("yes") \/ Decided("no"))

(* Where the promise set never completes (EvidenceMay = FALSE) the lift    *)
(* must end void with no person involved.                                  *)
EventuallyVoid == <>Decided("no")

(* ------------------------------------------------------------------------
   Terminates as a plain invariant (for carriers whose temporal search is
   out of reach).  The live state graph is a DAG: every action strictly
   grows a monotone component — facts (votes, confirms, proposals,
   ByzSign), ballot (Advance), seenB (Observe, Confirm), or a one-way flag
   (evidence, hasEvidence, gaveUp) — so no behaviour revisits a state, and
   every behaviour eventually stutters forever at one state.  Weak
   fairness forbids stuttering forever where a fair action is enabled
   (fair = the honest actions in Fairness; ByzSign and EvidenceAppears
   are not fair, so they may stay enabled).  Hence under LiveSpec:

     Terminates  <=>  every reachable state where no fair action is
                      enabled satisfies Decided("yes") \/ Decided("no").

   (=>: a fair-quiescent undecided state, reached and then stuttered at
   forever, is a fair behaviour violating Terminates.  <=: any fair
   behaviour stutters from some point at a state S; were a fair action
   enabled at S it would have to fire, so S is fair-quiescent, so S is
   decided.)  QuiescentDecided below is that right-hand side, checkable
   as an INVARIANT under LiveReachSpec with no liveness machinery.

   NOTE: this equivalence rests on the DAG premise above — every action
   strictly GROWS a monotone component and shrinks none.  An action that
   shrinks one (a fact retraction, a lock or ballot reset, lowering seenB)
   would admit cycles and void QuiescentDecided <=> Terminates SILENTLY,
   with no parse or run error.  When adding an action, re-check the premise
   and that both forms still agree where both can run.                     *)

FairNext ==
    \E w \in ActiveVoters :
        \/ Learn(w) \/ GiveUp(w) \/ LiveAdvance(w)
        \/ LiveVoteLater(w) \/ LivePropose(w)
        \/ FollowProposal(w) \/ LiveTimeoutVote(w)
        \/ \E xx \in Vals : Vote0(w, xx) \/ Confirm(w, xx)
        \/ \E bb \in Ballots, xx \in Vals : Observe(w, bb, xx)

QuiescentDecided ==
    (~ ENABLED FairNext) => (Decided("yes") \/ Decided("no"))

--------------------------------------------------------------------------------
(* Trace-strength invariants for the unattributability claim (lift-model   *)
(* C9): on a config whose liar menu contains no same-slot double and no    *)
(* confirm, the liar leaves neither provable fault — checked over EVERY    *)
(* reachable state, which is stronger than checking the one failing trace. *)

LiarNoFault == \A w \in Byz : ~SameSlotDouble(w) /\ ~LockBreak(w)

(* Every vote the liar signed counts.  Only sound as an invariant when the *)
(* menu holds exclusively always-counting votes (ballot-0 with pol = -1,   *)
(* or no with pol = -1); a menu with a citing vote can sign it before its  *)
(* quorum exists, so there check the stall trace instead.                  *)
AllLiarVotesCount == \A f \in VF : f.v \in Byz => CountsVote(f)

--------------------------------------------------------------------------------
(* Probes: deliberately FALSE invariants for the scratch-LiveBallot*.cfg   *)
(* configs (SPECIFICATION LiveReachSpec).  A violation is the reachability *)
(* witness; see the formal README probe convention.  Ballot.tla's          *)
(* ProbeNoLateYesAfterDivide / ProbeNoLateNoAfterDivide / ProbeNoBallot0-  *)
(* Cert are inherited and used unchanged.                                  *)

(* Each outcome really reached under the live action set. *)
ProbeNoYesCert == ~Cert("yes")
ProbeNoNoCert  == ~Cert("no")

(* The unanimous fast path: a certificate really forms AT ballot 0. *)
ProbeNoYesCertAt0 == ~CertAt(0, "yes")

(* An honest voter really locks in ballot 1 while nothing is decided yet — *)
(* meaningful in the proposer configs whose ballot-1 proposer is the liar: *)
(* the lock comes from a liar-led ballot, and the config's Terminates      *)
(* verdict shows the next honest proposer is still followed past it.       *)
ProbeNoLockAtBallot1Undecided ==
    ~(\E w \in ActiveVoters :
          lockB[w] = 1 /\ ~Cert("yes") /\ ~Cert("no"))

================================================================================
