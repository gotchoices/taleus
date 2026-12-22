# Ballot voting branch (`logical-clock`): results and recommendation

As of 2026-12-19. Covers tickets 13.91–13.99. Builds on the [debate record](ballot-voting-debate.md) and the
[ballot-voting findings](ballot-voting.md).

## Recommendation

**Merge the branch into `tallynet` as a research track. Do not yet promote ballot voting (design (c)) into the
candidate set.** The branch overturns one standing claim and passes two of its three gates. But its availability
rests on a recognised-hub tier, and it costs a voting round trip on every lift.

Whatever is decided about the design, `summary.md` needs correcting. Its opening sentence ("every design that lets
several voters decide can be split by one lying voter") is now false. Its claim that "every split is attributable"
needs a qualifier.

## What the branch tested

The branch asked whether a group of voters can decide a lift without one liar splitting it. Until now the findings
ruled this out for every multi-voter design. That is why all four candidates in "Where we stand" have the payee
deciding alone.

The variant tested here votes in numbered ballots, a logical clock:

- When a voter's deadline passes, it moves to the next ballot. It does not cast a final void.
- A later vote cites the earlier ballot whose quorum licenses it.
- A lift settles on a certificate of Q counted confirms.

**Design (c)** keeps the payee as decider but gates value on the group. Nothing settles without the group's
*received* certificate, and nothing releases without its *expired* certificate. There is no unwind.

The work ran as tickets 13.91–13.99: TLA+ models in `packages/tallynet/formal/`, plus two tallysim experiments on
who can serve as a voter. A recorded for/against debate ([ballot-voting-debate.md](ballot-voting-debate.md)) set
three gates for promotion:

1. A balance layer.
2. A voter-set policy that is widely acceptable without concentrating on a few hubs.
3. `all-participants` voting at 5–7 voters.

The voting rule (single referee, `3-of-4`, `5-of-7`, `all-participants`) says how many voters a lift needs. The
trust reading says who may fill those seats. Under **partners-only** trust, a party accepts only voters it holds a
tally with. A **hub** is one of the network's best-connected entities: the top fraction f by number of tallies. A
**recognised-hub tier** means parties also accept hubs as voters, tally or not. A referee is a role a voter plays;
a hub is a kind of node that can fill that role.

## Results: safe against one liar of four, available only with hubs

Gates 1 and 2 passed; gate 2 passed only conditionally. Gate 3 was not run. Search strength follows the
[summary legend](summary.md): *complete* (exhaustive), *bounded*, *simulation*, *argued*.

| Question | Result | Strength |
| --- | --- | --- |
| One liar, 4 voters, Q = 3 | No conflicting certificates, even when the deadline race divides the honest voters (`BallotLiar`, 6.28 M states). This is the first multi-voter design in the findings to survive a liar. | complete |
| Two liars | The lift splits. The budget is exactly 1 of 4; larger N is extrapolated, not run. | complete (witness) |
| Liveness | Divided honest voters re-converge once ballots are timely. A silent payee ends the lift void, with no person needed. | complete |
| Gate 1: value layer (`GatedBalance.tla`) | Within budget, no honest party ends short. Over budget, one honest relay loses one unit. A silent payee ends all-void with everyone at 0. | within budget: bounded + simulation + argument (the complete run passed 59.5 M states without finishing); silent payee: complete |
| Over-budget accountability (13.96, 13.99) | It depends on the variant. **Proposer**: bounded delay, but two liars can split with no convictable fault, because their signatures are byte-identical to an honest re-lock. **Leaderless**: the cheater is always named, but one voter can hold a lift without limit and without a provable fault. No variant gives both. | complete on small carriers; one 23-min run deferred |
| Gate 2: who can vote, partners-only trust | Fails. `3-of-4` passes the split test on 4.5 % of routes even in the realistic profiled population, and on 0 % at L ≥ 4 elsewhere. `all-participants` reaches 21.8 %, the same as a single referee. | simulation |
| Gate 2: with a recognised-hub tier | Passes. A rotating least-used hub panel keeps split acceptance at L = 4–6 near 100 %. Top-voter share falls to 0.03 / 0.11 / 0.20 (single referee / 3-of-4 / 5-of-7), and pair-collusion exposure to about 0.06. | simulation (61,479 records) |
| Gate 3: `all-participants` at 5–7 voters | Not run. | — |

Two-hop (partners-of-partners) trust gave the best early availability figures. It was ruled out during the debate,
because trust rests only on a party's own tallies.

## Case for merging

- **It corrects the record.** One-liar safety for a multi-voter design now exists, run complete. The findings
  should not keep saying otherwise.
- **It is additive.** TLA+ modules and configs, tallysim `voter-set/` modules, two experiments, and findings pages.
  No lift protocol code changed.
- **It is verified.** Every TLC verdict was reproduced independently at review; anti-vacuity probes are in place.
  tallysim's suite (75 suites, 1,184 tests) and lint pass; experiment outputs are byte-deterministic.
- **The tooling outlives the design.** The voter-set acceptance and policy sweeps price any referee or notary
  design, including the existing single-referee rows.
- The branch also carries unrelated fixes (the sereus host teardown race, Windows paths and CRLF in the regenerate
  scripts and catalog index). These can be cherry-picked separately if preferred.

## Case against promoting design (c) now

- **Availability needs a notary tier.** Partners-only trust fails gate 2. A recognised-hub tier is a policy
  decision with open problems: "well-known" is a degree ranking that cheap mutual tallies can game, and two
  recognised hubs that collude break every lift they sit on.
- **Privacy.** `Vote0` needs the complete promise set, so voters see who is on the route. Voting on commitments
  instead is an unexplored design question.
- **Cost on every lift.** About 2 signed facts per voter instead of 1, plus a round trip, before any value is
  final. Reserved credit is held throughout, and that exposure (H1) is unmodelled.
- **Narrow gain over the single referee.** Payee + timekeeper referee already ends hung lifts. Ballot voting adds
  tolerance of one lying referee. Under a hub tier the comparison becomes ballot-of-hubs against single-hub
  referee, which is mainly a cost argument.
- **Accountability is a trade.** Bounded delay or over-budget attribution, not both. Over budget, an honest relay
  still loses one unit.
- **Gaps remain.** Gate 3 was not run. The complete within-budget balance run and one leaderless run are deferred
  to CI. The rule-set language lacks the stratified self-citing count, and the fast path depends on it.

## Decisions for the owner

1. **Is a recognised-hub notary tier acceptable?** If not, design (c) stops here; record it and close the track.
2. If it is, **which variant**: proposer (bounded delay) or leaderless (the cheater is always named)?
3. **Which acceptance test** do participants apply: C7 or split? The data say this matters more than the network.
4. **Apply the `summary.md` and `docs/lift-model.md` corrections.** These files are owner-maintained, so agents
   only proposed wording:
    - `summary.md`, opening sentence of "Where we stand": qualify it ("…can be split by one lying voter *on a
      single vote*"). Ballot voting survives one liar of four (`BallotLiar`), and design (c) keeps honest parties
      whole within that budget (`GatedWithinBudget`).
    - `summary.md` ~lines 287 and 527, "every split is attributable": over budget, attribution holds only in the
      leaderless variant (`SplitAttributableToLiarRaw`, 13.99), at the price of unbounded delay. The proposer
      variant cannot attribute over budget (13.96).
    - `docs/lift-model.md` A20 / C9: no single variant gives both over-budget attribution and bounded delay.
    - If design (c) is promoted, its "Where we stand" row can cite the 13.98 runs. Its known flaw: two lying voters
      of four split the lift, and one honest party ends exactly one unit short.

## Where to look

- [ballot-voting-debate.md](ballot-voting-debate.md): the for/against record and the gates.
- [ballot-voting.md](ballot-voting.md): the full findings, sections 13.91–13.99.
- [nominator-liability.md](../../docs/nominator-liability.md): the later (13.991) hub-free path to availability —
  a bonded panel.
- [runs.md](runs.md): every TLC run and its state counts.
- `packages/tallysim/experiments/voter-set-acceptance/` and `voter-set-policy/`: the gate-2 data and READMEs.
- Proposed wording in full: `tickets/complete/13.99-tallynet-formal-leaderless-raw-attribution.md`, and the
  13.98 implement handoff (`git show 884ee73e`).
