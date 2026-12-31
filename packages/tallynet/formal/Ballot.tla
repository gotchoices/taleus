-------------------------------- MODULE Ballot --------------------------------
(***************************************************************************)
(* Voting in numbered ballots (13.91): a STANDALONE model of the voters    *)
(* only.  It does NOT extend Settlement.tla and models no participants, no *)
(* delivery and no balances.  The question: when votes are bound to a      *)
(* numbered ballot — a voter whose deadline passes gives up on the current *)
(* ballot and moves to the next instead of casting a final void — can one  *)
(* lying voter still make two honest parties settle the same lift opposite *)
(* ways?                                                                   *)
(*                                                                         *)
(* ABSTRACTION.  One global, grow-only set `facts` of signed facts; there  *)
(* is no message bag.  Asynchrony is modelled the usual way for this       *)
(* style: an honest action may fire whenever the facts it needs exist, and *)
(* need never fire (so selective reveal and late reveal by a liar are both *)
(* covered — each honest voter may or may not act on any fact that         *)
(* exists).  Unforgeability is structural, as in Settlement.tla: no action *)
(* creates a fact bearing another voter's id.  How a decision reaches the  *)
(* lift's participants is ARGUED, not modelled: a participant settles only *)
(* on a decision certificate (lift-model R25/R26), so if two conflicting   *)
(* certificates cannot exist, no two participants can settle opposite      *)
(* ways.                                                                   *)
(*                                                                         *)
(* FACTS (all carry the signer; arrival order is never read):             *)
(*   vote(b, x, pol)   — in ballot b I vote x ("yes" = commit, "no" =      *)
(*                       void); pol cites the earlier ballot whose vote    *)
(*                       quorum for x licenses this vote, or -1 for none.  *)
(*   confirm(b, x)     — I have seen a vote quorum for x in ballot b.      *)
(*   propose(b, x, pol)— ballots >= 1, proposer variant only.             *)
(*                                                                         *)
(* COUNTS.  A fact counts only if justified; every rule ignores a fact     *)
(* that does not count.  A ballot-0 vote counts iff pol = -1 (an honest    *)
(* ballot-0 vote always cites -1, so the ticket's "always counts" and      *)
(* this reading agree on honest facts; a liar's malformed ballot-0 vote    *)
(* citing a ballot is simply ignored, like its pol >= b votes).  A vote at *)
(* ballot b >= 1 counts iff (pol = -1 and x = "no") or (pol < b and a vote *)
(* quorum for x exists at ballot pol).  A confirm counts iff the cited     *)
(* vote quorum exists.  "Counts" is defined ballot by ballot from 0 upward *)
(* and asks only that facts EXIST, so it is monotone in `facts`: a fact    *)
(* that does not count yet may start to count later, and never stops.      *)
(* CountUnjustified = TRUE is the control that disables the whole check    *)
(* (every vote and confirm counts whatever it cites).                      *)
(*                                                                         *)
(* FLOOD SOUNDNESS.  ByzFlood = TRUE puts the whole ByzMenu in the initial *)
(* fact set.  This maximal adversary is sound FOR THE SAFETY INVARIANTS    *)
(* ONLY, by this argument: every honest guard below is monotone in the     *)
(* liar-signed part of `facts` — each tests (a) the EXISTENCE of facts     *)
(* (quorums, proposals), never their absence, (b) the absence only of the  *)
(* acting voter's OWN facts (OwnVoteAt etc.), which the flood never adds,  *)
(* and (c) the voter's local state.  "Counts" is itself defined by         *)
(* existence only and is monotone in `facts`.  So making every liar fact   *)
(* exist from the start never disables an honest action that some staged   *)
(* reveal would have enabled, and never forces one to fire (actions remain *)
(* optional): every fact-set/local-state combination reachable under any   *)
(* staged reveal of ByzMenu is reachable under the flood.  Any guard that  *)
(* tested absence of another's fact would break this argument — the module *)
(* contains none (re-check when extending).  The argument says nothing     *)
(* about liveness; the liveness ticket must not flood.                     *)
(*                                                                         *)
(* MENU NOTE.  In LEADERLESS configs the liar menus omit propose facts:    *)
(* no leaderless guard or counting rule ever reads a proposal, so flooded  *)
(* proposals would be inert — they cannot change honest behaviour or       *)
(* certificates, and could only ADD fault evidence (same-slot doubles),    *)
(* making SplitAttributable easier.  Omitting them is the conservative     *)
(* direction.  Proposer configs flood the full menu, proposals included.   *)
(*                                                                         *)
(* SYMMETRY.  TLC symmetry over the honest (and separately the liar)      *)
(* voters is sound in LEADERLESS safety configs only: with UseProposer =   *)
(* FALSE nothing reads VoterSeq, so interchangeable voters stay            *)
(* interchangeable.  Do NOT declare symmetry when UseProposer is on (the   *)
(* rotation orders the voters).                                            *)
(*                                                                         *)
(* Run from packages/tallynet/formal/:  ./bin/tlc <Config>.tla            *)
(***************************************************************************)

EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
    Voters,           \* the voter set
    Byz,              \* liars: may sign any fact in ByzMenu bearing their id
    Dark,             \* honest voters that never act
    Q,                \* vote quorum / decision certificate size
    MaxBallot,        \* ballots are 0..MaxBallot (a model bound, not a rule)
    UseProposer,      \* FALSE = leaderless variant, TRUE = proposer variant
    VoterSeq,         \* rotation order for proposers (read only if UseProposer)
    ByzMenu,          \* the facts a liar may ever sign
    ByzFlood,         \* TRUE: the whole ByzMenu is in the initial fact set
    CountUnjustified  \* TRUE: every vote/confirm counts whatever it cites
                      \* (the control showing what the citation buys)

ASSUME Byz \subseteq Voters
ASSUME Dark \subseteq (Voters \ Byz)
ASSUME Q \in 1..Cardinality(Voters)
ASSUME MaxBallot \in Nat
ASSUME UseProposer \in BOOLEAN
ASSUME ByzFlood \in BOOLEAN
ASSUME CountUnjustified \in BOOLEAN
ASSUME /\ VoterSeq \in Seq(Voters)
       /\ Len(VoterSeq) >= 1
ASSUME UseProposer =>
         /\ Len(VoterSeq) = Cardinality(Voters)
         /\ \A i, j \in 1..Len(VoterSeq) : i # j => VoterSeq[i] # VoterSeq[j]

Vals    == {"yes", "no"}
Ballots == 0..MaxBallot
Pols    == {-1} \cup Ballots

HonestVoters == Voters \ Byz          \* includes Dark
ActiveVoters == HonestVoters \ Dark   \* the honest voters that act

VoteFact(w, bb, xx, pp)    == [kind |-> "vote",    v |-> w, b |-> bb, x |-> xx, pol |-> pp]
ConfirmFact(w, bb, xx)     == [kind |-> "confirm", v |-> w, b |-> bb, x |-> xx]
ProposeFact(w, bb, xx, pp) == [kind |-> "propose", v |-> w, b |-> bb, x |-> xx, pol |-> pp]

VoteU    == { VoteFact(w, bb, xx, pp) :
                w \in Voters, bb \in Ballots, xx \in Vals, pp \in Pols }
ConfirmU == { ConfirmFact(w, bb, xx) :
                w \in Voters, bb \in Ballots, xx \in Vals }
ProposeU == { ProposeFact(w, bb, xx, pp) :
                w \in Voters, bb \in 1..MaxBallot, xx \in Vals, pp \in Pols }
FactU    == VoteU \cup ConfirmU \cup ProposeU

(* Menu helpers for the companion configs. *)
FullMenu(S)        == { f \in FactU : f.v \in S }
VoteConfirmMenu(S) == { f \in FactU : f.v \in S /\ f.kind # "propose" }

ASSUME ByzMenu \subseteq { f \in FactU : f.v \in Byz }

VARIABLES
    facts,        \* the global, grow-only set of signed facts
    ballot,       \* [Voters -> Ballots]: each voter's current ballot
    lockB, lockV, \* the voter's lock: ballot (-1 = none) and value
    seenB, seenV, \* highest-ballot vote quorum the voter has seen (-1 = none)
    hasEvidence,  \* the voter holds the complete promise set
    gaveUp,       \* the voter's own deadline passed / it holds a refusal
    evidence      \* the complete promise set exists (environment)

vars == <<facts, ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

--------------------------------------------------------------------------------
(* Counting.  Bottom-up over 0..MaxBallot: level bb adds the ballot-bb     *)
(* votes whose citation is backed by a counted quorum at a strictly        *)
(* earlier ballot, so the definition is well-founded.  Monotone in facts.  *)

VF == { f \in facts : f.kind = "vote" }

CountedVotes ==
    IF CountUnjustified THEN VF
    ELSE LET F[bb \in Ballots] ==
             IF bb = 0
             THEN { f \in VF : f.b = 0 /\ f.pol = -1 }
             ELSE LET Prev == F[bb - 1]
                      QuorumPrev(pb, xx) ==
                          Cardinality({ g.v : g \in { h \in Prev : h.b = pb /\ h.x = xx } }) >= Q
                  IN Prev \cup
                     { f \in VF : /\ f.b = bb
                                  /\ \/ f.pol = -1 /\ f.x = "no"
                                     \/ f.pol \in 0..(bb - 1) /\ QuorumPrev(f.pol, f.x) }
         IN F[MaxBallot]

CountedVoteSet(bb, xx) == { f.v : f \in { g \in CountedVotes : g.b = bb /\ g.x = xx } }

VoteQuorum(bb, xx) == Cardinality(CountedVoteSet(bb, xx)) >= Q

CountsVote(f) == f \in CountedVotes

CountsConfirm(f) == CountUnjustified \/ VoteQuorum(f.b, f.x)

(* The justification test shared by later votes and proposals. *)
JustifiedAt(bb, xx, pp) ==
    \/ pp = -1 /\ xx = "no"
    \/ pp \in 0..(bb - 1) /\ VoteQuorum(pp, xx)

(* A decision certificate: Q distinct voters with a counted confirm for    *)
(* the same value in the same ballot (the self-proving block, R25/R26).    *)
CertVoters(bb, xx) ==
    { f.v : f \in { g \in facts : /\ g.kind = "confirm"
                                  /\ g.b = bb /\ g.x = xx
                                  /\ CountsConfirm(g) } }
CertAt(bb, xx) == Cardinality(CertVoters(bb, xx)) >= Q
Cert(xx)       == \E bb \in Ballots : CertAt(bb, xx)

OwnVoteAt(w, bb)    == \E f \in facts : f.kind = "vote"    /\ f.v = w /\ f.b = bb
OwnConfirmAt(w, bb) == \E f \in facts : f.kind = "confirm" /\ f.v = w /\ f.b = bb
OwnProposeAt(w, bb) == \E f \in facts : f.kind = "propose" /\ f.v = w /\ f.b = bb

ProposerOf(bb) == VoterSeq[((bb - 1) % Len(VoterSeq)) + 1]

--------------------------------------------------------------------------------
(* Actions.  Every honest action is optional (asynchrony); none reads the  *)
(* absence of another voter's fact (the flood soundness condition).        *)

Init ==
    /\ facts = (IF ByzFlood THEN ByzMenu ELSE {})
    /\ ballot      = [w \in Voters |-> 0]
    /\ lockB       = [w \in Voters |-> -1]
    /\ lockV       = [w \in Voters |-> "none"]
    /\ seenB       = [w \in Voters |-> -1]
    /\ seenV       = [w \in Voters |-> "none"]
    /\ hasEvidence = [w \in Voters |-> FALSE]
    /\ gaveUp      = [w \in Voters |-> FALSE]
    /\ evidence    = FALSE

(* The complete promise set appears (may never fire: late or no evidence). *)
EvidenceAppears ==
    /\ ~evidence
    /\ evidence' = TRUE
    /\ UNCHANGED <<facts, ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp>>

(* A voter learns the evidence that exists. *)
Learn(w) ==
    /\ w \in ActiveVoters
    /\ evidence /\ ~hasEvidence[w]
    /\ hasEvidence' = [hasEvidence EXCEPT ![w] = TRUE]
    /\ UNCHANGED <<facts, ballot, lockB, lockV, seenB, seenV, gaveUp, evidence>>

(* The voter's own deadline passes, or it holds a refusal (R20, R22). *)
GiveUp(w) ==
    /\ w \in ActiveVoters
    /\ ~gaveUp[w]
    /\ gaveUp' = [gaveUp EXCEPT ![w] = TRUE]
    /\ UNCHANGED <<facts, ballot, lockB, lockV, seenB, seenV, hasEvidence, evidence>>

(* Ballot 0 — ChipNet's one vote.  Yes only while holding the evidence and *)
(* before giving up (R23); no only after giving up (R20/R22).              *)
Vote0(w, xx) ==
    /\ w \in ActiveVoters
    /\ ballot[w] = 0
    /\ ~OwnVoteAt(w, 0)
    /\ IF xx = "yes" THEN hasEvidence[w] /\ ~gaveUp[w] ELSE gaveUp[w]
    /\ facts' = facts \cup { VoteFact(w, 0, xx, -1) }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* While in ballot b, on seeing a vote quorum for x in b: sign             *)
(* confirm(b, x) and remember it as the lock.  Confirming a quorum is also *)
(* seeing it, so seen is raised with the lock (keeps seen >= lock).  When  *)
(* two quorums exist in one ballot (over budget only) the voter confirms   *)
(* at most one of them — one confirm per ballot.                           *)
Confirm(w, xx) ==
    /\ w \in ActiveVoters
    /\ ~OwnConfirmAt(w, ballot[w])
    /\ VoteQuorum(ballot[w], xx)
    /\ facts' = facts \cup { ConfirmFact(w, ballot[w], xx) }
    /\ lockB' = [lockB EXCEPT ![w] = ballot[w]]
    /\ lockV' = [lockV EXCEPT ![w] = xx]
    /\ seenB' = [seenB EXCEPT ![w] = ballot[w]]
    /\ seenV' = [seenV EXCEPT ![w] = xx]
    /\ UNCHANGED <<ballot, hasEvidence, gaveUp, evidence>>

(* Raise seen to a higher-ballot existing vote quorum at a ballot <= the   *)
(* voter's own; never touches the lock.  When two quorums exist in one     *)
(* ballot (over budget only) either may be observed, but only by raising   *)
(* the ballot — Observe stays well-defined.                                *)
Observe(w, bb, xx) ==
    /\ w \in ActiveVoters
    /\ bb <= ballot[w]
    /\ bb > seenB[w]
    /\ VoteQuorum(bb, xx)
    /\ seenB' = [seenB EXCEPT ![w] = bb]
    /\ seenV' = [seenV EXCEPT ![w] = xx]
    /\ UNCHANGED <<facts, ballot, lockB, lockV, hasEvidence, gaveUp, evidence>>

(* Moving on.  A voter leaves ballot 0 only after giving up; it leaves a   *)
(* later ballot at will (a timeout).  It never returns.                    *)
Advance(w) ==
    /\ w \in ActiveVoters
    /\ ballot[w] < MaxBallot
    /\ ballot[w] = 0 => gaveUp[w]
    /\ ballot' = [ballot EXCEPT ![w] = @ + 1]
    /\ UNCHANGED <<facts, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* Later ballots, leaderless: vote the value of the highest-ballot vote    *)
(* quorum seen so far, citing that ballot; seen none -> (no, -1).  When    *)
(* seen points at the voter's CURRENT ballot the action is disabled: the   *)
(* voter's moves there are Confirm or Advance (a citation must point at a  *)
(* strictly earlier ballot to count, and an honest voter signs only votes  *)
(* that count).                                                            *)
VoteLater(w) ==
    /\ ~UseProposer
    /\ w \in ActiveVoters
    /\ ballot[w] >= 1
    /\ ~OwnVoteAt(w, ballot[w])
    /\ IF seenB[w] = -1
       THEN facts' = facts \cup { VoteFact(w, ballot[w], "no", -1) }
       ELSE /\ seenB[w] < ballot[w]
            /\ facts' = facts \cup { VoteFact(w, ballot[w], seenV[w], seenB[w]) }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* Proposer variant: the ballot's proposer (rotation) proposes from the    *)
(* highest vote quorum it has seen, or (no, -1).  Same current-ballot      *)
(* restriction as VoteLater, for the same reason.                          *)
Propose(w) ==
    /\ UseProposer
    /\ w \in ActiveVoters
    /\ ballot[w] >= 1
    /\ w = ProposerOf(ballot[w])
    /\ ~OwnProposeAt(w, ballot[w])
    /\ IF seenB[w] = -1
       THEN facts' = facts \cup { ProposeFact(w, ballot[w], "no", -1) }
       ELSE /\ seenB[w] < ballot[w]
            /\ facts' = facts \cup { ProposeFact(w, ballot[w], seenV[w], seenB[w]) }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* Follow the ballot's proposal — only if it is justified AND the voter's  *)
(* lock does not forbid it (no lock, or lock ballot <= pol, or lock value  *)
(* = x).  A liar proposer may have signed two proposals; an honest voter   *)
(* may follow either justified one.                                        *)
FollowProposal(w) ==
    /\ UseProposer
    /\ w \in ActiveVoters
    /\ ballot[w] >= 1
    /\ ~OwnVoteAt(w, ballot[w])
    /\ \E p \in facts :
           /\ p.kind = "propose"
           /\ p.b = ballot[w]
           /\ p.v = ProposerOf(ballot[w])
           /\ JustifiedAt(p.b, p.x, p.pol)
           /\ \/ lockB[w] = -1
              \/ lockB[w] <= p.pol
              \/ lockV[w] = p.x
           /\ facts' = facts \cup { VoteFact(w, ballot[w], p.x, p.pol) }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* Proposer-variant fallback (a timeout, or an unjustified / lock-         *)
(* forbidden proposal): vote the lock, citing the lock ballot, or (no, -1) *)
(* if unlocked.  Disabled while the lock sits at the CURRENT ballot (the   *)
(* voter confirmed here already; its moves are Advance, or following a     *)
(* proposal its lock permits).                                             *)
TimeoutVote(w) ==
    /\ UseProposer
    /\ w \in ActiveVoters
    /\ ballot[w] >= 1
    /\ ~OwnVoteAt(w, ballot[w])
    /\ IF lockB[w] = -1
       THEN facts' = facts \cup { VoteFact(w, ballot[w], "no", -1) }
       ELSE /\ lockB[w] < ballot[w]
            /\ facts' = facts \cup { VoteFact(w, ballot[w], lockV[w], lockB[w]) }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

(* A liar signs one fact from its menu.  Structural unforgeability: the    *)
(* menu holds only facts bearing liar ids (the ASSUME above).  Disabled    *)
(* under ByzFlood (the menu is already in the fact set).                   *)
ByzSign ==
    /\ \E f \in ByzMenu \ facts :
           facts' = facts \cup { f }
    /\ UNCHANGED <<ballot, lockB, lockV, seenB, seenV, hasEvidence, gaveUp, evidence>>

Next ==
    \/ EvidenceAppears
    \/ \E w \in ActiveVoters :
           \/ Learn(w) \/ GiveUp(w) \/ Advance(w)
           \/ VoteLater(w) \/ Propose(w) \/ FollowProposal(w) \/ TimeoutVote(w)
           \/ \E xx \in Vals : Vote0(w, xx) \/ Confirm(w, xx)
           \/ \E bb \in Ballots, xx \in Vals : Observe(w, bb, xx)
    \/ ByzSign

Spec == Init /\ [][Next]_vars

--------------------------------------------------------------------------------
(* Invariants. *)

TypeOK ==
    /\ facts \subseteq FactU
    /\ ballot \in [Voters -> Ballots]
    /\ lockB \in [Voters -> {-1} \cup Ballots]
    /\ lockV \in [Voters -> {"yes", "no", "none"}]
    /\ seenB \in [Voters -> {-1} \cup Ballots]
    /\ seenV \in [Voters -> {"yes", "no", "none"}]
    /\ hasEvidence \in [Voters -> BOOLEAN]
    /\ gaveUp \in [Voters -> BOOLEAN]
    /\ evidence \in BOOLEAN
    /\ \A w \in Voters : (lockB[w] = -1) <=> (lockV[w] = "none")
    /\ \A w \in Voters : (seenB[w] = -1) <=> (seenV[w] = "none")

(* No yes certificate and no certificate both exist.  Certificate-level,   *)
(* so stronger than Settlement.tla's node-level Atomicity.                 *)
Agreement == ~(Cert("yes") /\ Cert("no"))

(* A yes certificate implies the evidence exists. *)
Validity == Cert("yes") => evidence

(* yes can only enter at ballot 0: a yes vote quorum at any ballot >= 1    *)
(* implies one at ballot 0 (so a commit still means a quorum saw the       *)
(* complete promise set before giving up).                                 *)
YesStartsAtBallotZero ==
    \A bb \in Ballots : (bb >= 1 /\ VoteQuorum(bb, "yes")) => VoteQuorum(0, "yes")

(* A no certificate implies at least Q - |Byz| honest voters gave up: one  *)
(* liar cannot void a lift whose honest voters all saw the promises in     *)
(* time.                                                                   *)
VoidHasCause ==
    Cert("no") =>
        Cardinality({ w \in HonestVoters : gaveUp[w] }) >= Q - Cardinality(Byz)

(* An honest voter signs at most one vote, one confirm and one proposal    *)
(* per ballot.                                                             *)
HonestOneFace ==
    \A f, g \in facts :
        (f.v \in HonestVoters /\ f.v = g.v /\ f.kind = g.kind /\ f.b = g.b) => f = g

(* Every vote and confirm an honest voter has signed counts (at and after  *)
(* the moment it signs it — counting is monotone), and every honest        *)
(* proposal is justified.                                                  *)
HonestVotesCount ==
    \A f \in facts :
        f.v \in HonestVoters =>
            /\ f.kind = "vote"    => CountsVote(f)
            /\ f.kind = "confirm" => CountsConfirm(f)
            /\ f.kind = "propose" => JustifiedAt(f.b, f.x, f.pol)

(* A lock or a seen always points at a vote quorum that exists, and seen   *)
(* never falls below the lock.                                             *)
LockBacked ==
    \A w \in HonestVoters :
        /\ lockB[w] >= 0 => VoteQuorum(lockB[w], lockV[w])
        /\ seenB[w] >= 0 => VoteQuorum(seenB[w], seenV[w])
        /\ seenB[w] >= lockB[w]

(* The two provable fault shapes.  Neither reads an absence or an order.   *)
(* (a) same-slot double: two different facts of one kind, one signer, one  *)
(*     ballot (votes differing in value or pol; two confirms; two          *)
(*     proposals).                                                         *)
(* (b) lock break, AMENDED 13.96: confirm(b, x) beside a vote for the      *)
(*     other value at a later ballot citing pol < b — UNLESS exculpated    *)
(*     (the voter also holds its own quorum-backed re-lock confirm; see    *)
(*     ExculpatedBreak below).  A vote citing pol = b for the other value  *)
(*     is deliberately NOT a fault: when both count, two vote quorums      *)
(*     exist in ballot b, and the voters in both show fault (a).           *)
SameSlotDouble(w) ==
    \E f, g \in facts :
        f # g /\ f.v = w /\ g.v = w /\ f.kind = g.kind /\ f.b = g.b

(* The 13.91 lock-break SHAPE, kept under its own name for the probes:     *)
(* confirm(b, X) beside a vote for the other value at a later ballot       *)
(* citing pol < b.  This is the pair the 13.92 correction showed an        *)
(* HONEST voter can also hold.                                             *)
RawLockBreak(w) ==
    \E c \in facts, f \in facts :
        /\ c.kind = "confirm" /\ c.v = w
        /\ f.kind = "vote"    /\ f.v = w
        /\ f.b > c.b
        /\ f.x # c.x
        /\ f.pol < c.b

(* Exculpation (13.96).  The voter ALSO signed a confirm for the vote's    *)
(* value (f.x) at a ballot strictly AFTER the lock and no later than the   *)
(* breaking vote, backed by a REAL vote quorum.  That confirm is the       *)
(* voter's own signed, quorum-backed licence to release the lock.  The     *)
(* VoteQuorum backing mirrors the Confirm action's own guard               *)
(* (Confirm requires VoteQuorum(ballot[w], xx)): the exculpating confirm   *)
(* is backed exactly when an honest voter would have been allowed to sign  *)
(* it, so a bare liar confirm with no quorum behind it cannot forge an     *)
(* exculpation.  Bounds: e.b > c.b is strict (a same-ballot second confirm *)
(* is already fault (a), never an honest need); e.b <= f.b is inclusive    *)
(* (the honest witness re-locks and votes in the SAME ballot).             *)
ExculpatedBreak(w, c, f) ==
    \E e \in facts :
        /\ e.kind = "confirm" /\ e.v = w
        /\ e.x = f.x
        /\ e.b > c.b
        /\ e.b <= f.b
        /\ VoteQuorum(e.b, e.x)

(* Amended fault (b): the raw pair that is NOT exculpated. *)
LockBreak(w) ==
    \E c \in facts, f \in facts :
        /\ c.kind = "confirm" /\ c.v = w
        /\ f.kind = "vote"    /\ f.v = w
        /\ f.b > c.b
        /\ f.x # c.x
        /\ f.pol < c.b
        /\ ~ExculpatedBreak(w, c, f)

(* If two conflicting certificates exist, some voter's own signatures, all *)
(* present in the fact set, prove one of the two faults.                   *)
SplitAttributable ==
    (Cert("yes") /\ Cert("no")) =>
        \E w \in Voters : SameSlotDouble(w) \/ LockBreak(w)

(* No honest voter ever shows the AMENDED fault (b) — not only at a split  *)
(* (which is all SplitAttributable reads).  History: as stated over the    *)
(* RAW pair this was REFUTED in the proposer variant (13.92 correction —   *)
(* an honest re-lock produces the raw shape; witness in                    *)
(* findings/ballot-voting.md § liveness).  Since 13.96 LockBreak is the    *)
(* amended predicate, this invariant is honest-safe by construction and    *)
(* equivalent to HonestNeverFaulted below for honest voters (which is the  *)
(* name the configs now check — it names both fault shapes).               *)
HonestNeverBreaksLock == \A w \in HonestVoters : ~LockBreak(w)

(* No honest voter's signatures form ANY fault under the amended           *)
(* predicates (not only at a split).  SameSlotDouble is already impossible *)
(* for honest voters via HonestOneFace; the live content is the amended    *)
(* LockBreak.                                                              *)
HonestNeverFaulted ==
    \A w \in HonestVoters : ~SameSlotDouble(w) /\ ~LockBreak(w)

(* Stronger reading of attribution: at a split the attributable voter is a *)
(* LIAR, never an honest voter.  (Follows from SplitAttributable /\        *)
(* HonestNeverFaulted, but checked directly as a cross-check.)             *)
SplitAttributableToLiar ==
    (Cert("yes") /\ Cert("no")) =>
        \E w \in Byz : SameSlotDouble(w) \/ LockBreak(w)

(* Non-vacuity: an honest voter really reaches the raw lock-break pair (so *)
(* the exculpation is doing real work, not clearing an empty set).         *)
(* Checked as a probe (expected VIOLATED) on the proposer carrier.  Same   *)
(* formula as HonestNeverRawLockBreak below — the expected-HOLD leaderless  *)
(* invariant; two names by intent (expected-violated probe vs held         *)
(* invariant).                                                             *)
ProbeNoHonestRawLockBreak == ~(\E w \in HonestVoters : RawLockBreak(w))

(* 13.99: the UNAMENDED fault, sound for the LEADERLESS variant only.       *)
(* RawLockBreak is honest-reachable in the proposer variant (13.92) but     *)
(* structurally impossible for honest voters when UseProposer = FALSE:      *)
(* every honest later vote is VoteLater, which cites seenB[w] >= lockB[w]   *)
(* (LockBacked), so an honest voter never votes the opposite value citing   *)
(* pol below its lock.  Because these read the RAW pair (no exculpation), a *)
(* liar that launders under ExculpatedBreak (13.96) is STILL caught — the   *)
(* leaderless variant keeps over-budget attribution the proposer variant    *)
(* trades away for honest-safety.                                           *)

(* The invariant form of ProbeNoHonestRawLockBreak (same formula; that one  *)
(* is the expected-VIOLATED probe on the proposer carrier, this the         *)
(* expected-HOLD invariant on the leaderless carriers).                     *)
HonestNeverRawLockBreak == \A w \in HonestVoters : ~RawLockBreak(w)

(* If two conflicting certificates exist, some voter's signatures prove a   *)
(* same-slot double or a RAW (unamended) lock break.  Honest-safe only      *)
(* leaderless (see HonestNeverRawLockBreak); checked on the leaderless      *)
(* carriers, where it survives the launder the amended SplitAttributable    *)
(* cannot (13.96).                                                          *)
SplitAttributableRaw ==
    (Cert("yes") /\ Cert("no")) =>
        \E w \in Voters : SameSlotDouble(w) \/ RawLockBreak(w)

(* Stronger reading: the raw-attributable voter at a split is a LIAR.       *)
SplitAttributableToLiarRaw ==
    (Cert("yes") /\ Cert("no")) =>
        \E w \in Byz : SameSlotDouble(w) \/ RawLockBreak(w)

(* Q voters having signed confirm(b, x) — counted or not — implies the     *)
(* vote quorum for x in b exists.  Within the liar budget a participant    *)
(* may then settle on the Q confirms alone.                                *)
ConfirmsImplyQuorum ==
    \A bb \in Ballots, xx \in Vals :
        Cardinality({ f.v : f \in { g \in facts : /\ g.kind = "confirm"
                                                  /\ g.b = bb /\ g.x = xx } }) >= Q
            => VoteQuorum(bb, xx)

(* SafetyAll: the conjunction of the nine fact-reading invariants above    *)
(* (everything but TypeOK), restated to LET-bind CountedVotes ONCE per     *)
(* state.  Checked separately, each invariant recomputes the counting      *)
(* recursion for every quorum test — two orders of magnitude of throughput *)
(* on the flooded configs.  SEMANTICALLY IDENTICAL by construction: each   *)
(* conjunct is the named invariant with VoteQuorum/CountsVote/            *)
(* CountsConfirm/JustifiedAt inlined against the shared counted set.  The  *)
(* big configs check TypeOK + SafetyAll; diagnose any SafetyAll violation  *)
(* by re-running the config with the separate invariant list (the small    *)
(* configs' lists are exactly that).                                       *)
SafetyAll ==
    LET CV == CountedVotes
        QSetL(bb, xx)   == { f.v : f \in { g \in CV : g.b = bb /\ g.x = xx } }
        QuorumL(bb, xx) == Cardinality(QSetL(bb, xx)) >= Q
        CConfL(f)       == CountUnjustified \/ QuorumL(f.b, f.x)
        CertAL(bb, xx)  ==
            Cardinality({ f.v : f \in { g \in facts : /\ g.kind = "confirm"
                                                      /\ g.b = bb /\ g.x = xx
                                                      /\ CConfL(g) } }) >= Q
        CertYes == \E bb \in Ballots : CertAL(bb, "yes")
        CertNo  == \E bb \in Ballots : CertAL(bb, "no")
        JustL(bb, xx, pp) == \/ pp = -1 /\ xx = "no"
                             \/ pp \in 0..(bb - 1) /\ QuorumL(pp, xx)
    IN
    /\ ~(CertYes /\ CertNo)                                   \* Agreement
    /\ CertYes => evidence                                    \* Validity
    /\ \A bb \in Ballots :                                    \* YesStartsAtBallotZero
           (bb >= 1 /\ QuorumL(bb, "yes")) => QuorumL(0, "yes")
    /\ CertNo =>                                              \* VoidHasCause
           Cardinality({ w \in HonestVoters : gaveUp[w] }) >= Q - Cardinality(Byz)
    /\ HonestOneFace
    /\ \A f \in facts : f.v \in HonestVoters =>               \* HonestVotesCount
           /\ f.kind = "vote"    => f \in CV
           /\ f.kind = "confirm" => CConfL(f)
           /\ f.kind = "propose" => JustL(f.b, f.x, f.pol)
    /\ \A w \in HonestVoters :                                \* LockBacked
           /\ lockB[w] >= 0 => QuorumL(lockB[w], lockV[w])
           /\ seenB[w] >= 0 => QuorumL(seenB[w], seenV[w])
           /\ seenB[w] >= lockB[w]
    /\ (CertYes /\ CertNo) =>                                 \* SplitAttributable
           \E w \in Voters : SameSlotDouble(w) \/ LockBreak(w)
    /\ \A bb \in Ballots, xx \in Vals :                       \* ConfirmsImplyQuorum
           Cardinality({ f.v : f \in { g \in facts : /\ g.kind = "confirm"
                                                     /\ g.b = bb /\ g.x = xx } }) >= Q
               => QuorumL(bb, xx)

--------------------------------------------------------------------------------
(* Probes: deliberately FALSE invariants, checked from scratch-Ballot*.cfg *)
(* configs.  A violation is the reachability witness; see the formal       *)
(* README probe convention.                                                *)

(* Two honest voters really divide at ballot 0. *)
DividedAtZero ==
    \E v1, v2 \in HonestVoters :
        /\ VoteFact(v1, 0, "yes", -1) \in facts
        /\ VoteFact(v2, 0, "no", -1) \in facts

(* A later ballot really decides after a ballot-0 division — one probe per *)
(* outcome.                                                                *)
ProbeNoLateYesAfterDivide ==
    ~(DividedAtZero /\ (\E bb \in Ballots : bb >= 1 /\ CertAt(bb, "yes")))
ProbeNoLateNoAfterDivide ==
    ~(DividedAtZero /\ (\E bb \in Ballots : bb >= 1 /\ CertAt(bb, "no")))

(* A ballot-0 certificate really forms (the fast path). *)
ProbeNoBallot0Cert == ~(\E xx \in Vals : CertAt(0, xx))

(* A certificate exists while some honest voter has already voted the      *)
(* other value in a later ballot (lift-model C8/C9's "decided but unseen", *)
(* what the lock rule exists for).                                         *)
ProbeNoDecidedUnseen ==
    ~(\E xx \in Vals, bb \in Ballots :
          /\ CertAt(bb, xx)
          /\ \E f \in facts :
                 f.kind = "vote" /\ f.v \in HonestVoters /\ f.b > bb /\ f.x # xx)

(* A vote quorum really counts the liar on both sides. *)
ProbeNoLiarBothQuorums ==
    ~(\E w \in Byz :
          /\ \E b1 \in Ballots : w \in CountedVoteSet(b1, "yes") /\ VoteQuorum(b1, "yes")
          /\ \E b2 \in Ballots : w \in CountedVoteSet(b2, "no")  /\ VoteQuorum(b2, "no"))

(* The proposer variant really follows a proposal (a non-proposer honest   *)
(* vote byte-matches a justified proposal of its ballot).                  *)
ProbeNoFollowedProposal ==
    ~(\E p \in facts, f \in facts :
          /\ p.kind = "propose" /\ p.v = ProposerOf(p.b)
          /\ JustifiedAt(p.b, p.x, p.pol)
          /\ f.kind = "vote" /\ f.v \in HonestVoters /\ f.v # p.v
          /\ f.b = p.b /\ f.x = p.x /\ f.pol = p.pol)

(* ...and really rejects one over a lock: beside a justified proposal, an  *)
(* honest vote in the same ballot goes the other way citing a HIGHER       *)
(* ballot — the lock-fallback signature shape (approximation: the state    *)
(* invariant reads the signatures, not the lock at voting time).           *)
ProbeNoLockReject ==
    ~(\E p \in facts, f \in facts :
          /\ p.kind = "propose" /\ p.v = ProposerOf(p.b)
          /\ JustifiedAt(p.b, p.x, p.pol)
          /\ f.kind = "vote" /\ f.v \in HonestVoters
          /\ f.b = p.b /\ f.x # p.x /\ f.pol > p.pol)

(* A liar's vote citing a quorum that does not exist is really left out    *)
(* (an uncounted citing vote exists) ...                                   *)
ProbeNoUncountedLiarVote ==
    ~(\E f \in VF : f.v \in Byz /\ f.pol >= 0 /\ ~CountsVote(f))

(* ... and really starts to count once that quorum appears (a liar vote    *)
(* citing a ballot counts).                                                *)
ProbeNoCountedLiarCitation ==
    ~(\E f \in VF : f.v \in Byz /\ f.pol >= 0 /\ CountsVote(f))

(* The lock-break pair of fault (b) is really reached (the two-liar        *)
(* no-double menu).  Under ByzFlood the pair exists from the initial state *)
(* (the whole menu does), so the meaningful witness is the stronger one    *)
(* below: a full SPLIT is reached while NO same-slot double exists         *)
(* anywhere — fault (b) is then the only proof left.                       *)
ProbeNoLockBreakPair == ~(\E w \in Voters : LockBreak(w))

ProbeNoSplitWithoutDouble ==
    ~(/\ Cert("yes") /\ Cert("no")
      /\ ~(\E w \in Voters : SameSlotDouble(w)))

(* 13.99: at a no-double over-budget split, SOME liar's raw lock-break pair *)
(* is present — the fault the exculpation clause laundered away.  The       *)
(* mirror of scratch-BallotNoDoubleLaunder: that shows the AMENDED          *)
(* predicate finds no fault at the launder split; this shows the RAW        *)
(* predicate finds a liar fault at that same split.  Expected VIOLATED on   *)
(* BallotTwoLiarsNoDouble (scratch-BallotNoDoubleRawFault.cfg).             *)
ProbeNoLiarRawAtSplit ==
    ~((Cert("yes") /\ Cert("no")) /\ (\E w \in Byz : RawLockBreak(w)))

(* The model really reaches MaxBallot undecided (the model bound — NOT a   *)
(* protocol stalemate; see the findings).                                  *)
ProbeNoMaxBallotUndecided ==
    ~(/\ \A w \in ActiveVoters : ballot[w] = MaxBallot /\ OwnVoteAt(w, MaxBallot)
      /\ ~Cert("yes") /\ ~Cert("no"))

(* One-ballot control: every active voter has voted at ballot 0 and        *)
(* neither side can reach Q (with MaxBallot = 0 votes are final — the      *)
(* hardened one-vote rule's stalemate, voting-rules bound 3).              *)
ProbeNoOneShotStalemate ==
    ~(/\ \A w \in ActiveVoters : OwnVoteAt(w, 0)
      /\ ~VoteQuorum(0, "yes") /\ ~VoteQuorum(0, "no")
      /\ Cardinality(CountedVoteSet(0, "yes")) + Cardinality({w \in Voters : ~OwnVoteAt(w, 0)}) < Q
      /\ Cardinality(CountedVoteSet(0, "no"))  + Cardinality({w \in Voters : ~OwnVoteAt(w, 0)}) < Q)

(* A voter that voted yes at ballot 0 but never confirmed is unlocked and  *)
(* really votes no later (confirmed vs merely voted).                      *)
ProbeNoYesThenUnlockedNo ==
    ~(\E w \in HonestVoters :
          /\ VoteFact(w, 0, "yes", -1) \in facts
          /\ \E f \in VF : f.v = w /\ f.b >= 1 /\ f.x = "no" /\ f.pol = -1)

================================================================================
