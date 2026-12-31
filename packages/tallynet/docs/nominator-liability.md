# Nominator liability: a bonded panel of voters

A way to let a group of voters decide a lift without asking anyone to trust a stranger. The party that picks the
voters puts up a **bond** for them, and the bond travels back along the payment route from partner to partner,
the same way credit does.

**Status.** A research result, not yet part of the design. It was explored in tickets 13.991.1–13.991.3 (the
split bond) and 13.992.1–13.992.4 (the stall bond). The formal model and the simulator both support it; the
gaps are listed in [What is not yet established](#what-is-not-yet-established). Whether to adopt it is the
owner's decision. The evidence lives in
[`findings/ballot-voting.md`](../formal/findings/ballot-voting.md) (§ 13.991–§ 13.992.2),
[`findings/runs.md`](../formal/findings/runs.md) and the
[voter-set acceptance experiment](../../tallysim/experiments/voter-set-acceptance/README.md).

The document is written in three layers, each more exact than the one before:

1. [In plain terms](#1-in-plain-terms): the idea, with no jargon.
2. [How it works](#2-how-it-works): the rules and what they achieve, using the terms defined in
   [Terms](#terms).
3. [Technical statement and evidence](#3-technical-statement-and-evidence): the model, the properties it
   checks, the runs, and how strong each result is.

---

## 1. In plain terms

### The setting

People in this network lend to each other through private, pairwise relationships. Alice trusts Bob, so she
lets Bob owe her up to a limit she chose. Bob trusts Carol, Carol trusts Dana. Nobody needs a bank in the middle.

To pay Dana, Alice does not need to know Dana. The payment hops along the chain: Alice → Bob → Carol → Dana.
Each person passes the payment one step further, so everyone in the middle ends up even.

The hard part is making sure the hops either **all** happen or **none** do. If Alice's hop to Bob is cancelled
but Bob's hop to Carol goes through, Bob has paid Carol and got nothing back.

### Who decides whether the payment went through?

Someone has to declare the payment either done or cancelled. One option is a small group of independent
**voters**, say four of them, where any three are enough to decide. This was shown to be safe: one dishonest
voter out of four cannot make the group say "done" to some people and "cancelled" to others.

But there is a catch. Bob has to accept those voters before he takes part, and Bob only trusts people he
already deals with. On a long chain, almost no one is a trusted contact of *everyone* on it, so almost no group
of voters is acceptable to all. In the measurements, a four-voter group was acceptable on fewer than 5 % of
realistic payments.

There were two obvious ways out, and both were bad:

- **Give up on groups of voters**, and lose the protection they give.
- **Appoint a handful of big, well-known "notaries"** that everyone agrees to accept. That puts every payment
  in the hands of the same few parties. Two of them colluding could break every payment they sit on, and they
  would see who pays whom.

"Trust a friend of a friend" was also rejected. Your credit limit with a friend caps how much that friend can
cost you. A friend's friend you have never dealt with is not capped at all, and you would have no one to hold to
account.

### The idea: whoever picks the voters guarantees them

Suppose Dana, who is being paid, picks the voters. She may pick only people she herself deals with. In picking
them she makes a promise: **"If my voters mess this up and someone on the route loses out, I will make it
good."**

The promise is not made to strangers. It is passed hand to hand along the route:

- Dana guarantees Carol.
- Carol guarantees Bob.
- Bob guarantees Alice.

Each guarantee runs between two people who already deal with each other and already trust each other. Bob does
not have to trust Dana's voters, or even know who they are. He relies on Carol, whom he trusts anyway.

If the voters cheat and Bob ends up out of pocket, Bob asks Carol to make it good. If that leaves Carol short,
Carol asks Dana. Dana has no one to pass it to, because she chose the voters. So **the loss ends up with the
person who chose the voters**. Everyone in the middle ends up exactly where they would have been.

It is like co-signing a loan, except the co-signature is split into links. Each link joins two people who
already know each other.

### What it buys

- **Groups of voters become usable on long routes.** In the simulation, a four-voter group became acceptable
  on about three quarters of payments, compared with under 5 % before. On six-hop routes it was still about two
  thirds, where "friend of a friend" had dropped to zero.
- **No notaries.** Each payee picks from their own contacts, so the voters are spread across the whole network
  instead of piling up on a few big parties.
- **Nothing changes in who you trust.** Every relationship anyone relies on is still one they chose.
- **A silent panel no longer ties up your credit for free.** If the picker's voters just go quiet — so the
  payment neither completes nor cancels — everyone on the route is stuck holding the credit they set aside for
  it. The picker now **pays each of them for that waiting time**, at a rate agreed up front, until they are
  allowed to stop holding it. As with a cheating panel, the cost lands on the picker, never on anyone in the
  middle.
- **It costs nothing when things go right.** The guarantee only does anything if the voters actually cheat or
  go silent. On an honest payment, no one pays anything for it.

### What it does not do

- **It does not make a rigged panel honest.** If Dana picks voters who do whatever she says, she controls the
  outcome. What changes is that she can no longer **profit** from cheating, or push the loss onto someone in
  the middle. She pays for it herself.
- **The voter is not always the one who pays in the end.** In one version of the voting, the cheating voter
  can be identified and Dana can recover the loss from them. In the other version, a cheat can be hidden, and
  Dana keeps the loss. That is the price of having chosen badly.
- **It does not stop a stalled payment, only pays for the delay.** If the picker's voters go silent, the
  payment is stuck until they speak or the deadline passes — the guarantee cannot force a silent panel to
  answer, just as it cannot make a rigged one honest. What it does is make the picker compensate everyone whose
  credit was held while the payment hung, so the waiting costs the picker, not a party in the middle.

---

## Terms

Terms from [`docs/lift-model.md`](../../../docs/lift-model.md) are restated here so this page stands alone.

**The network**

- **Party** — an entity (person, group, corporation) that holds tallies.
- **Tally** — a contract between two parties (**tally partners**, or simply **partners**): an agreement plus a
  ledger of chits. Each side sets a **credit limit**, the most it will let the other owe it.
- **Chit** — a signed pledge of value, in some unit of account, recorded on one tally.
- **Degree** — how many distinct partners a party has.

**A lift**

- **Lift** — an atomic set of chits across a chain of tallies that moves value from one party to another.
  "Atomic" means all of its chits take effect, or none do.
- **Route** — the chain of parties the lift runs through, written ⟨A, B, C, D⟩. **L** is the number of parties
  on it; a route of L parties has L − 1 tallies (**hops**).
- **Payer** / **payee** — the first and last party on the route.
- **Relay** — a party strictly between payer and payee. It receives on one tally and gives on the next, so it
  nets zero on an honest lift.
- **Participant** — any party on the route.
- **Bargain** (`Intended` in the model) — what a party expects its balance change to be if the lift goes
  through: −1 for the payer, 0 for a relay, +1 for the payee, in lift units.
- **Short** — a party whose balance ends below its bargain. **Windfall** — a party whose balance ends above it.
- **Settle** — a tally resolves the lift's chit one way: **commit** (the chit takes effect) or **void** (it
  does not).
- **Split** — some tallies on the route commit and others void, so the lift is not atomic. On ⟨A,B,C,D⟩, if
  {A,B} voids and {B,C} commits, relay B has given without receiving and is one unit short.

**Deciding a lift**

- **Voter** — a party whose vote decides the lift. **Referee** — a voter that is not on the route.
- **Panel** — the set of voters named for a lift. **n** is its size.
- **Quorum (Q)** — the number of matching votes needed to decide. "`3-of-4`" means n = 4, Q = 3.
- **Ballot voting** — the voting scheme of tickets 13.91–13.99. Voters vote in numbered rounds (**ballots**),
  and a later vote must cite the earlier quorum that licenses it.
- **Certificate** — Q signed confirmations of one outcome. It proves itself: anyone can check it without
  trusting whoever shows it. Design (c) uses two:
  - **received** — the panel saw the payee's commit in time, so tallies may commit;
  - **expired** — the deadline passed with no commit, so tallies may release (void).
- **Design (c)** — "payee decides, group gates the value". Only the payee can commit, but no tally settles
  without the group's received certificate, and none releases without its expired certificate. There is no
  unwind. This is the design nominator liability is built on.
- **Budget** — how many lying voters a design tolerates. For `3-of-4` ballot voting the budget is one.
  **Within budget**: at most one liar, and no split can happen. **Over budget**: two liars can make both
  certificates exist, and the route splits. One honest relay then ends one unit short. This is the **seam** the
  bond repairs.
- **Proposer variant** / **leaderless variant** — two forms of ballot voting:
  - *Proposer*: each ballot has a leader that proposes, so delay is bounded. But over budget, two liars can
    **launder** a split: their signatures look exactly like an honest change of mind, so no voter can be
    convicted.
  - *Leaderless*: no leader. Over budget, a split always convicts a specific liar. But one voter can hold the
    lift open without limit and without leaving provable fault.
- **Attribution** — evidence that convicts a *specific* voter of voting both ways.

**Trust and acceptance**

- **Trust reading** — the rule for which voters a party will accept:
  - **partners** — the party itself and its tally partners;
  - **partners-of-partners** — partners plus their partners (two-hop trust; ruled out);
  - **well-known** / **recognised-hub tier** — also accept the network's best-connected parties (**hubs**),
    with or without a tally;
  - **nomination-backed** — the reading introduced here.
- **Acceptance test** — how many distrusted voters (**u**) a party will tolerate:
  - **c7** — u < Q: distrusted voters cannot form a quorum by themselves (lift-model C7);
  - **split** — u ≤ 2Q − n − 1: too few to make two honest parties settle opposite ways;
  - **stall** — u ≤ n − Q: too few to block a quorum by going silent.

  For `3-of-4`, split and stall both allow only one distrusted voter.
- **Split acceptance** — the share of routed payments for which some panel passes the split test for *every*
  party on the route.
- **Top-voter share** — across all acceptable routes, the share whose panel includes the single most-used
  voter. A measure of concentration: 1.00 means one voter sits on every panel.

**This design**

- **Proposer** — the route endpoint that names the panel. By default, the payee.
- **Nominate** — name a voter for the panel. Only the proposer nominates, and only its own tally partners.
- **Bond** — the proposer's promise to make good any route party the panel leaves short.
- **Guarantee** — one link of the bond, carried on one route tally. Each party holds an **inward** guarantee
  from its neighbour toward the proposer, and gives an **outward** guarantee to its neighbour away from the
  proposer. The proposer holds no inward guarantee.
- **Guarantee chain** — all the guarantees along the route, back to back.
- **Charge-back** — collecting on an inward guarantee: the lift's committed chit on that tally is reversed, so
  the neighbour toward the proposer gives the unit back. Charge-backs **wave** hop by hop toward the proposer.
- **Residual** — the unit that reaches the proposer and stops there.
- **Recovery leg** — the proposer passing the residual on to the convicted voter, over its own tally with that
  voter. Possible only with attribution (leaderless variant).
- **Reserve** — the credit a proposer must hold back to cover its worst case before it may nominate.

**The stall bond**

- **Stall** — the panel emits *neither* certificate: nothing settles and no value moves, but every route party
  keeps holding the credit it reserved for the lift. The opposite failure to a split.
- **Holding window** — the span, from the panel first falling silent to a party stopping its reservation, over
  which that party is kept out of its own credit.
- **Stall rate** — the price per unit of logical time at which held credit is compensated. A term of the lift
  (R17), not a protocol constant.
- **Stall compensation** — what a party is owed for a holding window: its stall rate times the window's length.
- **Unreserve** (lift-model H1) — a party stops holding capacity for the stuck chit, ending its holding window
  and so capping the rate. The stall bond assumes it, but does not build it.
- **Give-up attestation** — the signed ballot fact a voter already produces when its deadline passes ("by my
  ballot `b` I had seen no deciding certificate"). The positive signature a stall claim is built from.
- **Rebuttable claim** — a stall claim that stands unless the inward guarantor produces a certificate at a
  ballot ≤ `b`. It compensates for the delay and never settles the lift.
- **Holding-period residual** — the total stall compensation that reaches the proposer and stops there,
  `rate × deadline × (L − 1)`; the stall analogue of the split residual.

**Strength of a result** (the [summary legend](../formal/findings/summary.md))

- **complete** — the model checker explored every reachable state.
- **bounded** — explored every state up to a depth, but did not finish.
- **simulation** — random runs.
- **argued** — reasoned, not run.
- **witness** — a deliberately false property that the checker breaks, which proves a state is reachable.
  Without witnesses, a property that holds could be holding only because nothing interesting happens.

---

## 2. How it works

### The problem, in the repo's terms

Ballot voting with `3-of-4` is safe within budget (`BallotLiar`, complete). Design (c) keeps every honest party
whole within budget (`GatedWithinBudget`). But under A4 a party trusts only its partners, and R18 makes each
participant judge the panel for itself. A panel must therefore pass every participant's test at once. Measured
on the profiled population under partners-only trust, split acceptance is **4.5 %** for `3-of-4` and **21.8 %**
for `all-participants`, no better than a single referee. Group voting is safe but almost never available
([ballot-voting-debate.md](../formal/findings/ballot-voting-debate.md) § 5).

Two-hop trust was rejected because it breaks C4. A tally caps the harm a partner can do at the credit limit the
party chose. A stranger's harm has no cap and no recourse. Nominator liability keeps the reach of two-hop trust
but keeps the risk inside tallies.

### The four rules

1. **Nomination.** The proposer (by default the payee) names the panel, using R17's nominations, and may name
   only voters it holds a tally with. By naming them it bonds for them.
2. **The guarantee rides the route, back to back.** When a party promises the lift, it also gives its
   neighbour away from the proposer a guarantee: "if the panel splits this lift and leaves you short, I cover
   it." It is covered by the same guarantee from its neighbour toward the proposer. On ⟨A,B,C,D⟩ with proposer
   D: D guarantees C, C guarantees B, B guarantees A.
3. **Trust stays in each party's own tallies.** Every party's guarantee counterparty is one of its two route
   neighbours, a partner it already extends credit to. Nobody needs to trust the voters, only its own partner's
   guarantee. A4 holds unchanged.
4. **On a split, charge back toward the proposer.** A party left short shows its inward guarantor the two
   conflicting certificates. Both are self-proving, so this does not depend on who lied. The guarantor reverses
   the committed chit on their tally. If that leaves the guarantor short, it does the same with its own inward
   guarantor. The charge stops at a party that is no longer short, or at the proposer. If the split convicts a
   specific voter, the proposer recovers the unit from that voter on their tally.

### Why an honest relay nets zero

A relay has exactly two route neighbours. It gives one guarantee outward and holds one inward. If it pays out on
the outward guarantee, that leaves it short, so it collects on the inward one. Either way it ends at its
bargain. The risk is not destroyed. It moves along the chain and collects at the proposer, the only party with
no inward guarantee.

### Two kinds of proof, of different strength

- **Making honest parties whole needs only a verifiable split.** The two certificates prove themselves
  (`ConfirmsImplyQuorum`, complete even with two liars). A claimant proves "the lift split and I settled
  short" without naming a liar. So the chain works in **both** variants, including the proposer variant, where
  attribution fails over budget.
- **Passing the loss on to the cheat needs attribution.** That holds only in the leaderless variant
  (`SplitAttributableToLiarRaw`, 13.99). In the proposer variant a laundered split convicts no one, so the
  proposer keeps the residual.

So liability does **not** force the leaderless variant. It forces it only if the loss must end on the cheat
rather than on the party that chose the cheat. The residual is also the **incentive**: a proposer that pays
for its panel's splits will name only voters it would stand behind. This is the same discipline the
single-referee design already has, where the nominator bears a lying referee's cost (`NominatorBears`).

### Is this just "payee decides"?

Partly. If the payee names a panel it controls, the panel is its puppet, and group voting adds no safety over
plain payee-decides. The difference is the **externality**. Under plain payee-decides, a dishonest payee can
split the lift and leave an honest relay one unit short with no recourse. Under the bond, every unit of that
harm is charged back to the payee, so it cannot profit from a split or push the loss onto someone else. When
the panel *is* independent, the one-liar-of-four safety of ballot voting comes on top.

### How much a proposer must reserve

- **Four parties: one lift unit**, checked by the model. In the checked case this is not money out of pocket:
  the proposer gives back the payment it was due and ends at 0 instead of +1.
- **Longer routes: up to ⌈(L − 2) / 2⌉ units**, argued. A relay is short exactly when its tally toward the
  payer voided and its tally toward the payee committed. Two neighbouring relays share a tally, so they cannot
  both be short at once. The short relays therefore form an independent set among the L − 2 relays, and
  void/commit/void/commit… is the worst pattern. Windfall parties between a short relay and the proposer absorb
  some of the charge, so the net loss may be smaller, but the reserve has to cover the worst case.
- **The voter tally too.** The recovery leg needs room on the proposer's tally with the voter. If that tally is
  full, the residual stays with the proposer even in the leaderless variant. So the proposer reserves on both
  its route tally and its voter tally.

| Route length L | Relays (L − 2) | Most relays short at once | Status |
| --- | --- | --- | --- |
| 4 | 2 | 1 | checked |
| 5 | 3 | 2 | argued |
| 6 | 4 | 2 | argued |
| 7 | 5 | 3 | argued |

### The second bond: paying for a stall

The guarantee chain above repairs a **split** — voters giving contradictory answers. A panel can hurt the
route the opposite way too: it can **stall**, emitting neither certificate, so nothing settles and every party
keeps holding the credit it reserved for the lift. That is not a one-off loss of a fixed size; it is a cost
that grows the longer the silence lasts, and the split bond does nothing for it. A second bond, riding the
same back-to-back chain, covers it. It has four rules of its own.

1. **The compensation is a rate over time, owed to every route party.** Where the split bond pays one fixed
   unit to the one short party, the stall bond pays each still-holding party its **stall rate** times its
   **holding window** — how long its credit stayed tied up. On a route of L parties that is L − 1 parties owed,
   everyone but the proposer, which bears the cost rather than collecting it. The rate is a term of the lift,
   agreed up front when each party promises (R17; R18 lets each party judge it first), so the proposer knows
   its exposure before it nominates.
2. **The charge waves inward to the proposer, and it is additive.** Each party claims its compensation from its
   inward neighbour, the one toward the proposer; that neighbour claims its own compensation plus the
   pass-through of everyone further out, and so on until the wave reaches the proposer, which holds no inward
   guarantee and pays the whole sum. This is the one place the stall bond differs from the split bond. On a
   split only one relay is genuinely short, and a relay between it and the proposer is a pure conduit: it
   collects inward and pays out the same amount, netting to zero. On a stall *every* party is genuinely harmed,
   so a relay is not a conduit — it **keeps exactly its own** compensation and passes the rest inward. The sum
   therefore grows as it waves in (additive) and terminates in full at the proposer.
3. **The claim is a rebuttable give-up attestation — a presence test, never an absence test.** A stall is the
   *absence* of a certificate, and nothing here settles on an absence (C9). So a claimant never asserts "no
   certificate exists". It presents the signed ballot facts it already produces when its deadline passes and it
   advances: "by my ballot `b` I had seen no deciding certificate." The inward guarantor defeats the claim by
   producing **either certificate dated at a ballot ≤ `b`**: if it can, the lift was decided, not stalled, and
   that same certificate settles it. A certificate at a ballot *later* than `b` does not rebut — the stall up
   to `b` really happened, so the compensation for that window stands, and a late commit never refunds it. The
   claim is a side-claim for the delay; it never decides the lift itself.
4. **H1 unreserve bounds the rate.** A rate with no end is an unbounded cost no reserve could cover. The bound
   is lift-model **H1**: after a deadline a still-holding party may **unreserve** — stop holding capacity for
   the stuck chit, accepting that a late commit may push its balance past its own limit for a while — which
   closes its holding window. So the bond pays the rate only from the moment the panel falls silent to the
   unreserve deadline, not forever. H1 is *assumed* here, not built: unreserve and secession as protocol
   mechanisms stay out of scope (see [What is not yet established](#what-is-not-yet-established)).

**The stall bond requires the proposer variant.** The split bond worked in either ballot variant; the stall
bond does not. In the leaderless variant a *single* silent voter — within the one-liar safety budget — can
hold the lift open without bound and without leaving provable fault, so a stall bond would fire on ordinary,
tolerated behaviour and, because silence convicts no one, could never charge the cost onward. The proposer
variant instead bounds a single liar to a few wasted ballots, not a stall; a true stall then needs *two* silent
voters of four, which is over budget. So under the proposer variant the stall bond is dormant within budget and
fires only over it — exactly as a bond should.

**The stall cost is a pure proposer residual.** Silence is unattributable, so a stalled panel convicts no
voter: the cost reaches the proposer and stops there, like a laundered split's residual. That is the intended
incentive — a panel that stalls is one whose picker chose two or more voters that then went silent, so the
picker bears the delay it imposed on everyone by that choice, and will nominate only voters it would stand
behind. A split (both certificates) and a stall (neither) are disjoint outcomes of one lift, so the proposer
holds two reserves but draws at most one on any single lift.

### What availability looks like

Under nomination-backed trust a party accepts any voter the proposer bonds for. Every universally accepted
voter is therefore one of the proposer's partners. A route clears a rule exactly when the proposer has at least
n − t partners, where t is the distrust the test allows. For `3-of-4` under split, that means at least 3
partners. Acceptance depends on the **proposer's degree**, not on whether the middle of the route happens to
share contacts. That is why there is no length cliff.

---

## 3. Technical statement and evidence

### Formal model: `GatedLiability.tla`

[`formal/GatedLiability.tla`](../formal/GatedLiability.tla) `EXTENDS GatedBalance` (13.98), the design (c) value
layer. It works on the same route as the over-budget seam: ⟨A, B, C, D⟩, with payer A, relays B and C, and
payee D. Constants and variables added:

- `NominatorGL == D`. The nominator is fixed by **name**, not by the payee role, so a proposer ≠ payee
  configuration stays meaningful. None is run.
- `V` — one nominated voter, a value-layer counterparty only. It is not in `Voters` or `Nodes`, because the
  certificate oracle already abstracts the panel's voting. Its tally {D, V} is carried as one chit, not as a
  route `TallyEdge`.
- `liab ∈ [TallyEdges → BOOLEAN]`, **monotone** — a charge-back chit on a route tally.
  `ContributionGL(n, e) == IF liab[e] THEN 0 ELSE Contribution(n, e)`: a charged tally transfers nothing. This
  is `Recovery.tla`'s `recov` construction with its direction reversed: the wave runs toward the proposer, not
  away from the payer.
- `vrecov ∈ BOOLEAN`, **monotone** — one unit has moved V → D on {D, V} (the recovery leg).
- Switches: `LiabilityOn` (default TRUE; off in the pinned regression) and `Attributable` (FALSE = proposer
  variant; TRUE = leaderless, standing in for `SplitAttributableToLiarRaw`).

Definitions and actions:

- `SplitProven == received ∧ expired` — the licence: both self-proving certificates exist. No per-voter fault.
- `BalGL(n)` — the sum of `ContributionGL` over n's route tallies, plus `VoterLeg(n)` (+1 to D and −1 to V once
  `vrecov`).
- `LiabCharge(n)` — an honest non-nominator n, not down, all its tallies settled (`NodeSettledGL`), with
  `BalGL(n) < Intended(n)`, under `SplitProven`, sets `liab` on one of its **own** committed, uncharged giving
  tallies. Shortfall implies such a tally exists.
- `VoterRecover` — under `Attributable ∧ SplitProven ∧ NominatorCharged`, sets `vrecov`.
  `NominatorCharged == ∃ e : liab[e] ∧ Receiver(e) = D`. Without that guard the nominator could recover a loss
  it never bore.
- All `GatedBalance` actions are wrapped to leave `liab` and `vrecov` unchanged. `scratch-GatedLiabilityPinned`
  is the regression for this (the "add-a-variable trap").

### Properties and results

`LiabSettled == AllSettled ∧ ¬ClaimPending`: every tally is settled and no honest non-nominator can still
charge.

| Property | Statement | Config | Result |
| --- | --- | --- | --- |
| `NoHonestShortLiable` | `LiabSettled ⇒ ∀ n ∈ Honest \ {D} : BalGL(n) ≥ Intended(n)` — the headline; over budget included | `GatedLiabilityProposer`, `GatedLiabilityLeaderless` | holds — bounded + simulation |
| `NominatorBearsResidual` | `LiabSettled ∧ NominatorCharged ∧ ¬vrecov ⇒ BalGL(D) = Intended(D) − 1` | Proposer, Leaderless | holds — bounded + simulation |
| `CheatRecovered` | `LiabSettled ∧ NominatorCharged ∧ vrecov ⇒ BalGL(D) = Intended(D) ∧ BalGL(V) = −1` | Leaderless | holds — bounded + simulation |
| `LiabilityWithinCap` | state invariant `BalGL(D) ≥ Intended(D) − 1` (L = 4 only) | all three | holds — bounded + simulation |
| `NominatorNeverAhead` | state invariant `BalGL(D) ≤ Intended(D)` — a proposer colluding with its panel (the over-budget oracle) cannot profit | all three | holds — bounded + simulation |
| `LiabilityDormant` | no `liab`, no `vrecov` — within budget, `AgreementGated` forbids `SplitProven` | `GatedLiabilityWithinBudget` | holds — bounded + simulation |
| `LiabJustified`, `VRecovJustified`, `MonotoneGL` | every charge sits on a committed tally under a proven split; recovery only when attributable and charged; both variables only grow | all | holds — bounded + simulation |

Each headline config ran BFS to a depth-21 frontier (about 120–140 M states generated, 19–22 M distinct) and
then simulation to depth 80, with no violation. The complete finish is **deferred to CI**, the same as every
over-budget `Gated*` config. Full rows: [runs.md § 13.991.2](../formal/findings/runs.md).

**Witnesses** (each breaks as expected, complete BFS to the first hit):

| Probe | Shows | Depth |
| --- | --- | --- |
| `scratch-GatedLiabilityChargedProbe` | a charge-back fires over budget | 17 |
| `scratch-GatedLiabilityResidualProbe` | the fully charged terminal: void/void/commit, `liab` on {C,D}; A 0, B 0, C 0, D 0 against D's +1 | 17 |
| `scratch-GatedLiabilityWaveProbe` | the charge waves two hops: `liab` on {B,C} and {C,D}; void/commit/commit | 18 |
| `scratch-GatedLiabilityRecoveryProbe` | the recovery leg fires (`Attributable` on) | 18 |
| `scratch-GatedLiabilityRecoveredProbe` | the recovered terminal: D whole, V at −1 | 18 |
| `scratch-GatedLiabilityMixedProbe` | the split terminal is still reachable with the layer on | 16 |
| `scratch-GatedLiabilityAllCommitProbe` | the fully paid terminal is still reachable within budget | 15 |

**Why the headline is forced and not just observed.** A relay is short iff its payer-side tally contributes
nothing and its payee-side tally committed uncharged. That is exactly the guard of `LiabCharge`. So
`¬ClaimPending ∧ AllSettled` implies no honest non-nominator is short. The payer can never reach −2, so it never
charges, which is correct: nothing upstream owes it. The nominator never ends ahead, because `vrecov` requires
`NominatorCharged`, which zeroes D's route term.

**Found while modelling:**

- **Non-contiguous split.** commit/void/commit is reachable at L = 4. It leaves C short and B with a one-unit
  windfall (the payer's unit, which no guarantee claws back because nobody is short by it). The cap still holds.
- **Voter-tally capacity.** `vrecov` assumes room on {D, V}; see [How much a proposer must
  reserve](#how-much-a-proposer-must-reserve).

### Stall bond: `GatedStall.tla`

[`formal/GatedStall.tla`](../formal/GatedStall.tla) `EXTENDS GatedLiability` and adds the second bond — for a
panel that stalls rather than splits — on the same four-party route ⟨A, B, C, D⟩. Three additions:

- **A bounded logical clock.** Every config sets `TimeLimit = Dl = 2` ticks, re-enabling the clock
  `GatedBalance` had left dead. `Dl` is the H1 unreserve deadline, so every holding window is exactly `Dl`
  ticks — H1 ("a party unreserves at the deadline") is built into the bound as an assumption.
- **The dark-quorum stall oracle, `PanelDark`.** Two dark voters of four leave no quorum on either side, so
  *neither* certificate can ever assemble. `StallProven == PanelDark ∧ (now ≥ Dl) ∧ ¬received ∧ ¬expired` is
  the god's-eye licence. A dark quorum is a *different* over-budget fault from the split's two liars: two liars
  make both certificates, a dark quorum makes neither.
- **Two monotone variables.** `sliab` — the stall-compensation chit per route tally, an accrued *amount*
  (rate 1 per tick) that each under-compensated party raises on its own inward tally toward `rate × Dl`; and
  `unreserved` — the per-party H1 flag.

The headline config is `GatedStallProposer` (the dark-quorum stall); `GatedStallDormant` is the within-budget
companion.

| Property | Statement | Config | Result |
| --- | --- | --- | --- |
| `NoPartyUncompensatedStall` | at a proven-stall terminal, every honest non-proposer ends compensated for at least its own holding window | `GatedStallProposer` | holds — bounded + simulation |
| `ProposerBearsStall` | at that terminal the proposer is out *exactly* `rate × Dl × (L − 1)` | `GatedStallProposer` | holds — bounded + simulation |
| `StallWithinCap` | state invariant: the proposer never goes below −(`rate × Dl × (L − 1)`) at any reachable state | all | holds — bounded + simulation |
| `StallProposerNeverAhead` | `StallBal(D) ≤ 0` everywhere — a proposer colluding with silent voters cannot profit from a stall | all | holds — bounded + simulation |
| `StallDormant` | within budget: no charge, no unreserve — the bond is a standing promise, not a per-lift fee | `GatedStallDormant` | holds — bounded + simulation |
| `LiabilityDormant` | in the stall config the *split* bond stays dormant (a stall has neither certificate) | `GatedStallProposer` | holds — bounded + simulation |
| `StallSplitDisjoint` | no run ever carries both a `liab` and an `sliab` charge (one reserve or two, never both drawn) | all | holds — bounded + simulation |
| `SliabJustified`, `UnreservedJustified`, `MonotoneStall` | every charge sits on an inward tally under a proven stall; both variables only grow | all | holds — bounded + simulation |

`GatedStallProposer` ran BFS to a depth-19 frontier (206.9 M states generated, 31.5 M distinct, 9 min) then
simulation to depth 80 (26.6 M states, 0 violations); `GatedStallDormant` to a depth-20 frontier (127.5 M /
20.5 M) and the same simulation. Both defer the complete finish **to CI**, like every over-budget `Gated*`
config. `scratch-GatedStallPinned` is the add-a-variable regression (stall layer off over the leaderless
over-budget base, clock live). Full rows: [runs.md § 13.992.2](../formal/findings/runs.md).

**Witnesses** (each breaks as expected, complete BFS to the first hit):

| Probe | Shows | Trace |
| --- | --- | --- |
| `scratch-GatedStallFiresProbe` | the stall chit fires — the neither-certificate stall terminal is reachable | 4-step, BFS 755 / 362 |
| `scratch-GatedStallWaveProbe` | the charge waves two hops and **accumulates**: `sliab{B,C} = 1 < sliab{C,D} = 2`, the inner strictly larger — the additive wave the split bond's cancelling wave could never show | 6-step, BFS 9,533 / 3,459 |
| `scratch-GatedStallUnreserveProbe` | a party really unreserves at the deadline (the H1 flag is reachable, not decoration) | 4-step, BFS 843 / 390 |
| `scratch-GatedStallResidualProbe` | the fully-charged terminal: `sliab = (Dl, 2Dl, 3Dl) = (2, 4, 6)`, every tally still pending; balances A +2, B +2, C +2, D −6 = −(`rate × Dl × 3`) | 15-step, BFS 34.88 M / 5.80 M |
| `scratch-GatedStallEarlyCertProbe` | a certificate can form *before* the deadline under the live clock (`StallDormant` is non-vacuous) | 2-step, BFS 24 / 21 |
| `scratch-GatedStallMixedProbe` | the two-liar mixed split terminal is still reachable with the stall layer on | 16-step, BFS 11.00 M / 2.02 M |

**The variant choice is argued, not run (Half B).** The value model above is variant-agnostic — its oracle has
no voters in it to go dark — so *which* variant reaches a stall, within or over budget, is read off the
existing 13.92 liveness runs:

- **Proposer variant, within budget** (`LiveBallotLiarProposer`): one liar wastes a bounded number of ballots,
  then the next honest-proposer ballot decides, so no stall forms. Matches `StallDormant`.
- **Proposer variant, over budget** (`LiveBallotDarkQuorum`): two dark voters of four stall everyone (C6),
  which is over the stall budget (`n − Q = 1`). Silence is unattributable (C9), so the cost is a pure proposer
  residual — the `GatedStallProposer` headline's value accounting.
- **Leaderless variant** (`LiveBallotLiarLeaderless`, with `LiarNoFault`): a *single* liar, within budget,
  stalls the lift unbounded and leaves no provable fault, so the bond would fire on tolerated behaviour and
  convict no one. This is why the stall bond forces the proposer variant.

**The cap.** `rate × Dl × (L − 1)` holds as a state invariant at L = 4 (so L − 1 = 3); the `L − 1`
generalisation is argued — every non-proposer route party holds credit and is owed, and the inward telescoping
sum pays each exactly its own — the same status as the split cap's ⌈(L − 2) / 2⌉.

**Availability, both ways (simulator, § 13.992.3).** The acceptance sweep's `stall` column counts a proposer's
bonded voter as trusted against a stall — which is exactly this bond. With the bond, `3-of-4`/stall acceptance
is **0.736** (identical to its split column, since both now rest on the proposer's degree). A counterfactual
reading that leaves stalls *uncovered* (`nomination-backed-no-stall-bond`) collapses that cell to **0.002**.
The stall bond is therefore essentially the entire reason group voting stays available against a stall; the
split bond alone would leave it at the 0.002 floor. See the experiment's Table 5a.

**Found while modelling the stall bond.** A bare "deadline passed, no certificate" state does **not** license a
charge — it is reachable within budget simply because the oracle has not fired yet, so the model needs the
god's-eye `PanelDark` conjunct to tell a *stalled* panel from a merely *slow* one. For an implementation this
means the give-up-attestation / rebuttal exchange is not an optimisation on top of the claim; it is the only
thing separating slow from stalled.

### Simulator reading: `nomination-backed`

[`packages/tallysim/src/voter-set/`](../../tallysim/src/voter-set/) adds a fifth trust reading. Unlike the
others it depends on the whole route, not on one party:

- `trust.ts` — `proposerBackedVoters` gives the proposer's partner set, using the same deduped partner adjacency
  as `partners`. `trustedVotersForReading` rejects this reading, because it has no per-party form.
- `acceptance.ts` — `evaluateNominationBacked`: the pool is the proposer's partners, plus the party itself. It
  fills the panel from the pool. Any shortfall (n minus the proposer's degree) is filled with route parties and
  counted as distrust `u = shortfall` for **every** party. A route is accepted iff `u` passes the test. Using
  one `u` for all parties can only reject more often than a per-party search, never accept more: it is
  **conservative**. `all-participants` is degenerate: every voter is on the guarantee chain, so `u = 0`.
- Proposer endpoint: `"nominationProposer": "payee"` by default, `"payer"` for the mirror.

**Sweep.** 7 specs (uniform and scale-free at 100, 1,000 and 10,000 nodes, plus the profiled population), seeds
1–3, 100 payments per cell, depth bound 8. The nomination-backed reading adds 1,224 records, bringing the committed
artifact to 23,256 (the stall counterfactual of § 13.992.3 later added 1,224 more, for 24,480). The earlier
readings' records are byte-identical to before.

Routed-weighted mean share of routes with an acceptable panel:

| Rule | c7 | split | stall |
| --- | --- | --- | --- |
| single-referee | 1.000 | 1.000 | 1.000 |
| `3-of-4` | 0.894 | 0.736 | 0.736 † |
| `5-of-7` | 0.736 | 0.401 | 0.401 |
| all-participants | 1.000 | 1.000 | 1.000 |

† The `stall` column counts a proposer's bonded voters as trusted against stalls. That rests on the stall bond,
now designed and checked ([§ 3 stall bond](#stall-bond-gatedstalltla), § 13.992.2) — a measured figure, not an
assumption. A counterfactual with no stall bond collapses this cell to **0.002** (Table 5a).

`3-of-4`, split test, by route length:

| Reading | L = 4 | L = 5 | L = 6 | Overall |
| --- | --- | --- | --- | --- |
| partners | 0.000 | 0.000 | 0.000 | 0.039 |
| partners-of-partners (ruled out) | 1.000 | 0.553 | 0.000 | 0.492 |
| **nomination-backed** | **0.864** | **0.772** | **0.665** | **0.736** |
| well-known, f = 0.1 (hub tier) | 1.000 | 1.000 | 1.000 | 1.000 |

The mild fall with length comes only from longer routes tending to end at lower-degree parties.

Concentration (c7):

| Case | Top-voter share | Distinct voters |
| --- | --- | --- |
| `3-of-4`, nomination-backed | 0.170 | 158.7 |
| `3-of-4`, partners | 0.223 | 96.8 |
| `3-of-4`, well-known f = 0.1 | 1.000 | 4.0 |
| single-referee, nomination-backed | 0.091 | 43.9 |

Nomination-backed has the **lowest concentration of any reading**. Payee and payer as proposer differ by at most
0.004 in aggregate (argued: both endpoints are drawn uniformly). The sweep itself ran payee only.

### How it relates to earlier results

| Earlier result | What changes |
| --- | --- |
| `GatedOverBudget` — over budget, one honest relay ends one unit short (13.98) | Repaired: `NoHonestShortLiable` holds on the same route |
| `RecoveryReferee` / `NominatorBears` — the single referee's nominator bears its cost (13.4883) | Generalised to a panel: the proposer bears a split's residual |
| § 13.93 "the nominator (open)" — who answers for a lying panel member | Answered: the proposer, through the guarantee chain |
| 13.96 / 13.99 — attribution over budget only in the leaderless variant | Matters only for the recovery leg, not for keeping honest parties whole |
| Recommendation — availability needs a recognised-hub tier | A hub-free alternative now exists, with lower concentration |
| lift-model C6 — a referee "answers only to its reputation and to whoever nominated it" | Gives the nominator's answerability a concrete mechanism |
| lift-model C6 — a stalled deciding majority can "hold everyone's credit indefinitely" | Bonded too: the proposer compensates every route party for the holding, capped by H1 unreserve (`ProposerBearsStall`, `StallWithinCap`) |

### What is not yet established

- **Complete runs.** The headline configs for both bonds (`GatedLiability*` and `GatedStall*`) are bounded +
  simulation; complete finishes are deferred to CI.
- **The cap beyond four parties.** ⌈(L − 2) / 2⌉ is an argument. The four-party route cannot show it, and no
  longer route has been run.
- **No composed model.** Ballots, balances and guarantee chits are checked separately and joined by argument,
  as with every 13.93/13.98 result. The certificate pair is read from a global view (the `GatedBalance` NOTE).
  For the stall bond this is sharper: the value model's oracle has no voters to go dark, so *which* ballot
  variant reaches a stall, within or over budget, is read off the 13.92 liveness runs (Half B), not composed.
- **A panel of one.** The model has a single explicit voter, V.
- **Proposer in the middle of the route.** Not modelled. The chain would have two arms, one toward each end,
  and the netting argument would need restating for a party holding two inward guarantees.
- **Stall is now bonded (resolved).** The split bond's companion — a bond for a panel that goes silent rather
  than splits — is designed and checked (§ 13.992.2, [`GatedStall.tla`](../formal/GatedStall.tla)): a stall is
  a bounded, proposer-borne, time-based residual. The simulator's `stall` column is now a measured figure, not
  an assumption — `3-of-4`/stall acceptance **0.736** with the bond versus **0.002** without it (§ 13.992.3).
- **The stall licence is god's-eye.** `PanelDark` and `StallProven` are read from a global view, like the
  certificates. The per-party give-up-attestation / rebuttal mechanics are delivery-layer and unmodelled, so
  the late-certificate cases (a certificate at a ballot later than the claim's, the no-refund rule) are not
  exercised.
- **H1 is assumed by the stall bond, not built.** The cap rests on the unreserve deadline existing and being
  honoured; unreserve and secession as protocol mechanisms are out of scope (lift-model H1 is provisional). The
  model's `unreserved` flag is justified, monotone and reachable, but its accrual-ending effect is carried by
  the clock bound, and a late commit *after* unreserve is unmodelled. If H1 does not hold, the stall exposure
  is unbounded.
- **The stall cap's `L − 1` is argued, on a bounded clock.** `rate × deadline × (L − 1)` is checked only at
  L = 4 (`L − 1 = 3`), over a bounded *logical* clock (`Dl = 2` ticks); `L − 1` and longer routes are argument,
  as with the split cap.
- **Payer as proposer.** In the sweep, only the aggregate argument above covers it. The data have not been
  regenerated with it.
- **Sybil.** Each voter needs a real tally with the proposer, and the proposer's reserve is real credit, so a
  puppet panel costs real credit and returns nothing (`NominatorNeverAhead`). This is argued, not attacked in a
  model.
- **Privacy.** Unchanged. `Vote0` needs the complete promise set, so voters still see who is on the route.
- **Protocol code.** None written. Nominating and claiming over the guarantee chain would need vocabulary in
  the [lift rule-set language](lift-rules.md).

### Where to look

- Design note: [`findings/ballot-voting.md`](../formal/findings/ballot-voting.md) § 13.991 (from "The problem
  this solves") and § 13.992 (the stall bond).
- Formal results: the same file § 13.991.2 and § 13.992.2; [`runs.md`](../formal/findings/runs.md) § 13.991.2
  and § 13.992.2.
- Model: [`formal/GatedLiability.tla`](../formal/GatedLiability.tla),
  [`formal/GatedStall.tla`](../formal/GatedStall.tla) and their `.cfg` files.
- Simulator: [`voter-set-acceptance/README.md`](../../tallysim/experiments/voter-set-acceptance/README.md),
  Table 5 and Table 5a (the stall counterfactual).
- Background: [ballot-voting-recommendation.md](../formal/findings/ballot-voting-recommendation.md),
  [ballot-voting-debate.md](../formal/findings/ballot-voting-debate.md).
- Tickets: `tickets/complete/13.991.1`–`13.991.3` and `13.992.1`–`13.992.4`, including the proposed wording
  for `summary.md` and `docs/lift-model.md`.
