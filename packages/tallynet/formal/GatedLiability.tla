---------------------------- MODULE GatedLiability -----------------------------
(***************************************************************************)
(* The NOMINATOR-LIABILITY layer over design (c) (13.991.2; the design     *)
(* note is findings/ballot-voting.md § 13.991 "Nominator liability").      *)
(* GatedBalance (13.98) showed the priced seam: over budget (two lying     *)
(* timekeepers of four) both certificates form, the two gated actions race *)
(* across the route, and one honest relay ends one unit short              *)
(* (NoHonestShortGated's GatedOverBudget witness: A 0, B -1, C 0, D +1).   *)
(* The design's answer is a BOND: the proposer (= the payee D, by default) *)
(* nominates the panel and promises, along the route, to make whole any    *)
(* route party its panel leaves short.  The guarantee rides the route      *)
(* tallies back-to-back, so on a split the harm is charged hop by hop      *)
(* toward the proposer, who holds no inward guarantee and so bears the     *)
(* residual — and, when the split is per-voter ATTRIBUTABLE (the           *)
(* leaderless variant, 13.99), recovers it from the cheating voter along   *)
(* its own nominator<->voter tally.  This module makes that checkable.     *)
(*                                                                         *)
(* THE LIABILITY CHIT (liab).  Recovery.tla's recov chit re-used with its  *)
(* direction swapped: a monotone per-tally boolean that ZEROES a committed *)
(* tally's value effect (ContributionGL below = Recovery's Contribution    *)
(* shape).  Zeroing a committed tally IS the guarantee payment on that     *)
(* tally: the receiver hands the one unit back to the giver, i.e. the      *)
(* party on the proposer's side covers its neighbour on the side away from *)
(* the proposer.  A settled-short honest giver attaches the chit to its    *)
(* OWN committed giving tally (LiabCharge) — that makes it whole and moves *)
(* the -1 one hop toward the proposer; if the next receiver is then short  *)
(* it claims its own giving tally in turn, so the charge WAVES proposer-   *)
(* ward (Recovery's wave, pointed the other way: payer->X there,           *)
(* harmed-relay->proposer here) and stops at a party that is not short     *)
(* (a windfall absorbs it) or at the proposer (no giving tally; it holds   *)
(* no inward guarantee).  The licence is the CERTIFICATE PAIR              *)
(* (received /\ expired, both self-proving — ConfirmsImplyQuorum complete  *)
(* even at two liars) plus the claimant's own settled shortfall; per the   *)
(* design note NO per-voter fault is needed anywhere along the chain.      *)
(*                                                                         *)
(* WHY NOT Recovery.tla's AttachRecovery LITERALLY: that machinery is      *)
(* licensed by equivocation faces (HasProof over held double votes) and    *)
(* anchored by ProducedEquivs/BoundaryPos.  Under GatedBalance's oracle NO *)
(* equivocation face is ever produced (GeometryInvGB pins ReversibleEdges  *)
(* = {}): the split is certificate-driven, not signature-driven.  What is  *)
(* re-used is the CONSTRUCTION — the monotone reversing chit, the          *)
(* Contribution zeroing, the wave, and the Nominator-map ANCHORING idea    *)
(* (RecoveryReferee 13.4883: a cheating voter's harm lands at its          *)
(* nominator's route position, "exactly as if the nominator itself had     *)
(* equivocated"; here the chain terminates at NominatorGL = D = the        *)
(* panel's nominator, the same anchor stated as a chain terminus).         *)
(*                                                                         *)
(* THE VOTER NODE V AND THE RECOVERY LEG (vrecov).  Nomination requires a  *)
(* tally, so the panel is given one explicit voter V nominated by D, with  *)
(* the nominator<->voter tally {D, V}.  V is a VALUE-LAYER node only: a    *)
(* fresh constant outside Settlement's Nodes, NOT added to Voters —        *)
(* deliberate deviation from the ticket's "voter node" reading, because    *)
(* the oracle already abstracts the panel's voting (the whole point of     *)
(* GatedBalance's certificate oracle) and a live base voter would only     *)
(* re-model what received/expired assume, while blowing up the message     *)
(* layer (Peers reaches a referee from every node).  The {D, V} tally is   *)
(* not a Settlement TallyEdge for the same reason (TallyEdges are route    *)
(* adjacencies); it is carried as ONE monotone chit, vrecov: TRUE = one    *)
(* unit has moved V -> D on that tally.  VoterRecover is gated on the      *)
(* Attributable switch — the leaderless variant's per-voter attribution    *)
(* (SplitAttributableToLiarRaw holds there and only there, 13.99/13.96) —  *)
(* and on the charge actually having reached the nominator                 *)
(* (NominatorCharged): recovery without a borne residual would be theft    *)
(* from V (e.g. the all-void walk-away leaves D at 0 with nothing to       *)
(* recover).                                                               *)
(* NOTE: vrecov assumes the {D, V} tally always has capacity for the       *)
(* charge; an exhausted nominator<->voter tally leaves the residual stuck  *)
(* at the nominator even in the leaderless variant — the nominator must    *)
(* reserve on BOTH its route tally and its voter tally (the cap finding,   *)
(* ballot-voting.md § 13.991.2).                                           *)
(*                                                                         *)
(* THE CAP (question 4).  At L = 4 every reachable mixed terminal leaves   *)
(* AT MOST ONE honest party short, one unit (checked: LiabilityWithinCap,  *)
(* an invariant, not just a terminal claim).  The non-contiguous split     *)
(* commit/void/commit IS reachable here (GatedRelease(B) voids {B,C}       *)
(* between two commits): it has two commit-void boundaries but still one   *)
(* short party — C — while B keeps a +1 WINDFALL (the payer's unit, which  *)
(* no guarantee claws back: nobody is short by it).  In general a relay    *)
(* p_i is short iff its payer-side tally voided while its payee-side one   *)
(* committed; two consecutive relays cannot both satisfy that (they share  *)
(* the middle tally), so shorts form an independent set among the L - 2    *)
(* relays and the worst case is ceil((L - 2) / 2) units, reached from      *)
(* L = 5 up (void/commit/void/commit leaves B and D short together).  The  *)
(* bound is CHECKED only at L = 4 (this carrier); the k-unit longer-route  *)
(* case is extrapolated by that argument, not run — the nominator must     *)
(* reserve k lift-amounts, not one, on longer routes.                      *)
(*                                                                         *)
(* THE DISHONEST PROPOSER.  GLNext gives D no extra action: a proposer     *)
(* colluding with its own panel IS the OverBudget oracle nondeterminism    *)
(* (the two liars are its puppets; it can also simply decline to claim).   *)
(* NominatorNeverAhead (invariant, every config) pins the incentive        *)
(* claim: BalGL(D) <= Intended(D) in EVERY reachable state — engineering a *)
(* split never nets the proposer more than honest completion, and once     *)
(* the chain charges it, exactly one unit less (NominatorBearsResidual).   *)
(*                                                                         *)
(* Checked configs (each a -config run on this module; see runs.md):       *)
(*   GatedLiabilityWithinBudget.cfg — budget kept: the liability layer is  *)
(*     DORMANT (LiabilityDormant) and the full GatedWithinBudget set       *)
(*     still holds.                                                        *)
(*   GatedLiabilityProposer.cfg — over budget, Attributable off (the       *)
(*     proposer variant: the split is laundered, no voter convictable):    *)
(*     NoHonestShortLiable + NominatorBearsResidual — the charge-back      *)
(*     repairs the GatedOverBudget seam and the nominator eats exactly     *)
(*     one unit.                                                           *)
(*   GatedLiabilityLeaderless.cfg — over budget, Attributable on:          *)
(*     CheatRecovered — the nominator passes the unit on to V.             *)
(*   scratch-GatedLiabilityPinned.cfg — LiabilityOn off over budget: the   *)
(*     add-a-variable regression (every wrapped action pins liab/vrecov).  *)
(*   scratch-GatedLiability*Probe.cfg — the vacuity witnesses (each a      *)
(*     deliberately-FALSE invariant; the greens are meaningless without    *)
(*     them).                                                              *)
(*                                                                         *)
(* Same standing discipline as GatedBalance: no CONSTRAINT in any config,  *)
(* no ExploreFrontier.  Run from packages/tallynet/formal/:                *)
(*   ./bin/tlc -fpmem 0.5 -metadir <local> -config <cfg> GatedLiability.tla*)
(***************************************************************************)

EXTENDS GatedBalance

CONSTANTS V      \* the nominated panel voter: a value-layer counterparty only
                 \* (not in Voters/Nodes — see the module header)

ASSUME V \notin Nodes

(* The nominator BY NAME, not by the Payee role: the design note fixes
   proposer = payee by default, but the exemptions below must keep meaning
   if a later config makes proposer # payee (ticket edge case). *)
NominatorGL == D

(* TRUE by default; the pinned scratch cfg turns it off so LiabCharge (and
   with it VoterRecover) is dead and LiabilityDormant must HOLD — certifying
   every wrapped action pins the two new variables (the add-a-variable trap;
   the scratch-GatedPinned precedent). *)
LiabilityOn == TRUE

(* FALSE by default (the PROPOSER variant: two liars launder the split, no
   voter is convictable — scratch-BallotNoDoubleLaunder, 13.96).  The
   LEADERLESS config turns it on, mirroring SplitAttributableToLiarRaw
   (BallotTwoLiarsNoDouble, 13.99): the split convicts a specific voter, so
   the nominator may pass the residual on to V. *)
Attributable == FALSE

--------------------------------------------------------------------------------

VARIABLES
    liab,    \* [TallyEdges -> BOOLEAN], MONOTONE (FALSE -> TRUE only): a
             \* liability (guarantee charge-back) chit on that route tally —
             \* the committed tally's value effect is reversed, the receiver
             \* covering the giver.  Append-only: the certificate pair is
             \* permanent evidence, so a charge is never undone.
    vrecov   \* MONOTONE boolean: the nominator has recovered one unit from
             \* V on the {D, V} voter tally (the leaderless recovery leg)

varsGL == <<held, decision, net, now, down, edge, recov, received, expired,
            liab, vrecov>>

GLInit == GBInit /\ liab = [e \in TallyEdges |-> FALSE] /\ vrecov = FALSE

(* The verifiable split: both self-proving certificates exist.  Read
   god's-eye, like received/expired themselves (the GatedBalance NOTE); no
   per-voter fault is needed (the design note's enforceability argument). *)
SplitProven == received /\ expired

--------------------------------------------------------------------------------
(* The value layer with the liability chit folded in.                       *)
--------------------------------------------------------------------------------

(* Recovery's Contribution with the liability reversal on top: a charged
   tally transfers nothing (the receiver handed the unit back).  recov is
   all-FALSE here (GeometryInvGB), so Contribution is the plain committed
   transfer. *)
ContributionGL(n, e) == IF liab[e] THEN 0 ELSE Contribution(n, e)

RECURSIVE SumContribGL(_, _)
SumContribGL(n, S) ==
    IF S = {} THEN 0
    ELSE LET e == CHOOSE x \in S : TRUE
         IN ContributionGL(n, e) + SumContribGL(n, S \ {e})

(* The {D, V} voter-tally leg: one unit V -> D once vrecov is set.  Zero for
   everyone else; V has no route tally, so this term is V's whole balance. *)
VoterLeg(n) ==
    IF ~vrecov THEN 0
    ELSE IF n = NominatorGL THEN 1
    ELSE IF n = V THEN -1
    ELSE 0

BalGL(n) == SumContribGL(n, { e \in TallyEdges : n \in e }) + VoterLeg(n)

(* n's own tallies are all settled — the claimant "proves it settled short"
   (the design note): a pending tally could still commit and make it whole. *)
NodeSettledGL(n) == \A e \in TallyEdges : n \in e => edge[e] # "pending"

(* The charge has reached the nominator: a liability chit sits on a tally
   that DELIVERS to it (its received unit went back down the chain). *)
NominatorCharged == \E e \in TallyEdges : liab[e] /\ Receiver(e) = NominatorGL

--------------------------------------------------------------------------------
(* The two liability actions.                                                *)
--------------------------------------------------------------------------------

(* A settled-short honest party claims its inward guarantee: it attaches the
   liability chit to its OWN committed, un-charged giving tally — the
   neighbour on the proposer's side hands the unit back, making the claimant
   whole and moving the -1 one hop proposer-ward.  The nominator is excluded
   BY NAME (it holds no inward guarantee — the chain's terminus; structural
   here anyway, since the payee gives on no route tally).  Idempotent and
   monotone (~liab[e]); first-write-wins is moot — only the giver claims its
   own giving tally.  A short claimant always HAS a committed un-charged
   giving tally: shortfall means exactly that its giving tally committed
   un-charged while its receiving side contributes nothing (void, charged,
   or — excluded by NodeSettledGL — pending). *)
LiabCharge(n) ==
    /\ LiabilityOn
    /\ SplitProven
    /\ n \in Honest \ {NominatorGL}
    /\ n \notin down
    /\ NodeSettledGL(n)
    /\ BalGL(n) < Intended(n)
    /\ \E e \in TallyEdges :
         /\ Giver(e) = n
         /\ edge[e] = "commit"
         /\ ~liab[e]
         /\ liab' = [liab EXCEPT ![e] = TRUE]
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, received,
                   expired, vrecov>>

(* The leaderless recovery leg: once the charge has reached the nominator
   AND the split is per-voter attributable, the nominator recovers the unit
   from the cheating voter on their {D, V} tally.  Dead in the proposer
   variant (Attributable = FALSE): a laundered split convicts nobody, so the
   nominator bears the residual (NominatorBearsResidual).  The
   NominatorCharged guard keeps the leg honest: no borne residual, no
   recovery (an all-void walk-away gives D nothing to recover). *)
VoterRecover ==
    /\ LiabilityOn
    /\ Attributable
    /\ SplitProven
    /\ NominatorCharged
    /\ ~vrecov
    /\ vrecov' = TRUE
    /\ UNCHANGED <<held, decision, net, now, down, edge, recov, received,
                   expired, liab>>

--------------------------------------------------------------------------------
(* GatedBalance's actions, wrapped to pin the two new variables (the        *)
(* add-a-variable trap; scratch-GatedLiabilityPinned.cfg is the regression).*)
--------------------------------------------------------------------------------

PromiseGL(p)      == PromiseGB(p)      /\ UNCHANGED <<liab, vrecov>>
VoteGL(v)         == VoteGB(v)         /\ UNCHANGED <<liab, vrecov>>
PushGL(n)         == PushGB(n)         /\ UNCHANGED <<liab, vrecov>>
DeliverGL         == DeliverGB         /\ UNCHANGED <<liab, vrecov>>
TickGL            == TickGB            /\ UNCHANGED <<liab, vrecov>>
GatedCommitGL(n)  == GatedCommit(n)    /\ UNCHANGED <<liab, vrecov>>
GatedReleaseGL(n) == GatedRelease(n)   /\ UNCHANGED <<liab, vrecov>>
CertReceivedGL    == CertReceived      /\ UNCHANGED <<liab, vrecov>>
CertExpiredGL     == CertExpired       /\ UNCHANGED <<liab, vrecov>>

GLNext ==
    \/ \E p \in Participants : PromiseGL(p)
    \/ \E v \in Voters : VoteGL(v)
    \/ \E n \in Nodes : PushGL(n) \/ GatedCommitGL(n) \/ GatedReleaseGL(n)
                            \/ LiabCharge(n)
    \/ CertReceivedGL
    \/ CertExpiredGL
    \/ VoterRecover
    \/ DeliverGL
    \/ TickGL

GLSpec == GLInit /\ [][GLNext]_varsGL

--------------------------------------------------------------------------------
(* Properties.                                                               *)
--------------------------------------------------------------------------------

TypeInvariantGL ==
    /\ TypeInvariantGB
    /\ liab \in [TallyEdges -> BOOLEAN]
    /\ vrecov \in BOOLEAN

(* A claim is still outstanding: some settled-short honest non-nominator has
   a committed un-charged giving tally (LiabCharge's guard as a state
   predicate, minus the config switches).  The headline conditions on its
   absence — Recovery's WaveDone idiom. *)
ClaimPending ==
    /\ SplitProven
    /\ \E e \in TallyEdges :
         /\ edge[e] = "commit"
         /\ ~liab[e]
         /\ Giver(e) \in Honest \ {NominatorGL}
         /\ NodeSettledGL(Giver(e))
         /\ BalGL(Giver(e)) < Intended(Giver(e))

LiabSettled == AllSettled /\ ~ClaimPending

(* THE HEADLINE: once every tally is settled and the liability chit has run
   (no claim outstanding), no honest party other than the NOMINATOR ends
   worse than it bargained for — OVER BUDGET INCLUDED.  This is the chain
   guarantee repairing the GatedOverBudget seam: where NoHonestShortGated is
   violated (the priced split), NoHonestShortLiable holds.  The exemption is
   the nominator by name, not the payee role (they coincide here). *)
NoHonestShortLiable ==
    LiabSettled => \A n \in Honest \ {NominatorGL} : BalGL(n) >= Intended(n)

(* PROPOSER VARIANT: with the charge at the nominator and no recovery leg
   run, the nominator ends EXACTLY one unit short of its bargain — the
   residual comes to rest on the party that chose the panel (the direct
   analogue of RecoveryReferee's NominatorBears, 13.4883).  The ~vrecov
   conjunct makes the invariant checkable in the leaderless config too
   (there it pins the pre-recovery state). *)
NominatorBearsResidual ==
    (LiabSettled /\ NominatorCharged /\ ~vrecov)
        => BalGL(NominatorGL) = Intended(NominatorGL) - 1

(* LEADERLESS VARIANT: after the recovery leg the nominator is whole and the
   cheating voter bears the unit. *)
CheatRecovered ==
    (LiabSettled /\ NominatorCharged /\ vrecov)
        => /\ BalGL(NominatorGL) = Intended(NominatorGL)
           /\ BalGL(V) = -1

(* THE CAP (question 4), as a state invariant: the nominator is never more
   than ONE lift-unit below its bargain, at any point of the run — charge
   and recovery included.  CHECKED AT L = 4 ONLY; see the module header for
   the ceil((L - 2) / 2)-unit extrapolation on longer routes. *)
LiabilityWithinCap == BalGL(NominatorGL) >= Intended(NominatorGL) - 1

(* THE INCENTIVE PIN (the dishonest-proposer probe): the nominator never
   ends AHEAD of its bargain either — a proposer colluding with its own
   panel (= the OverBudget oracle; GLNext gives D no extra action) cannot
   profit from a split: every unit it splits is charged back to itself. *)
NominatorNeverAhead == BalGL(NominatorGL) <= Intended(NominatorGL)

(* Within budget (and in the pinned regression) the bond is DORMANT: no
   liability chit, no recovery.  Within budget this is because SplitProven
   requires both certificates — AgreementGated forbids exactly that. *)
LiabilityDormant == (\A e \in TallyEdges : ~liab[e]) /\ ~vrecov

(* Structural pins: every charge sits on a committed tally under a proven
   split; the recovery leg ran only attributably, over a borne charge.
   (edge writes are first-write-wins and liab/vrecov are monotone, so both
   are stable, not just attach-time guards.) *)
LiabJustified ==
    \A e \in TallyEdges : liab[e] => (edge[e] = "commit" /\ SplitProven)

VRecovJustified == vrecov => (Attributable /\ NominatorCharged /\ SplitProven)

(* The two new variables are monotone (an action property; with the layer
   off — the pinned run — it also certifies no wrapped action moves them). *)
MonotoneGL == [][ /\ \A e \in TallyEdges : liab[e] => liab'[e]
                  /\ vrecov => vrecov' ]_varsGL

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE "invariants", scratch .cfgs; each     *)
(* VIOLATION is a reachability witness — the greens above are meaningless   *)
(* without them).  All four must HOLD in scratch-GatedLiabilityPinned.cfg   *)
(* (the layer is off).  The inherited ProbeNoMixed is re-run under this     *)
(* module (scratch-GatedLiabilityMixedProbe.cfg): the over-budget split     *)
(* terminal must stay reachable under the added layer; likewise the         *)
(* inherited ProbeNoAllCommit within budget.                                *)
--------------------------------------------------------------------------------

ProbeNoLiabilityCharged == \A e \in TallyEdges : ~liab[e]

(* "ProbeNoRecovery" is taken by Recovery.tla (the recov-chit witness),
   hence the Voter- prefix. *)
ProbeNoVoterRecovery == ~vrecov

(* The fully-charged terminal — the exact antecedent NominatorBearsResidual
   conditions on: everything settled, no claim outstanding, charge at the
   nominator. *)
ProbeNoChargedTerminal == ~(LiabSettled /\ NominatorCharged)

(* The recovered terminal — CheatRecovered's exact antecedent. *)
ProbeNoRecoveredTerminal == ~(LiabSettled /\ NominatorCharged /\ vrecov)

(* The charge waving MORE THAN ONE HOP: a liability chit on both {B, C} and
   {C, D} at once (B charges its giving tally, then the now-short C charges
   its own, D bears).  The single-chit witnesses above show a charge FIRING;
   this one shows it WAVING — the module's central "hop by hop toward the
   proposer" claim, otherwise only covered in the aggregate NoHonestShortLiable
   / NominatorBearsResidual space.  Over budget only
   (scratch-GatedLiabilityWaveProbe.cfg). *)
ProbeNoTwoHopWave == ~(liab[{B, C}] /\ liab[{C, D}])

================================================================================
