----------------------------- MODULE GatedBalance ------------------------------
(***************************************************************************)
(* Balance layer for DESIGN (C), "payee decides, certificate-gated"        *)
(* (13.98; findings/ballot-voting.md § 13.93 "the reading described",      *)
(* § 13.94 design (c)).  A group of four timekeepers votes in ballots      *)
(* (Ballot.tla, 13.91-13.93) and produces one of two self-proving          *)
(* certificates: RECEIVED ("the group saw the payee's commit in time") or  *)
(* EXPIRED ("the deadline passed with no such sighting").  The design's    *)
(* rule: NOTHING SETTLES without the received certificate, and NOTHING IS  *)
(* RELEASED without the expired certificate — the certificate is the only  *)
(* trigger for either transition.  The payee's commit is only EVIDENCE the *)
(* group votes on, never a settlement by itself; because value never moves *)
(* before the received certificate, there is nothing to reverse — no       *)
(* unwind wave, no release race, and a late commit yields an expired       *)
(* certificate and a walk-away with no value moved and no forfeit.         *)
(* Contrast design (b) (PayeeReferee.tla): there the payee's commit        *)
(* settles by itself and an expired certificate CLAWS THE VALUE BACK       *)
(* (AttachExpired, the recov wave) — hence its unwind, its release race    *)
(* and its witnessed forfeit (scratch-PayeeRefereeUntimedEarlyForfeit).    *)
(*                                                                         *)
(* THE ABSTRACT CERTIFICATE ORACLE.  This module does not re-model the     *)
(* ballot voting; it ASSUMES Ballot.tla's checked guarantees, the same     *)
(* "Half 1 guarantees are Half 2's assumptions" composition the 13.93      *)
(* timekeeper study uses.  The oracle is two module-local MONOTONE         *)
(* booleans, received / expired (the receipt/rexpired idiom of             *)
(* PayeeReferee.tla), written by two actions whose guards map onto the     *)
(* Ballot.tla invariants that justify them:                                *)
(*   - CertReceived requires the payee's commit to exist                   *)
(*     (PayeeHasCommitted)  <=>  Ballot's Validity: a yes certificate      *)
(*     implies the evidence — the payee's commit — exists (complete,       *)
(*     TimekeeperLiar).                                                    *)
(*   - the mutual ~expired / ~received guards  <=>  Ballot's Agreement:    *)
(*     no received and expired certificate both exist — complete at one    *)
(*     liar of four (BallotLiar 6.28 M distinct; TimekeeperLiar).          *)
(*   - CertExpired carries NO commit-evidence guard: the expired side is   *)
(*     the group's own deadlines passing (VoidHasCause, abstracted), so    *)
(*     it may fire at any time — even instantly, the degenerate timing.    *)
(*     No wall clock gates the oracle (the 13.93 untimed lesson), so       *)
(*     Expire/TimeLimit are inert here (TimeLimitValue = 0: Tick is dead). *)
(*   - the OverBudget switch (FALSE by default) DROPS both mutual guards   *)
(*     <=>  the TimekeeperTwoLiars witness: two liars of four make both    *)
(*     certificates form (Agreement violated) — the budget boundary.       *)
(*                                                                         *)
(* NOTE (god's-eye abstraction, the PayeeReferee.tla NOTE carried over):   *)
(* received/expired are read god's-eye — GatedCommit/GatedRelease and the  *)
(* invariants read the booleans directly rather than a signed certificate  *)
(* propagating through held/net.  Sound within budget because Ballot's     *)
(* ConfirmsImplyQuorum holds COMPLETE EVEN AT TWO LIARS (an assembled      *)
(* certificate proves itself, so a party acting on one it holds acts on    *)
(* sound evidence), and because within budget ~expired is STABLE the       *)
(* moment received holds (Agreement + monotonicity — the 13.93 "join"      *)
(* argument), so a stale view can never license a settlement a fresh view  *)
(* forbids.  A config where certificate DELIVERY SCHEDULES differ per      *)
(* party (a withheld or stale certificate) is out of scope and would need  *)
(* the facts moved into the held/Signature layer.  Over budget both        *)
(* booleans can be true and the nondeterministic GatedCommit/GatedRelease  *)
(* interleaving IS the per-party delivery difference, for free.            *)
(*                                                                         *)
(* THE GATED SETTLEMENT — the only writers of edge.  The base              *)
(* Finalize/Refinalize (settle on the payee's commit alone = design (b))   *)
(* are deliberately NOT GBNext disjuncts; decision stays "pending"         *)
(* everywhere (GeometryInvGB pins it) because settlement here is by        *)
(* certificate, not by local classification.  GatedCommit(n) /             *)
(* GatedRelease(n) mirror Finalize's edge-write shape — an honest          *)
(* endpoint flips each of its incident PENDING edges, first-write-wins     *)
(* (Settlement's "settled once by whichever endpoint finalises first") —   *)
(* gated on received / expired respectively.  Within budget only one       *)
(* certificate ever exists, so every edge settles the same way             *)
(* (UniformSettlement); over budget both actions race across the route     *)
(* and a mixed terminal is reachable (ProbeNoMixed) — the SEAM where one   *)
(* honest party ends one unit short (NoHonestShortGated's witness).        *)
(*                                                                         *)
(* VALUE LAYER: EXTENDS Recovery only to borrow the tested value layer     *)
(* (Bal, Intended, Contribution, Pos, Giver, Receiver, route geometry).    *)
(* RecoveryEnabled = FALSE and AttachRecovery is not a GBNext disjunct,    *)
(* so recov stays all-FALSE and Contribution collapses to exactly design   *)
(* (c)'s no-reversal semantics (a commit edge transfers one unit, full     *)
(* stop).  RefusalRule = "commitwins" is inert (Classify is read only in   *)
(* Vote's guard).  Route: linear 4-party lift <<A, B, C, D>> (payer A,     *)
(* payee D), Voters = {D} (the payee is the sole base voter; there is NO   *)
(* referee node — the certificate is the oracle, not a voting party).      *)
(*                                                                         *)
(* NOTE (H1, credit held while pending): reserved capacity is unmodelled   *)
(* here as everywhere in these findings; design (c) makes the exposure     *)
(* WORSE in practice because every lift — not only a hung one — holds      *)
(* credit through the voting round-trips until a certificate forms.        *)
(*                                                                         *)
(* THE HEADLINE (NoHonestShortGated): once every tally is settled, no      *)
(* honest party other than the payee ends worse than it bargained for.     *)
(* The payee exemption mirrors NoHonestShortPR (PayeeReferee.tla): the     *)
(* payee only ever receives, so it can never have GIVEN value and lost it; *)
(* a payee denied payment is the walk-away non-outcome, pinned separately  *)
(* by NoForfeit (an on-time payee — AllSettled with no expired — is paid   *)
(* in full).  Expected: within budget EVERYTHING holds, checked            *)
(* bounded + simulation (the base message layer makes the space            *)
(* large, so the complete finish is deferred to CI, runs.md); over budget  *)
(* NoHonestShortGated / AgreementGated / UniformSettlement are VIOLATED    *)
(* (the priced split) while BOTH GATES still hold (the split is two valid  *)
(* certificates, not a gate failure).                                      *)
(*                                                                         *)
(* Checked configs (each a -config run on this module; see runs.md):       *)
(*   GatedWithinBudget.cfg  — everyone honest, OverBudget off: the full    *)
(*     invariant set (bounded + sim; complete finish deferred to CI).      *)
(*   GatedOverBudget.cfg    — OverBudget on: NoHonestShortGated VIOLATED   *)
(*     (the priced seam; read the balances off the trace).                 *)
(*   GatedSilentPayee.cfg   — Byzantine = {D}: GBNext has no byzantine     *)
(*     action, so a byzantine payee is a SILENT payee (the                 *)
(*     PayeeRefereeSilent precedent) — all-void, everyone 0, and           *)
(*     ProbeNoReceived HOLDS (CertReceived never fires).                   *)
(*   scratch-GatedPinned.cfg — OracleOn <- SwitchOff: the add-a-variable   *)
(*     regression (every wrapped base action pins received/expired/recov). *)
(*   scratch-Gated*.cfg     — the vacuity probes (each VIOLATION a         *)
(*     reachability witness; the greens are meaningless without them).     *)
(*                                                                         *)
(* NO ExploreFrontier (there is no frontier here — edge writes stop and    *)
(* nothing re-opens — but the discipline is kept: no CONSTRAINT in any     *)
(* config).  Run from packages/tallynet/formal/:                           *)
(*   ./bin/tlc -fpmem 0.5 -metadir <local> -config GatedWithinBudget.cfg \ *)
(*       GatedBalance.tla                                                  *)
(***************************************************************************)

EXTENDS Recovery, Integers, TLC

CONSTANTS A, B, C, D                \* no referee node: the certificate is the oracle

CyclesValue    == {}
PolylinesValue == { <<A, B, C, D>> }
VotersValue    == {D}               \* the payee is the sole base voter
ByzantineValue == {}
CrashedValue   == {}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 0                 \* no clock gates the oracle: Tick is dead
ExpireValue    == 1                 \* inert (DeadlineVote/RefuseVote are not GBNext disjuncts)
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"    \* inert: base Finalize/Refinalize are NOT in GBNext
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                  \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any" \* inert: no equivocation is producible here
RecoveryEnabledValue == FALSE       \* recov stays all-FALSE: no reversal term in Contribution

(* Pin the linear-route shape: three tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}}

(* Override targets for the cfgs (the PayeeReferee ByzRefValue/SwitchOn
   precedent): the silent-payee cfg sets Byzantine <- SilentPayeeValue —
   GBNext has no byzantine action, so a byzantine node here can do NOTHING
   (never promises, never votes: silence); the over-budget cfgs set
   OverBudget <- SwitchOn; the pinned regression sets OracleOn <- SwitchOff. *)
SilentPayeeValue == {D}
SwitchOn  == TRUE
SwitchOff == FALSE

(* FALSE by default: within budget the oracle keeps Ballot.tla's Agreement
   (the mutual guards below).  A cfg that turns this on models TWO LYING
   TIMEKEEPERS OF FOUR — the TimekeeperTwoLiars witness: both certificates
   can form, and the mutual guards are dropped. *)
OverBudget == FALSE

(* TRUE by default; the pinned scratch cfg turns it off so both oracle
   actions are dead and ProbeNoReceived/ProbeNoExpired must HOLD —
   certifying every wrapped base action pins the two new booleans (the
   add-a-variable trap; the scratch-PayeeRefereePinned precedent). *)
OracleOn == TRUE

--------------------------------------------------------------------------------

(* NOTE: received/expired are read GOD'S-EYE — see the module header for the
   soundness argument (ConfirmsImplyQuorum complete at two liars; within
   budget ~expired stable once received holds) and the standing limit (a
   per-party delivery-schedule config must move the facts into the
   held/Signature layer). *)
VARIABLES
    received,  \* MONOTONE boolean: the group's RECEIVED certificate exists
               \* (a quorum saw the payee's commit in time)
    expired    \* MONOTONE boolean: the group's EXPIRED certificate exists
               \* (a quorum's own deadlines passed with no sighting)

varsGB == <<held, decision, net, now, down, edge, recov, received, expired>>

GBInit == RInit /\ received = FALSE /\ expired = FALSE

(* The evidence the received side needs: the payee's commit exists somewhere.
   God's-eye (any held set), per the NOTE above. *)
PayeeHasCommitted == \E n \in Nodes : Sig(Payee, "C") \in held[n]

--------------------------------------------------------------------------------
(* The certificate oracle.                                                   *)
--------------------------------------------------------------------------------

(* The RECEIVED certificate forms: only on sight of the payee's commit
   (Ballot's Validity) and, within budget, only while no expired certificate
   exists (Ballot's Agreement).  Monotone, fires at most once. *)
CertReceived ==
    /\ OracleOn
    /\ ~received
    /\ PayeeHasCommitted
    /\ (OverBudget \/ ~expired)
    /\ received' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, expired>>

(* The EXPIRED certificate forms: the group's own deadlines passing need no
   evidence and no wall clock (VoidHasCause abstracted; the 13.93 untimed
   lesson), so the only guard — within budget — is Agreement's ~received.
   Firing at depth 1 is the degenerate timing: every timekeeper's deadline
   passed before anything happened. *)
CertExpired ==
    /\ OracleOn
    /\ ~expired
    /\ (OverBudget \/ ~received)
    /\ expired' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, received>>

--------------------------------------------------------------------------------
(* The gated settlement — the ONLY writers of edge in this module.           *)
--------------------------------------------------------------------------------

(* An honest endpoint holding the received certificate settles each of its
   incident PENDING tally edges to commit — Finalize's edge-write shape with
   the licence swapped from Classify(held[n]) to the certificate.
   First-write-wins (edge[e] = "pending" only): the tally is one shared
   record, settled once by whichever endpoint acts first.  The existential
   guard keeps the action from stuttering once n's edges are all settled. *)
GatedCommit(n) ==
    /\ received
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges : n \in e /\ edge[e] = "pending"
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] = "pending" THEN "commit" ELSE edge[e]]
    /\ UNCHANGED <<held, decision, net, now, down, recov, received, expired>>

(* The release twin: an honest endpoint holding the expired certificate
   settles each of its incident PENDING tally edges to void (the reserved
   credit returns; no value ever moved on a void edge, so there is nothing
   to reverse). *)
GatedRelease(n) ==
    /\ expired
    /\ n \in Honest
    /\ n \notin down
    /\ \E e \in TallyEdges : n \in e /\ edge[e] = "pending"
    /\ edge' = [e \in TallyEdges |->
                   IF n \in e /\ edge[e] = "pending" THEN "void" ELSE edge[e]]
    /\ UNCHANGED <<held, decision, net, now, down, recov, received, expired>>

--------------------------------------------------------------------------------
(* The base protocol, wrapped to pin the two new booleans (the               *)
(* add-a-variable trap: one missing UNCHANGED and TLC flips received/expired *)
(* freely, silently voiding every property; scratch-GatedPinned.cfg is the   *)
(* regression).  The R-suffix forms already pin recov.  Deliberately NOT     *)
(* wrapped and NOT GBNext disjuncts: FinalizeR/RefinalizeR (settling on the  *)
(* payee's commit alone is design (b) — the whole point of this module is    *)
(* that edge is written only by the two gated actions above),                *)
(* AttachRecovery (no reversal exists in design (c)), HonestRefuseR /        *)
(* DeadlineVoteR / RefuseVoteR (the walk-away is the expired certificate,    *)
(* not a base NC; AllowHonestRefuse = FALSE anyway), the byzantine and       *)
(* crash actions (Byzantine's only role here is silence; Crashed = {}),      *)
(* and DropR (AllowLoss = FALSE).                                            *)
--------------------------------------------------------------------------------

PromiseGB(p) == PromiseR(p) /\ UNCHANGED <<received, expired>>
VoteGB(v)    == VoteR(v)    /\ UNCHANGED <<received, expired>>
PushGB(n)    == PushR(n)    /\ UNCHANGED <<received, expired>>
DeliverGB    == DeliverR    /\ UNCHANGED <<received, expired>>
TickGB       == TickR       /\ UNCHANGED <<received, expired>>

GBNext ==
    \/ \E p \in Participants : PromiseGB(p)
    \/ \E v \in Voters : VoteGB(v)
    \/ \E n \in Nodes : PushGB(n) \/ GatedCommit(n) \/ GatedRelease(n)
    \/ CertReceived
    \/ CertExpired
    \/ DeliverGB
    \/ TickGB

GBSpec == GBInit /\ [][GBNext]_varsGB

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

TypeInvariantGB ==
    /\ TypeInvariantR
    /\ received \in BOOLEAN
    /\ expired \in BOOLEAN

(* THE TWO GATES — the design's defining rule, expected to hold in EVERY
   config, over budget included (an over-budget split is two valid
   certificates, not a gate failure). *)
NoValueWithoutReceived == \A e \in TallyEdges : edge[e] = "commit" => received
NoReleaseWithoutExpired == \A e \in TallyEdges : edge[e] = "void" => expired

(* The oracle's own Agreement (Ballot.tla's, abstracted).  Holds within
   budget by the mutual guards; VIOLATED — expected — the moment OverBudget
   lets both certificates form: the budget boundary itself. *)
AgreementGated == ~(received /\ expired)

AllSettled == \A e \in TallyEdges : edge[e] # "pending"

(* Every tally settles the same way.  Within budget: only one certificate
   ever exists, so only one gated action is ever enabled — holds.  Over
   budget: VIOLATED — expected — the structural split (the mixed terminal
   ProbeNoMixed witnesses). *)
UniformSettlement == AllSettled => \A e1, e2 \in TallyEdges : edge[e1] = edge[e2]

(* THE HEADLINE: once every tally is settled, no honest party other than the
   payee ends worse than it bargained for.  The payee exemption mirrors
   NoHonestShortPR (see the module header; NoForfeit below covers the
   payee).  Within budget: holds — settlement is uniform, so either all
   commit (payer -1 = intended, relays 0, payee +1) or all void (everyone
   0).  Over budget: VIOLATED — expected — the priced seam: one honest
   party's payer-side tally voids while its payee-side one commits, -1. *)
NoHonestShortGated == AllSettled => \A n \in Honest \ {Payee} : Bal(n) >= Intended(n)

(* NO FORFEIT — the design-(c) contrast with design (b)'s witnessed forfeit
   (scratch-PayeeRefereeUntimedEarlyForfeit): a lift that settles without an
   expired certificate pays the payee in full.  (A lift that ends expired
   moved no value at all — everyone 0 — which is the walk-away non-outcome,
   not a forfeit: the payee never had the payment to lose.) *)
NoForfeit == (AllSettled /\ ~expired) => Bal(Payee) = Intended(Payee)

(* Structural pins: no reversal layer ever wakes (ReversibleEdges empty —
   no equivocation is producible; recov all-FALSE — RecoveryEnabled is
   FALSE and AttachRecovery is not a disjunct), and decision is never
   written (Finalize is not a disjunct: settlement is by certificate only). *)
GeometryInvGB ==
    /\ ReversibleEdges = {}
    /\ \A e \in TallyEdges : ~recov[e]
    /\ \A n \in Nodes : decision[n] = "pending"

(* The two booleans are monotone (an action property; with the oracle off —
   the pinned scratch run — it also certifies no wrapped action flips them). *)
MonotoneGB == [][(received => received') /\ (expired => expired')]_varsGB

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each     *)
(* VIOLATION is a reachability witness — the green verdicts above are       *)
(* meaningless without them).  Two are expected to HOLD in special configs: *)
(* ProbeNoReceived in GatedSilentPayee.cfg (a payee that never commits      *)
(* yields no evidence, so CertReceived never fires), and all four           *)
(* oracle/value probes in scratch-GatedPinned.cfg (the oracle is off).      *)
--------------------------------------------------------------------------------

ProbeNoReceived    == ~received
ProbeNoExpired     == ~expired
ProbeNoCommitValue == ~(\E e \in TallyEdges : edge[e] = "commit")
ProbeNoRelease     == ~(\E e \in TallyEdges : edge[e] = "void")

(* The full PAID terminal — every tally committed.  Its violation is the
   exact antecedent NoForfeit and (one side of) NoHonestShortGated condition
   on: AllSettled, uniform commit, and (within budget) ~expired — without
   this witness those greens could be vacuous. *)
ProbeNoAllCommit == ~(\A e \in TallyEdges : edge[e] = "commit")

(* The LATE-COMMIT walk-away terminal — the key (c)-vs-(b) contrast: the
   expired certificate formed, the payee's commit exists anyway (it came too
   late to yield a received certificate — within budget CertReceived is then
   dead forever), and every tally voided.  At the witnessed state every
   party's Bal is 0: no value moved, nobody short, NO FORFEIT — where design
   (b)'s late-commit geometry costs the payee its payment. *)
ProbeNoLateCommitWalkAway ==
    ~(expired /\ PayeeHasCommitted /\ \A e \in TallyEdges : edge[e] = "void")

(* The MIXED terminal (over budget only): some tally committed while another
   voided — the exact antecedent the over-budget NoHonestShortGated
   violation rests on. *)
ProbeNoMixed ==
    ~(\E e1, e2 \in TallyEdges : edge[e1] = "commit" /\ edge[e2] = "void")

================================================================================
