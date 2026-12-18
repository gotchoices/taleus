# Ballot voting: the case for and against carrying it forward

A structured debate over the round-based voting studies (13.91–13.95), held after the
[ballot-voting findings](ballot-voting.md) and the
[voter-set acceptance experiment](../../../tallysim/experiments/voter-set-acceptance/README.md) landed. Two
advocates each read the same evidence and wrote an opening brief, then a rebuttal. This page records where they
**converged**, where they **still disagree**, and the **joint gates** that would settle it. Search strengths
follow the [summary legend](summary.md): *complete* / *bounded* / *simulation* / *argued*.

**Status of 13.96 (lock-break exculpation) during the debate:** pending. Both sides argued from both outcomes,
and neither assumed one. Section 6 records what each outcome means.

## 1. Outcome in one paragraph

Both sides started apart, with FOR at "make design (c) a fifth candidate now" and AGAINST at "record it, don't
carry it". They finished at the same place: **design (c), payee decides with the commit gated on a group
certificate, earns a research track, not a row in `summary.md`**. It becomes a candidate only if three results
come back clean: a balance layer for (c), a voter-set policy run that is both widely acceptable and not
concentrated on a few hubs, and an `all-participants` run at realistic size. 13.96 picks the variant (proposer or
leaderless) but cannot rescue availability or value. Both sides agree that `summary.md`'s opening sentence
("every design that lets several voters decide can be split by one lying voter") now needs a qualifier,
whatever happens to the design.

## 2. Agreed by both sides

- **`BallotLiar` is a real first.** With 4 voters, Q = 3 and one flooded liar, there are no conflicting
  certificates even under the deadline race (complete, 6.28 M states). No earlier several-voter design in the
  findings survived one liar.
- **The certificate proves itself.** `ConfirmsImplyQuorum` holds with two liars (complete). The citation
  experiment (`BallotTwoLiarsChecked` complete, `…Unchecked` witness) is what keeps an over-budget split
  attributable.
- **Liveness:** divided honest voters re-converge once ballots are timely (`LiveBallotHonest`, complete via
  `QuiescentDecided`; `LiveBallotDark`, complete temporal). A silent payee's lift ends void with no person
  (`LiveTimekeeperDarkPayee`, complete). With no timely ballot, safety holds and only liveness is lost (C11).
- **The budget is one liar of four.** Two liars split (`BallotTwoLiars`, `TimekeeperTwoLiars`, witness). Larger
  N is closed-form extrapolation, not runs.
- **Every value claim for designs (a) and (c) is argued.** No balance layer exists for them.
- **Partners-only trust does not support fixed-size voter sets on typical routes.** `3-of-4` passes the split
  test on 3.9 % of routes, and on 0 % at L ≥ 4. Routes cluster at L = 4–6.
- **Fixed-size sets under hub trust concentrate.** For `3-of-4` under `well-known` f = 0.1 there are **4.0
  distinct voters** across all acceptable routes: the same four hubs everywhere. The ballot form is strictly
  harder to break than one equally concentrated referee (2 colluders needed, not 1). But the failure becomes
  network-wide rather than per lift.
- **The oracle measured the *minimal* acceptable set, not a selection policy.** Whether a de-concentration
  policy keeps acceptance is unmeasured. Both sides called their claims here guesses until it is measured.
- **The rule-set language lacks the stratified self-citing count** (13.94 vocabulary item 5), and it is
  load-bearing. The fast path is about 2 signed facts per voter, against 1 today, plus one round trip
  (reasoning).

## 3. Still disputed

| Question | FOR | AGAINST |
|---|---|---|
| Which acceptance test is the right one? | Leads with C7 (`3-of-4` 100 % under partners-of-partners; profiled population 99 %). | § 13.94 itself says a prudent party applies **split** under Q = 3 of 4; the C7 figures overstate. No profiled split figure exists. |
| Does the deadline problem belong only to multi-voter designs? | No. Single-decider candidates have the *late-commit* race and pay in value (short relay, overlift), even with zero liars (`summary.md` § "Reading across the rows"). | They have no *split*. (c) swaps one-unit deadline losses for a split exposure at 2 of 4, and nobody has priced that split. |
| What does (c) gain over payee + timekeeper referee? | That row is not among the four "Where we stand" candidates. A silent single referee drops back to payee decides, and one lying referee can sign a bogus expired (`PayeeRefereeAbuse`); the group needs 3 of 4 liars for that. | That row already ends hung lifts. The marginal gain is a narrow band (one lying referee), and the § 13.48954 fix already bounds the worst single-referee case. |
| Is `all-participants` (77.1 % split under partners-of-partners) the opening? | Yes: low concentration (≈ 0.22–0.23 wherever measured) and the route's own parties are the voters. | It is the real opening, but stall acceptance in that cell is 35.8 %. It needs most of the route online, and it was never modelled beyond N = 4 / 3-of-3, which stalls on any one silent party (`LiveBallotThreeDark`). |
| Anonymous delay | No worse than a silent payee; C6 already accepts delay. | C6 accepts a stall by a deciding *majority*. Leaderless voting lets **one** voter hold the lift without limit and without a provable fault (argued; `LiarNoFault`). That is a new exposure. |
| Privacy | No finding measures it. Record digests already use salted set commitments (`tallynet/docs/design.md`). Whether `Vote0` can work over commitments is an open design question. | `Vote0` requires the complete promise set, so voters see route membership. Under hub trust the same four hubs see every lift. |
| Sybil / nomination | Not addressed beyond R17/R18 being per route. | "Well-known" is a degree ranking that cheap mutual tallies can game. Two recognised hubs break every lift they sit on. |

## 4. Corrections made during the debate

Both sides corrected themselves openly in rebuttal. The corrections are recorded here so the numbers can be
trusted.

- **FOR:** the `all-participants` 77 % figure is **partners-of-partners / split** (0.771). The stall figure in the
  same cell is 0.358, and both should have been given. Its "top-voter share ≈ 0.23" came from `well-known` f =
  0.5 under C7, not from the `partners+well-known` f = 0.2 / split cell it was paired with. No concentration
  figure exists for that cell.
- **AGAINST:** withdrew "ballots are always harder to set up than one referee". That holds for fixed-size rules
  only. `all-participants` equals the referee under partners (12.8 % vs 12.8 %) and beats it under
  partners-of-partners (77.1 % vs 60.0 %). It also fixed one search label (`LiveBallotDark` is complete
  *temporal*, not `QuiescentDecided`).
- **Both** noted that § 13.94 of `ballot-voting.md` still says the voter-set experiment "does not exist". It was
  run as 13.95.3. That section is a ticket record and is not rewritten. This note stands as the correction.

## 5. The joint gates

Both sides accept these as the conditions for promoting (c) from a research track to a candidate. They are listed
in the order FOR proposed, where a failure at step 1 ends the case.

1. **A balance layer for (c).** Embed (c) in `Settlement.tla`, or gate the `PayeeReferee` balance layer on the
   certificate. Pass condition: no honest party ends short, bounded at 4 parties. This turns the design's main
   selling point from argued into run.
2. **A voter-set *policy* run.** Pass condition: ≥ 80 % split acceptance at L = 4–6 with top-voter share well
   below 0.5. Candidate policies: cap any one voter's share of sets, rotating or random hub panels, or
   `all-participants` under partners-of-partners trust.
3. **`all-participants` at 5–7 voters**, in the formal model and in tallysim, including stall behaviour with one
   silent party.
4. **13.96** settles the variant. Proposer if the clause holds; otherwise leaderless (no false accusation, but
   unbounded anonymous delay) or the weakened A20/C9.

Further evidence either side named:

- Finish the kept `BallotHonest` / `BallotLiarProposer` checkpoints, and run one N = 7, Q = 5 carrier.
- Check proposer-variant liveness beyond named liar menus.
- A tallysim fault-injection study pricing one lying referee or timekeeper against the existing fixes.
- A tallysim measurement of fast-path rate and round trips under realistic delay, to price the per-lift premium
  against the hung-lift tail of candidates 3 and 4.
- A privacy design in which voters vote on commitments to the promise set rather than on its contents.

**Developer decisions the debate surfaced:**

- Which acceptance test participants apply (C7 or split). The data say this matters more than the network.
- ~~Whether two-hop (partners-of-partners) trust is a sound reading of A4.~~ **Decided: no.** Trusting a
  partner's partner is contrary to the design, because trust rests only on a party's own tallies. This rules
  out FOR's strongest availability figures (`3-of-4` 49 % split and `all-participants` 77.1 % split, both
  partners-of-partners). Two readings remain: partners-only, where fixed-size sets fail on typical routes and
  `all-participants` reaches 12.8 % split, or a well-known/notary tier. Gate 2 is to be measured under those
  readings only. The profiled population (realistic limits, short routes) was the last partners-only hope, since
  the README gives only its C7 figure (99 %). Recomputed from `out/profiled.jsonl` (partners trust,
  routed-weighted, 289 routed payments), **split** acceptance is: `3-of-4` **4.5 %**, `5-of-7` 0.3 %,
  `all-participants` 21.8 %, single referee 21.8 %. **Partners-only trust does not support ballot voting under
  the split test, even on the profiled population.** What remains is a deliberate notary tier (hub voters),
  which is a developer decision.
- Whether hub voters are acceptable as a deliberate, accountable notary tier. If they are, the honest comparison
  narrows to ballot-of-hubs against single-hub referee, which is mainly a cost argument.

## 6. 13.96 result (added after the debate)

From [ballot-voting.md § Exculpation clause (13.96)](ballot-voting.md):

- **Honest-safety holds.** With a quorum-backed exculpating confirm in `(lock ballot, vote ballot]`, no honest
  voter is ever faulted. `BallotLiarProposerOne` is complete. The 13.92 witness is now an exculpated raw pair,
  not a fault.
- **Over-budget attribution is lost.** Two liars that avoid same-slot doubles can split the lift and leave no
  convictable fault (`scratch-BallotNoDoubleLaunder`, witness). The laundering liar's signatures are
  **byte-identical** to the honest re-lock, so *no* signature-level predicate can clear one without clearing
  the other. Attribution over budget survives only when liars double-sign (`BallotTwoLiars`, complete).
- **What it means:** the debate's "clause holds" branch only half-happened. The proposer variant gets bounded
  delay and no false accusation, but A20's "a split names the cheater" holds only within budget, where no split
  happens. `summary.md` says "every split is attributable" without that qualifier (lines ~287, 527; flagged by
  the 13.96 review, developer-owned).
- **Open, by reasoning only:** the leaderless variant never produces the honest raw pair (structural), so it
  might keep the *unamended* predicate and with it over-budget attribution, at the price of unbounded delay. No
  run checks this. The `BallotTwoLiarsNoDouble` launder would need re-checking under the raw predicate in a
  leaderless config.

## 7. What 13.96 could and could not change (as argued before the result)

- **The clause holds** (`HonestNeverFaulted` passes and no laundering trace is found). The proposer variant gets
  bounded delay (one wasted ballot, complete against named menus) *and* fault evidence that names the cheater.
  Costs: the fault certificate grows by the exculpating confirm plus its cited quorum, and the new predicate is
  one more surface a liar can probe. Within-budget delay stays unattributable, as it does in every design (C9).
- **The clause fails.** The choice becomes bounded-but-unattributable (proposer, with A20/C9 weakened to "some
  voter is at fault") or attributable-but-unbounded (leaderless). The same-slot double-signature fault stays sound
  either way (`HonestOneFace`).
- **Either way:** safety within budget is untouched, and gates 1–3 above are untouched. 13.96 sets how much
  accountability there is over budget, not whether the design is available or keeps value whole.
