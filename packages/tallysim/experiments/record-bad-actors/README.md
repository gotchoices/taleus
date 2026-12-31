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
| refuser | 0.2 | 11 / 8 | 0.70 / 0.54 | 20 / 17 | 7 / 11 | 727 / 850 |
| non-relayer | 0.1 | 13 / 12 | 0.93 / 0.89 | 25 / 25 | 1 / 2 | 769 / 833 |
| non-relayer | 0.2 | 11 / 8 | 0.84 / 0.78 | 20 / 17 | 3 / 3 | 727 / 850 |
| silent after promise | 0.1 | 13 / 13 | 0.93 / 0.93 | 25 / 26 | 1 / 1 | 769 / 800 |
| silent after promise | 0.2 | 12 / 9 | 0.86 / 0.80 | 22 / 17 | 3 / 3 | 733 / 756 |
| deadbeat | 0.1 | 15 / 15 | 1.00 / 1.00 | 29 / 31 | 0 / 0 | 8 680 / 8 707 (60 200) |
| deadbeat | 0.2 | 15 / 15 | 1.00 / 1.00 | 29 / 31 | 0 / 0 | 12 627 / 24 493 (60 400) |

- **A refuser** on a route stops the lift where it stands: under payee-decides the payee waits for every promise, so
  the lift stays undecided and the value the parties before it promised stays set aside (`held`), until a rule set
  with a deadline releases it.
- **A non-relayer** does less harm to value than to knowledge: it settles its own tallies on their shared records, so
  most value still moves, but the parties before it never hear the outcome and their tallies further back stay held.
- **A party silent after promising** holds the value it was given for good; the payee's side settles.
- **A deadbeat** costs only time: every lift commits and every tally settles, the lifts it sat on once its code
  expired (60 s here) — its return is the host's own event at that time, when it takes up what its tallies hold.

**No recovery loop.** A settlement node built for one step runs no recovery loop: records replicate, so nothing is
re-pushed or polled, and a lift that stalls stays stalled until its rule set's own deadlines (payee-decides sets none,
so a lift a refuser stops stays undecided). Against the run made while each wake still ran a recovery tick, three
things moved. A deadbeat comes back at its code's expiry rather than at its first recovery tick five seconds later, so
the slowest lift settles at 60.2 s, not 65 s. A stalled lift no longer runs the clock on through ticks until it was
given up, so every later search starts earlier; with one query per search per tally, the order a search's queries
reach a party at one instant (by the session code's nonces) can pick a different one of equally short routes — here,
at a 0.2 fraction on run seed 1, one more route crossed a refuser (11 commits, not 12), a non-relayer (11, not 12) or
a silent party (12, not 13). And without forced re-pushes on those ticks, a lift's facts pushed are a
fraction fewer.

The harm stays on the route, and mostly between the misbehaving party and the payer: no tally off the route is
touched.

**Reproduce:** `regenerate.sh` (rebuilds tallysim, runs the four specs through `dist/cli/consensus.js`, writes
`out/<spec>.{jsonl,csv}` and the combined `record-bad-actors.jsonl`); byte-stable, and covered by `../verify.sh`.
