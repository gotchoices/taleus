# Experiment: bad actors on the record medium

**Question.** With every lift step a record on a tally, what does a party that misbehaves cost a payment, and whom?
Four behaviours, each a party's own doing with the records on its tallies (`sim/record-behaviour.ts`): a **refuser**
declines to promise in another's lift; a **non-relayer** promises and settles its own tallies but never records the
outcome onward; a party **silent after promising** takes no further step in the lift; a **deadbeat** is silent until
the lift's code has expired, then comes back and takes up what its tallies hold.

**Setup.** The settlement-smoke network (`scale-free`, `edgesPerNode = 3`, N = 30, unlimited capacity), 15 payments
at depth D = 6, a constant 200 ms per tally, the fast entity on the record medium, `payee-decides`, a 60 000 ms code
lifetime, run seeds `[1, 2]`. One spec per behaviour, each varying the fraction of parties that behave so over
`{0, 0.1, 0.2}` (drawn on the dedicated consensus seed).

`commitCount` is the lifts whose payer reads commit; `cooperatingCompletion` the share of route members that read
commit; `recordedTotal` the tallies whose shared record moved the value; `settlement.heldTotal` the tallies still
holding value set aside; `timeToSettleMs` from the first promise to the lift's last event.

**What the data shows** (seed 1 / seed 2):

| behaviour | fraction | commits of 15 | completion | tallies recorded | held | settle mean (max), ms |
|---|---|---|---|---|---|---|
| none | 0 | 15 / 15 | 1.00 / 1.00 | 29 / 31 | 0 / 0 | 773 / 827 (1 200) |
| refuser | 0.1 | 13 / 12 | 0.86 / 0.80 | 25 / 25 | 3 / 5 | 769 / 833 |
| refuser | 0.2 | 12 / 8 | 0.80 / 0.54 | 23 / 17 | 5 / 11 | 767 / 850 |
| non-relayer | 0.1 | 13 / 12 | 0.93 / 0.89 | 25 / 25 | 1 / 2 | 769 / 833 |
| non-relayer | 0.2 | 12 / 8 | 0.89 / 0.78 | 23 / 17 | 2 / 3 | 767 / 850 |
| silent after promise | 0.1 | 13 / 13 | 0.93 / 0.93 | 25 / 26 | 1 / 1 | 769 / 800 |
| silent after promise | 0.2 | 13 / 9 | 0.93 / 0.80 | 25 / 17 | 1 / 3 | 769 / 756 |
| deadbeat | 0.1 | 15 / 15 | 1.00 / 1.00 | 29 / 31 | 0 / 0 | 9 333 / 9 360 (65 000) |
| deadbeat | 0.2 | 15 / 15 | 1.00 / 1.00 | 29 / 31 | 0 / 0 | 9 333 / 26 453 (65 000) |

- **A refuser** on a route stops the lift where it stands: under payee-decides the payee waits for every promise, so
  the lift stays undecided and the value the parties before it promised stays set aside (`held`), until a rule set
  with a deadline releases it.
- **A non-relayer** does less harm to value than to knowledge: it settles its own tallies on their shared records, so
  most value still moves, but the parties before it never hear the outcome and their tallies further back stay held.
- **A party silent after promising** holds the value it was given for good; the payee's side settles.
- **A deadbeat** costs only time: every lift commits and every tally settles, the lifts it sat on once its code
  expired (60 s here).

The harm stays on the route, and mostly between the misbehaving party and the payer: no tally off the route is
touched.

**Reproduce:** `regenerate.sh` (rebuilds tallysim, runs the four specs through `dist/cli/consensus.js`, writes
`out/<spec>.{jsonl,csv}` and the combined `record-bad-actors.jsonl`); byte-stable, and covered by `../verify.sh`.
